import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  parseRegistryContent,
  buildRegistryContent,
  buildEntryFromForm,
  entryToFormValues,
  upsertServer,
  removeServer,
  saveRegistry
} from '../docs/admin/admin.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const validValues = {
  game: 'rust',
  name: 'FISH Rust EU',
  address: '203.0.113.10:28015',
  query_port: '28017',
  description: 'Main Rust server.',
  lobby_id: '',
  map: '',
  query: '',
  connect_url: '',
  connect_command: ''
};

test('admin registry parser handles invalid, array and object registries', () => {
  const invalid = parseRegistryContent('test');
  assert.equal(invalid.invalidJson, true);
  assert.deepEqual(invalid.servers, []);
  assert.equal(invalid.shapeInvalid, false);

  const shape = parseRegistryContent('{"hello":"world"}');
  assert.equal(shape.shapeInvalid, true);

  const arrayRoot = parseRegistryContent('[{"game":"rust","name":"A","address":"203.0.113.1:28015"}]');
  assert.equal(arrayRoot.servers.length, 1);
  assert.equal(buildRegistryContent(arrayRoot.base, arrayRoot.servers).startsWith('{\n  "servers": ['), true);

  const wrapped = parseRegistryContent('{"meta":{"x":1},"servers":[{"game":"rust","name":"A","address":"203.0.113.1:28015"}]}');
  assert.deepEqual(wrapped.base, { meta: { x: 1 } });
  const rebuilt = JSON.parse(buildRegistryContent(wrapped.base, wrapped.servers));
  assert.deepEqual(rebuilt.meta, { x: 1 });
  assert.equal(rebuilt.servers.length, 1);
});

test('admin form builds a valid registry entry', () => {
  const built = buildEntryFromForm(validValues);
  assert.equal(built.ok, true);
  assert.deepEqual(built.entry, {
    game: 'rust',
    name: 'FISH Rust EU',
    address: '203.0.113.10:28015',
    query_port: 28017,
    description: 'Main Rust server.'
  });
});

test('admin form rejects missing, malformed and unsafe values', () => {
  assert.match(buildEntryFromForm({ ...validValues, game: ' ' }).error, /Game is required/);
  const unnamed = buildEntryFromForm({ ...validValues, name: '' });
  assert.equal(unnamed.ok, true);
  assert.equal(unnamed.entry.name, undefined);
  assert.match(buildEntryFromForm({ ...validValues, address: '' }).error, /Enter an address/);
  assert.match(buildEntryFromForm({ ...validValues, address: 'bad address' }).error, /Address cannot contain spaces/);
  assert.match(buildEntryFromForm({ ...validValues, query_port: 'abc' }).error, /Query port must be a whole number/);
  assert.match(buildEntryFromForm({ ...validValues, query_port: '70000' }).error, /between 1 and 65535/);
  assert.match(buildEntryFromForm({ ...validValues, lobby_id: 'abc' }).error, /lobby ID must be numeric/);
  assert.match(buildEntryFromForm({ ...validValues, query: 'evil' }).error, /Unknown scan method/);
});

test('admin form supports S&box lobby-only entries and editing preserves unknown fields', () => {
  const sbox = buildEntryFromForm({
    ...validValues,
    game: 'S&box',
    name: 'FISH Sandbox',
    address: '',
    query_port: '',
    description: '',
    lobby_id: '109775241234567890',
    map: 'facepunch.flatgrass',
    query: 'manual'
  });
  assert.equal(sbox.ok, true);
  assert.equal(sbox.entry.lobby_id, '109775241234567890');
  assert.equal(sbox.entry.address, undefined);
  assert.equal(sbox.entry.query_port, undefined);
  assert.equal(sbox.entry.map, 'facepunch.flatgrass');
  assert.equal(sbox.entry.query, 'manual');

  const existing = { game: 'rust', name: 'Old', address: '203.0.113.1:28015', custom_future_field: 'keep-me', host: 'old', port: 1, country: 'DE', tags: ['x'], players: 5, max_players: 16, status: 'online' };
  const edited = buildEntryFromForm({ ...validValues, name: 'New Name' }, existing);
  assert.equal(edited.ok, true);
  assert.equal(edited.entry.name, 'New Name');
  assert.equal(edited.entry.custom_future_field, 'keep-me');
  assert.equal(edited.entry.host, undefined);
  assert.equal(edited.entry.port, undefined);
  assert.equal(edited.entry.country, undefined);
  assert.equal(edited.entry.tags, undefined);
  assert.equal(edited.entry.players, undefined);
  assert.equal(edited.entry.max_players, undefined);
  assert.equal(edited.entry.status, undefined);
});

test('admin edit form values keep S&box lobby entries valid and synthesize host/port addresses', () => {
  const sboxValues = entryToFormValues({ game: 'S&box', name: 'Box', lobby_id: '1234567890' });
  assert.equal(sboxValues.address, '');
  assert.equal(sboxValues.lobby_id, '1234567890');
  const rebuiltSbox = buildEntryFromForm(sboxValues);
  assert.equal(rebuiltSbox.ok, true);

  const hostValues = entryToFormValues({ game: 'rust', name: 'Host', host: '203.0.113.5', port: 28015 });
  assert.equal(hostValues.address, '203.0.113.5:28015');
  assert.equal(buildEntryFromForm(hostValues).ok, true);
  assert.equal(entryToFormValues({ game: 'rust', name: 'Q', query: 'steam' }).query, '');
});

test('admin edit form preserves camelCase alias fields as canonical fields', () => {
  const values = entryToFormValues({
    game: 'rust',
    name: 'Alias Server',
    address: '203.0.113.50:28015',
    queryPort: 28017,
    lobbyId: '1234567890',
    connectUrl: 'steam://connect/203.0.113.50:28015',
    connectCommand: 'connect 203.0.113.50:28015'
  });
  const rebuilt = buildEntryFromForm(values);
  assert.equal(rebuilt.ok, true);
  assert.equal(rebuilt.entry.query_port, 28017);
  assert.equal(rebuilt.entry.lobby_id, '1234567890');
  assert.equal(rebuilt.entry.connect_url, 'steam://connect/203.0.113.50:28015');
  assert.equal(rebuilt.entry.connect_command, 'connect 203.0.113.50:28015');
  assert.equal(rebuilt.entry.queryPort, undefined);
});

test('admin save re-reads the Gist and stops when it changed elsewhere', async () => {
  const original = '{"servers":[{"game":"rust","name":"A","address":"203.0.113.1:28015"}]}';
  const changed = '{"servers":[{"game":"rust","name":"B","address":"203.0.113.2:28015"}]}';
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url, options });
    return new Response(JSON.stringify({ files: { 'fish-game-servers.json': { content: changed } } }), { status: 200 });
  };
  await assert.rejects(
    saveRegistry([{ game: 'rust', name: 'C', address: '203.0.113.3:28015' }], {
      token: 'secret-token',
      expectedContent: original,
      base: null,
      fetchImpl
    }),
    /changed since it was loaded/
  );
  assert.equal(calls.length, 1);
  assert.equal(calls[0].options.method, undefined);
  assert.equal(calls[0].options.headers.Authorization, 'Bearer secret-token');
});

test('admin save patches the Gist when unchanged and reports timeouts', async () => {
  const original = '{"servers":[{"game":"rust","name":"A","address":"203.0.113.1:28015"}]}';
  const calls = [];
  let stored = original;
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url, options });
    if (options.method === 'PATCH') {
      stored = JSON.parse(options.body).files['fish-game-servers.json'].content;
      return new Response('{}', { status: 200 });
    }
    return new Response(JSON.stringify({ files: { 'fish-game-servers.json': { content: stored } } }), { status: 200 });
  };
  const next = [{ game: 'rust', name: 'Added', address: '203.0.113.9:28015' }];
  const saved = await saveRegistry(next, { token: 'tok', expectedContent: original, base: null, fetchImpl });
  assert.equal(calls.length, 3);
  assert.equal(calls[1].options.method, 'PATCH');
  const body = JSON.parse(calls[1].options.body);
  assert.match(body.files['fish-game-servers.json'].content, /Added/);
  assert.equal(saved.servers.length, 1);
  assert.equal(saved.servers[0].name, 'Added');
  assert.deepEqual(saved.base, {});

  let changedAfterPatch = false;
  const races = async (url, options = {}) => {
    if (options.method === 'PATCH') { changedAfterPatch = true; return new Response('{}', { status: 200 }); }
    return new Response(JSON.stringify({ files: { 'fish-game-servers.json': { content: changedAfterPatch ? '{"servers":[]}' : original } } }), { status: 200 });
  };
  await assert.rejects(saveRegistry(next, { token: 'tok', expectedContent: original, base: null, fetchImpl: races }), /changed while saving/);

  const timeout = new Error('timed out');
  timeout.name = 'TimeoutError';
  await assert.rejects(
    saveRegistry(next, { token: 'tok', expectedContent: original, base: null, fetchImpl: async () => { throw timeout; } }),
    /timed out/
  );
});

test('admin upsert and remove do not mutate existing arrays', () => {
  const original = [{ name: 'A' }, { name: 'B' }];
  const added = upsertServer(original, { name: 'C' });
  assert.deepEqual(added.map(item => item.name), ['A', 'B', 'C']);
  assert.equal(original.length, 2);

  const edited = upsertServer(original, { name: 'B2' }, 1);
  assert.deepEqual(edited.map(item => item.name), ['A', 'B2']);
  assert.deepEqual(original.map(item => item.name), ['A', 'B']);

  const removed = removeServer(original, 0);
  assert.deepEqual(removed.map(item => item.name), ['B']);
  assert.deepEqual(original.map(item => item.name), ['A', 'B']);
  assert.deepEqual(removeServer(original, 99).map(item => item.name), ['A', 'B']);
});

test('admin page and headers keep the token page strict and unindexed', () => {
  const html = fs.readFileSync(path.join(root, 'docs', 'admin', 'index.html'), 'utf8');
  const csp = html.match(/http-equiv="Content-Security-Policy" content="([^"]*)"/)[1];
  assert.ok(csp.includes("connect-src https://api.github.com"));
  assert.ok(csp.includes("script-src 'self'"));
  assert.ok(csp.includes("style-src 'self'"));
  assert.ok(!csp.includes('unsafe-inline'));
  assert.ok(html.includes('name="robots" content="noindex, nofollow"'));
  assert.ok(html.includes('name="referrer" content="no-referrer"'));
  assert.match(html, /<input id="token" type="password" autocomplete="off"/);
  assert.ok(html.includes('<script type="module" src="admin.js"></script>'));
  assert.ok(!/<script(?![^>]*\bsrc=)[^>]*>/i.test(html), 'admin page must not have inline scripts');
  assert.ok(!/style="/i.test(html), 'admin page must not have inline styles');

  const adminJs = fs.readFileSync(path.join(root, 'docs', 'admin', 'admin.js'), 'utf8');
  assert.ok(!/localStorage|sessionStorage|document\.cookie/.test(adminJs), 'admin token must not be persisted in browser storage');
  assert.ok(!/console\.(log|debug|info)\([^)]*token/i.test(adminJs), 'admin script must not log the token');

  const headers = fs.readFileSync(path.join(root, 'docs', '_headers'), 'utf8');
  assert.match(headers, /\/admin\/\*[\s\S]*X-Frame-Options: DENY/);
  assert.match(headers, /Content-Security-Policy: frame-ancestors https:\/\/www\.theziver\.com https:\/\/theziver\.com/);
});
