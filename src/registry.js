import { findGame } from '../docs/site/games.js';

export const DEFAULT_REGISTRY_URL = 'https://gist.githubusercontent.com/FishStructuredChaos/d1774ed0b3a864c0c99fd2c3524aa417/raw/fish-game-servers.json';

function cleanText(value, maxLength) {
  if (typeof value !== 'string') return '';
  const text = value.replace(/\s+/g, ' ').trim();
  return text.length > maxLength ? text.slice(0, maxLength).trim() : text;
}

function toPort(value) {
  const number = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  return Number.isInteger(number) && number >= 1 && number <= 65535 ? number : null;
}

function normalizeGame(rawGame) {
  const key = rawGame.toLowerCase().replace(/[\u2018\u2019`]/g, "'").replace(/\s+/g, ' ');
  return findGame(key) ?? { id: key.replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'other', kind: 'manual', defaultPort: null };
}

function parseHostPort(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!text || text.length > 300 || /\s/.test(text)) return null;

  if (text.startsWith('[')) {
    const match = /^\[([^\]]+)\](?::(\d+))?$/.exec(text);
    if (!match) return null;
    const port = match[2] === undefined ? null : toPort(match[2]);
    if (match[2] !== undefined && port === null) return null;
    return { host: match[1], port };
  }

  const colons = (text.match(/:/g) ?? []).length;
  if (colons === 0) return { host: text, port: null };
  if (colons === 1) {
    const [host, portText] = text.split(':');
    const port = toPort(portText);
    return host && port !== null ? { host, port } : null;
  }
  return { host: text, port: null };
}

function formatHost(host) {
  return host.includes(':') && !host.startsWith('[') ? `[${host}]` : host;
}

function formatAddress(host, port) {
  return `${formatHost(host)}:${port}`;
}

function resolveKind(game, raw) {
  const override = cleanText(raw.query ?? raw.protocol, 24).toLowerCase();
  if (['a2s', 'source', 'steam'].includes(override)) return 'a2s';
  if (override === 'minecraft') return 'minecraft';
  if (['manual', 'none', 'off'].includes(override)) return 'manual';
  return game.kind;
}

export function normalizeRegistryEntry(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const gameRaw = cleanText(raw.game, 40);
  const name = cleanText(raw.name, 80);
  if (!gameRaw) return null;

  const game = normalizeGame(gameRaw);
  let host = null;
  let port = null;
  let rawAddress = '';

  if (typeof raw.address === 'string' && raw.address.trim()) {
    rawAddress = raw.address.trim();
    const parsed = parseHostPort(rawAddress);
    if (parsed) {
      host = parsed.host;
      port = parsed.port ?? game.defaultPort;
    } else {
      rawAddress = rawAddress.length <= 300 && !/\s/.test(rawAddress) ? rawAddress : '';
    }
  }
  if (!host) {
    const parsedHost = parseHostPort(cleanText(raw.host ?? raw.ip, 300));
    if (parsedHost) {
      host = parsedHost.host;
      port = parsedHost.port ?? toPort(raw.port) ?? game.defaultPort;
    }
  }

  const rawLobbyId = raw.lobby_id ?? raw.lobbyId;
  const lobbyId = (typeof rawLobbyId === 'string' || typeof rawLobbyId === 'number') && /^\d{1,24}$/.test(String(rawLobbyId).trim())
    ? String(rawLobbyId).trim()
    : '';
  const connectUrl = cleanText(raw.connect_url ?? raw.connectUrl, 500);
  const connectCommand = cleanText(raw.connect_command ?? raw.connectCommand, 160);
  if (!host && !rawAddress && !lobbyId && !connectUrl && !connectCommand) return null;

  let kind = resolveKind(game, raw);
  const override = cleanText(raw.query ?? raw.protocol, 24).toLowerCase();
  if (kind === 'manual' && game.id === 'sbox' && host && port && !override) kind = 'a2s';
  const queryPort = toPort(raw.query_port ?? raw.queryPort) ?? port;

  return {
    raw,
    name,
    gameRaw,
    gameId: game.id,
    kind,
    host,
    port,
    queryPort,
    address: host && port ? formatAddress(host, port) : rawAddress || null
  };
}

export function parseRegistry(data) {
  let rawList = null;
  if (Array.isArray(data)) rawList = data;
  else if (data && typeof data === 'object' && Array.isArray(data.servers)) rawList = data.servers;
  if (!rawList) return { found: false, entries: [], skipped: 0, total: 0 };

  const entries = [];
  let skipped = 0;
  for (const raw of rawList) {
    const entry = normalizeRegistryEntry(raw);
    if (entry) entries.push(entry);
    else skipped++;
  }
  return { found: true, entries, skipped, total: rawList.length };
}
