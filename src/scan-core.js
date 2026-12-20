import { queryA2S } from './a2s.js';
import { resolveIPv4 } from './net.js';
import { queryMinecraft } from './minecraft.js';

const PRIVATE_IPV4 = /^(?:10\.|127\.|0\.|169\.254\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/;

let regionNames = null;
try { regionNames = new Intl.DisplayNames(['en'], { type: 'region' }); } catch { /* no Intl region names */ }

function isKnownCountry(code) {
  if (code === 'EU') return true;
  if (!regionNames) return false;
  try {
    const name = regionNames.of(code);
    return Boolean(name) && name.toUpperCase() !== code && !/^unknown/i.test(name);
  } catch {
    return false;
  }
}

function countryFromTags(tags) {
  const list = Array.isArray(tags) ? tags : typeof tags === 'string' ? tags.split(',') : [];
  for (const tag of list) {
    if (typeof tag !== 'string') continue;
    let code = tag.trim().toUpperCase();
    if (code === 'UK') code = 'GB';
    if (/^[A-Z]{2}$/.test(code) && isKnownCountry(code)) return code;
  }
  return '';
}

async function lookupCountry(host, timeoutMs) {
  let ip = host.replace(/^\[|\]$/g, '');
  if (ip === 'localhost') return null;
  ip = await resolveIPv4(ip, timeoutMs);
  if (PRIVATE_IPV4.test(ip)) return null;
  const response = await fetch(`https://api.country.is/${encodeURIComponent(ip)}`, {
    headers: { 'user-agent': 'fish-servers-worker' },
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!response.ok) return null;
  const data = await response.json();
  return typeof data.country === 'string' && /^[A-Z]{2}$/.test(data.country) ? data.country : null;
}

export async function mapLimit(items, limit, worker) {
  const results = new Array(items.length);
  let nextIndex = 0;
  const runners = Math.max(1, Math.min(32, Math.floor(limit) || 8, items.length || 1));
  const run = async () => {
    while (true) {
      const index = nextIndex++;
      if (index >= items.length) return;
      results[index] = await worker(items[index], index);
    }
  };
  await Promise.all(Array.from({ length: runners }, run));
  return results;
}

function cleanLiveText(value) {
  if (typeof value !== 'string') return '';
  const text = value.replace(/\s+/g, ' ').trim();
  return text.length > 80 ? text.slice(0, 80).trim() : text;
}

async function lookupWorkshopMap(id, timeoutMs) {
  const body = new URLSearchParams();
  body.set('itemcount', '1');
  body.set('publishedfileids[0]', id);
  const response = await fetch('https://api.steampowered.com/ISteamRemoteStorage/GetPublishedFileDetails/v1/', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body,
    signal: AbortSignal.timeout(Math.min(timeoutMs, 2500))
  });
  if (!response.ok) return null;
  const data = await response.json();
  return cleanLiveText(data?.response?.publishedfiledetails?.[0]?.title);
}

function baseOutput(entry) {
  const out = { ...entry.raw };
  out.game = entry.gameRaw;
  out.name = entry.name;
  if (entry.address) out.address = entry.address;
  return out;
}

export async function scanRegistry(entries, { timeoutMs = 3000, concurrency = 8, now = new Date(), geoLookup = lookupCountry, mapLookup = lookupWorkshopMap } = {}) {
  const nowIso = now.toISOString();
  const results = await mapLimit(entries, concurrency, async (entry) => {
    const out = baseOutput(entry);
    const report = { name: entry.name, gameId: entry.gameId, kind: entry.kind, address: entry.address ?? '' };
    if (!out.country && !out.country_code) {
      const tagged = countryFromTags(out.tags);
      if (tagged) out.country = tagged;
    }
    const countryPromise = !out.country && !out.country_code && entry.host
      ? geoLookup(entry.host, Math.min(timeoutMs, 2500)).catch(() => null)
      : Promise.resolve(null);

    if (entry.kind === 'manual' || !entry.host || !entry.port) {
      const country = await countryPromise;
      if (country) out.country = country;
      report.status = 'manual';
      return { server: out, report };
    }

    try {
      if (entry.kind === 'a2s') {
        const info = await queryA2S(entry.host, entry.queryPort, { timeoutMs });
        out.status = 'online';
        out.players = info.players;
        out.max_players = info.maxPlayers;
        const liveName = cleanLiveText(info.name);
        if (liveName) out.name = liveName;
        if (entry.gameId === 'sbox' && info.steamId) out.lobby_id = info.steamId;
        if (info.map) out.map = info.map;
        else {
          const mapIdent = /(?:^|,)mapident:(\d+)/.exec(info.keywords || '')?.[1];
          if (mapIdent) {
            const mapName = await mapLookup(mapIdent, timeoutMs).catch(() => null);
            if (mapName) out.map = mapName;
          }
        }
        out.updated_at = nowIso;
        report.status = 'online';
        report.detail = `${info.players}/${info.maxPlayers}`;
      } else {
        const info = await queryMinecraft(entry.host, entry.port, { timeoutMs });
        out.status = 'online';
        out.players = info.players;
        out.max_players = info.maxPlayers;
        out.updated_at = nowIso;
        report.status = 'online';
        report.detail = `${info.players}/${info.maxPlayers}`;
      }
    } catch (error) {
      out.status = 'offline';
      out.players = null;
      out.updated_at = nowIso;
      report.status = 'offline';
      report.detail = error instanceof Error ? error.message : String(error);
    }
    const country = await countryPromise;
    if (country) out.country = country;
    return { server: out, report };
  });

  return {
    output: { updated_at: nowIso, servers: results.map(result => result.server) },
    report: results.map(result => result.report)
  };
}
