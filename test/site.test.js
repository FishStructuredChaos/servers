import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  SERVER_LIST_URL,
  normalizeServerGame,
  parseServerList,
  computeNameColumnWidth,
  sortServers,
  buildConnectInfo,
  formatUpdated,
  countryFlagUrl
} from '../docs/site/app.js';
import { gameLogoUrl, gameStoreUrl } from '../docs/site/games.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('site game aliases and unknown future games', () => {
  assert.equal(gameLogoUrl('sbox'), 'https://cdn.cloudflare.steamstatic.com/steam/apps/590830/logo.png');
  assert.equal(gameLogoUrl('rust'), 'https://cdn.cloudflare.steamstatic.com/steam/apps/252490/logo.png');
  assert.equal(gameLogoUrl('minecraft'), '');
  assert.equal(gameStoreUrl('sbox'), 'https://store.steampowered.com/app/590830/');
  assert.equal(gameStoreUrl('rust'), 'https://store.steampowered.com/app/252490/');
  assert.equal(gameStoreUrl('minecraft'), 'https://www.minecraft.net/');
  assert.equal(gameStoreUrl('unknown-game'), '');
  assert.deepEqual(normalizeServerGame('Counter-Strike 2'), { id: 'cs2', label: 'CS2' });
  assert.deepEqual(normalizeServerGame('rust'), { id: 'rust', label: 'RUST' });
  assert.deepEqual(normalizeServerGame("Garry's Mod"), { id: 'gmod', label: "GARRY'S MOD" });
  assert.deepEqual(normalizeServerGame('S&box'), { id: 'sbox', label: 'S&BOX' });
  assert.deepEqual(normalizeServerGame('Minecraft: Java Edition'), { id: 'minecraft', label: 'MINECRAFT' });
  assert.deepEqual(normalizeServerGame('Team Fortress 2'), { id: 'tf2', label: 'TEAM FORTRESS 2' });
  assert.deepEqual(normalizeServerGame('tf2'), { id: 'tf2', label: 'TEAM FORTRESS 2' });
  assert.deepEqual(normalizeServerGame('Counter-Strike: Source'), { id: 'css', label: 'COUNTER-STRIKE: SOURCE' });
  assert.deepEqual(normalizeServerGame('  '), { id: 'other', label: 'OTHER' });
});

test('site parser normalizes entries and rejects unsafe or incomplete ones', () => {
  const parsed = parseServerList({
    servers: [
      { game: 'rust', name: 'Fish Rust EU', address: '203.0.113.10:28015', country: 'de', players: 42, max_players: 100, map: 'Procedural Map', tags: ['EU', 'PvP'], status: 'online', updated_at: '2026-12-19T20:00:00Z' },
      { game: 'S&box', name: 'Fish Box', lobby_id: '1234567890', players: '3' },
      { game: "Garry's Mod", name: 'Fish TTT', host: '203.0.113.20', port: 27015, country: 'UK' },
      { game: 'Minecraft', name: 'Fish MC', address: 'mc.example.com:25565', connect_url: 'javascript:alert(1)' },
      { game: 'rust', name: 'No target' },
      { name: 'No game', address: '203.0.113.30:27015' },
      null,
      'nope'
    ]
  });
  assert.equal(parsed.found, true);
  assert.equal(parsed.servers.length, 4);
  assert.equal(parsed.skipped, 4);

  const byName = Object.fromEntries(parsed.servers.map(server => [server.name, server]));
  const rust = byName['Fish Rust EU'];
  assert.equal(rust.gameId, 'rust');
  assert.equal(rust.countryCode, 'DE');
  assert.ok(rust.countryName.length > 0);
  assert.equal(rust.players, 42);
  assert.equal(rust.maxPlayers, 100);
  assert.equal(rust.map, 'Procedural Map');
  assert.equal(rust.status, 'online');
  assert.equal(rust.updatedAt, '2026-12-19T20:00:00.000Z');

  assert.equal(byName['Fish Box'].gameId, 'sbox');
  assert.equal(byName['Fish Box'].gameLogo, 'fa-solid fa-box-open');
  assert.equal(byName['Fish Box'].lobbyId, '1234567890');
  assert.equal(byName['Fish Box'].players, 3);
  assert.equal(byName['Fish Box'].status, 'unknown');
  const tagCountry = parseServerList({ servers: [{ game: 'S&box', name: 'Tag Flag', lobby_id: '123', tags: ['Sandbox', 'EU'] }] }).servers[0];
  assert.equal(tagCountry.countryCode, 'EU');
  assert.ok(tagCountry.countryName.length > 0);
  const fakeTag = parseServerList({ servers: [{ game: 'S&box', name: 'Fake Tag', lobby_id: '123', tags: ['RP'] }] }).servers[0];
  assert.equal(fakeTag.countryCode, '');

  assert.equal(byName['Fish TTT'].address, '203.0.113.20:27015');
  assert.equal(byName['Fish TTT'].countryCode, 'GB');
  assert.equal(byName['Fish MC'].connectUrl, null);

  assert.equal(parseServerList('test').found, false);
  assert.equal(parseServerList({ servers: 'nope' }).found, false);
  assert.equal(parseServerList([{ game: 'cs2', name: 'Array root', address: '203.0.113.40:27015' }]).servers.length, 1);

  assert.equal(SERVER_LIST_URL, 'https://raw.githubusercontent.com/FishStructuredChaos/servers/status/servers.json');
  assert.equal(countryFlagUrl('DE'), 'https://flagcdn.com/de.svg');
  assert.equal(countryFlagUrl('de'), null);
});

test('site accepts connect_command-only entries and summarizes their connect action', () => {
  const parsed = parseServerList([
    { game: 'Some Future Game', name: 'Command Only', connect_command: 'join example.com:7777' }
  ]);
  assert.equal(parsed.found, true);
  assert.equal(parsed.servers.length, 1);
  assert.equal(parsed.skipped, 0);
  const connect = buildConnectInfo(parsed.servers[0]);
  assert.equal(connect.url, null);
  assert.equal(connect.copyText, 'join example.com:7777');
  assert.equal(connect.primaryLabel, 'Copy connect');
});

test('site sorts without mutating input and calculates compact name width', () => {
  const { servers } = parseServerList({
    servers: [
      { game: 'rust', name: 'Fish Rust EU', address: '203.0.113.10:28015', country: 'DE', players: 42, max_players: 100, map: 'Procedural Map', updated_at: '2026-12-19T20:00:00Z' },
      { game: 'S&box', name: 'Fish Box', lobby_id: '1234567890', players: 3 },
      { game: "Garry's Mod", name: 'Fish TTT', address: '203.0.113.20:27015' },
      { game: 'Minecraft', name: 'Fish MC', address: 'mc.example.com:25565' }
    ]
  });
  const originalOrder = servers.map(server => server.name);
  assert.deepEqual(sortServers(servers, 'players').map(server => server.name), ['Fish Rust EU', 'Fish Box', 'Fish MC', 'Fish TTT']);
  assert.deepEqual(servers.map(server => server.name), originalOrder);
  assert.deepEqual(sortServers(servers, 'name').map(server => server.name), ['Fish Box', 'Fish MC', 'Fish Rust EU', 'Fish TTT']);
  assert.deepEqual(sortServers(servers, 'map').map(server => server.name), ['Fish Rust EU', 'Fish Box', 'Fish MC', 'Fish TTT']);
  assert.deepEqual(sortServers(servers, 'updated').map(server => server.name), ['Fish Rust EU', 'Fish Box', 'Fish MC', 'Fish TTT']);
  assert.equal(computeNameColumnWidth(150, 400), 156);
  assert.equal(computeNameColumnWidth(150, 140), 140);
  assert.equal(computeNameColumnWidth(20, 400), 114);
});

test('site connect actions handle each game and future custom games', () => {
  const { servers } = parseServerList({
    servers: [
      { game: 'rust', name: 'Rust', address: '203.0.113.10:28015' },
      { game: 'cs2', name: 'CS2', address: '203.0.113.50:27015' },
      { game: 'S&box', name: 'SBox', lobby_id: '1234567890' },
      { game: "Garry's Mod", name: 'GMod', address: '203.0.113.20:27015' },
      { game: 'Minecraft', name: 'MC', address: 'mc.example.com:25565' },
      { game: 'S&box', name: 'SBox Link', lobby_id: '123', connect_url: 'https://example.com/join' },
      { game: 'FiveM', name: 'FiveM', address: '203.0.113.60:30120', connect_url: 'fivem://connect/203.0.113.60:30120' },
      { game: 'Some Future Game', name: 'Future', address: 'play.example.com:7777' },
      { game: 'Some Future Game', name: 'Future Cmd', address: 'play.example.com:7778', connect_command: 'join play.example.com:7778' }
    ]
  });
  const byName = Object.fromEntries(servers.map(server => [server.name, buildConnectInfo(server)]));

  assert.deepEqual(byName.Rust, {
    url: 'steam://rungameid/252490//+connect 203.0.113.10:28015',
    copyText: 'client.connect 203.0.113.10:28015',
    primaryLabel: 'Connect'
  });
  assert.deepEqual(byName.CS2, { url: 'steam://connect/203.0.113.50:27015', copyText: 'connect 203.0.113.50:27015', primaryLabel: 'Connect' });
  assert.deepEqual(byName.GMod, { url: 'steam://connect/203.0.113.20:27015', copyText: 'connect 203.0.113.20:27015', primaryLabel: 'Connect' });
  assert.deepEqual(byName.SBox, {
    url: 'steam://run/590830//+connect%201234567890/',
    copyText: 'connect 1234567890',
    primaryLabel: 'Connect'
  });
  assert.deepEqual(byName['SBox Link'], { url: 'https://example.com/join', copyText: 'connect 123', primaryLabel: 'Connect' });
  assert.deepEqual(byName.MC, { url: null, copyText: 'mc.example.com:25565', primaryLabel: 'Copy address' });
  assert.deepEqual(byName.FiveM, { url: 'fivem://connect/203.0.113.60:30120', copyText: '203.0.113.60:30120', primaryLabel: 'Connect' });
  assert.deepEqual(byName.Future, { url: null, copyText: 'play.example.com:7777', primaryLabel: 'Copy address' });
  assert.deepEqual(byName['Future Cmd'], { url: null, copyText: 'join play.example.com:7778', primaryLabel: 'Copy connect' });
});

test('site displays a fallback name when a registry entry has no name yet', () => {
  const parsed = parseServerList({ servers: [{ game: 'rust', address: '203.0.113.9:28015' }] });
  assert.equal(parsed.servers.length, 1);
  assert.equal(parsed.servers[0].name, '203.0.113.9:28015');
});

test('site formatUpdated shows recent relative times', () => {
  const now = Date.parse('2026-12-19T20:10:00Z');
  assert.equal(formatUpdated('2026-12-19T20:10:30Z', now), 'Updated just now');
  assert.equal(formatUpdated('2026-12-19T20:05:00Z', now), 'Updated 5m ago');
  assert.equal(formatUpdated('2026-12-19T17:10:00Z', now), 'Updated 3h ago');
  assert.equal(formatUpdated('2026-12-17T20:10:00Z', now), 'Updated 2d ago');
  assert.equal(formatUpdated('not a date', now), '');
});

test('site index has a strict CSP and references only local scripts', () => {
  const html = fs.readFileSync(path.join(root, 'docs', 'index.html'), 'utf8');
  const csp = html.match(/http-equiv="Content-Security-Policy" content="([^"]*)"/)[1];
  assert.ok(!csp.includes('unsafe-inline'), 'site CSP must not allow inline scripts or styles');
  assert.ok(csp.includes('https://raw.githubusercontent.com'));
  assert.ok(csp.includes('https://gist.githubusercontent.com'));
  assert.ok(html.includes('<script type="module" src="site/app.js"></script>'));
  assert.ok(!/<script(?![^>]*\bsrc=)[^>]*>/i.test(html), 'site index must not have inline scripts');
  assert.ok(!html.includes('servers-intro') && !html.includes('servers-controls') && !html.includes('server-search') && !html.includes('server-sort'), 'only the server table and update note remain');
  assert.ok(html.includes('Servers refresh every 5 minutes.'));
  assert.ok(html.includes('href="/admin/"'), 'site links to the admin page');
  assert.match(html, /FISH .+ COMMUNITY GAME SERVERS/, 'site title is present');
  assert.ok(html.includes('<div class="server-table">'));
  assert.ok(!html.includes('server worker') && !html.includes('registry Gist') && !html.includes('servers-gist-link'));
});

test('public site copy stays user-facing and mentions the refresh speed', () => {
  const html = fs.readFileSync(path.join(root, 'docs', 'index.html'), 'utf8');
  const js = fs.readFileSync(path.join(root, 'docs', 'site', 'app.js'), 'utf8');
  assert.match(js, /REFRESH_INTERVAL_MS = 5 \* 60 \* 1000/);
  assert.match(js, /setInterval\([\s\S]*?loadServers\(\{ quiet: true \}\)/, 'site must refresh status in the background');
  assert.match(js, /AbortSignal\.timeout\(FETCH_TIMEOUT_MS\)/);
  assert.ok(js.includes('const LIVE_STATUS_URL = "/status.json"'), 'site must try the same-origin fresh status endpoint first');
  assert.ok(js.includes('document.fonts.ready'), 'site must re-measure server names after webfonts load');
  for (const oldText of [
    'The live server status is not available yet',
    'Add servers to the registry Gist',
    'Check the server worker',
    'Open the server worker',
    'Player counts and status refresh automatically from the server worker'
  ]) {
    assert.ok(!html.includes(oldText), `index.html still contains old copy: ${oldText}`);
    assert.ok(!js.includes(oldText), `app.js still contains old copy: ${oldText}`);
  }
  assert.ok(js.includes('Servers are updating right now. Please check back in a few minutes.'));
  assert.ok(js.includes('No servers listed yet. Check back soon!'));
  assert.ok(!js.includes('detail = error instanceof Error'));
});

test('wrangler config serves docs on both custom domains', () => {
  const config = fs.readFileSync(path.join(root, 'wrangler.toml'), 'utf8');
  assert.match(config, /directory\s*=\s*"\.\/docs"/);
  assert.match(config, /pattern\s*=\s*"servers\.theziver\.com"/);
  assert.match(config, /pattern\s*=\s*"server\.theziver\.com"/);
  assert.equal((config.match(/custom_domain\s*=\s*true/g) ?? []).length, 2);
  assert.ok(fs.existsSync(path.join(root, 'docs', 'index.html')));
  assert.ok(fs.existsSync(path.join(root, 'docs', 'site', 'app.js')));
  assert.ok(fs.existsSync(path.join(root, 'docs', 'site', 'styles.css')));
  assert.ok(fs.existsSync(path.join(root, 'docs', '.nojekyll')));
  assert.ok(!/account_id|api_token|oauth|refresh_token|secret|password|bearer/i.test(config), 'wrangler.toml must not contain credentials or account IDs');
  assert.match(fs.readFileSync(path.join(root, '.gitignore'), 'utf8'), /^\.wrangler\/$/m, 'local Wrangler cache must stay ignored');
  assert.match(config, /\[triggers\][\s\S]*crons = \["\*\/5 \* \* \* \*"\]/, 'worker cron trigger must dispatch scans every 5 minutes');
  assert.ok(config.indexOf('routes =') !== -1 && config.indexOf('routes =') < config.indexOf('[triggers]'), 'routes must be declared before the [triggers] table');
  assert.match(config, /workers_dev = false/);
  const intro = fs.readFileSync(path.join(root, 'docs', 'index.html'), 'utf8');
  assert.ok(!intro.includes('servers-intro'), 'heading/intro were removed');
  assert.ok(!intro.includes('servers-stats'), 'summary counters were removed');
  assert.ok(intro.includes('<span>Server name</span>') && intro.includes('<span>IP</span>') && intro.includes('<span>Map</span>'));
  assert.ok(!fs.readFileSync(path.join(root, 'docs', 'site', 'app.js'), 'utf8').includes('server-tag'), 'server tags must not be rendered');
});
