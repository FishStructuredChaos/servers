import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { parseRegistry } from '../src/registry.js';
import { scanRegistry } from '../src/scan-core.js';
import { startA2SMock, startMinecraftMock } from '../test-support/helpers.js';

const execFileAsync = promisify(execFile);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('scanRegistry merges live A2S and Minecraft status into the registry schema', async () => {
  const a2s = await startA2SMock({ info: { name: 'Live Rust', map: 'Procedural Map', players: 12, maxPlayers: 100, bots: 2 } });
  const offline = await startA2SMock({ mode: 'silent' });
  const minecraft = await startMinecraftMock({ status: { players: { online: 9, max: 30 } } });
  try {
    const parsed = parseRegistry({
      servers: [
        { game: 'rust', name: 'Rust Main', address: '127.0.0.1:1', query_port: a2s.port, country: 'DE', tags: ['EU'], status: 'offline', updated_at: '2020-01-01T00:00:00Z' },
        { game: 'cs2', name: 'CS2 Offline', address: `127.0.0.1:${offline.port}`, players: 5, max_players: 32, map: 'de_mirage', country: 'LT' },
        { game: 'Minecraft: Java Edition', name: 'MC Live', address: `127.0.0.1:${minecraft.port}`, map: 'Overworld', country: 'GB' },
        { game: 'S&box', name: 'SBox Manual', lobby_id: '109775241234567890', country: 'US', players: 3, max_players: 16, status: 'online', updated_at: '2026-12-19T18:00:00Z' },
        { game: 'Some Future Game', name: 'Future A2S', host: '127.0.0.1', port: a2s.port, query: 'a2s' }
      ]
    });
    assert.equal(parsed.skipped, 0);

    const now = new Date('2026-12-19T21:00:00.000Z');
    const { output, report } = await scanRegistry(parsed.entries, { timeoutMs: 300, concurrency: 3, now });
    assert.equal(output.updated_at, '2026-12-19T21:00:00.000Z');
    assert.deepEqual(output.servers.map(server => server.name), ['Live Rust', 'CS2 Offline', 'MC Live', 'SBox Manual', 'Live Rust']);
    assert.deepEqual(report.map(item => item.status), ['online', 'offline', 'online', 'manual', 'online']);

    const [rust, cs2, mc, sbox, future] = output.servers;
    assert.equal(rust.status, 'online');
    assert.equal(rust.players, 10);
    assert.equal(rust.max_players, 100);
    assert.equal(rust.map, 'Procedural Map');
    assert.equal(rust.address, '127.0.0.1:1');
    assert.equal(rust.query_port, a2s.port);
    assert.equal(rust.country, 'DE');
    assert.deepEqual(rust.tags, ['EU']);
    assert.equal(rust.updated_at, now.toISOString());

    assert.equal(cs2.status, 'offline');
    assert.equal(cs2.players, null);
    assert.equal(cs2.max_players, 32);
    assert.equal(cs2.map, 'de_mirage');
    assert.equal(cs2.updated_at, now.toISOString());

    assert.equal(mc.status, 'online');
    assert.equal(mc.players, 9);
    assert.equal(mc.max_players, 30);
    assert.equal(mc.map, 'Overworld');
    assert.equal(mc.updated_at, now.toISOString());

    assert.equal(sbox.status, 'online');
    assert.equal(sbox.players, 3);
    assert.equal(sbox.updated_at, '2026-12-19T18:00:00Z');

    assert.equal(future.status, 'online');
    assert.equal(future.players, 10);
  } finally {
    await Promise.all([a2s.close(), offline.close(), minecraft.close()]);
  }
});

test('scanRegistry keeps a manual map when A2S reports an empty map', async () => {
  const a2s = await startA2SMock({ info: { name: 'S&box AWS', map: '', folder: 'sbox', game: 'Sandbox', players: 0, maxPlayers: 21, bots: 0 } });
  try {
    const parsed = parseRegistry({
      servers: [{ game: 'S&box', name: 'SBox AWS', address: '127.0.0.1:27015', query_port: a2s.port, map: 'softsplit.gm_bigcity', query: 'a2s' }]
    });
    const { output, report } = await scanRegistry(parsed.entries, { timeoutMs: 300, concurrency: 2, now: new Date('2026-12-19T21:00:00Z') });
    assert.equal(report[0].status, 'online');
    assert.equal(output.servers[0].status, 'online');
    assert.equal(output.servers[0].players, 0);
    assert.equal(output.servers[0].max_players, 21);
    assert.equal(output.servers[0].map, 'softsplit.gm_bigcity');
  } finally {
    await a2s.close();
  }
});

test('scanRegistry resolves an S&box workshop map and server SteamID from A2S', async () => {
  const a2s = await startA2SMock({ info: { name: 'S&box AWS', map: '', folder: 'sbox', game: 'Sandbox', players: 0, maxPlayers: 21, bots: 0, keywords: 'gameident:facepunch.sandbox,mapident:3819578493', steamId: '85568392937164698' } });
  try {
    const parsed = parseRegistry({
      servers: [{ game: 'S&box', name: 'SBox AWS', address: '127.0.0.1:27015', query_port: a2s.port, map: 'Old Map', query: 'a2s' }]
    });
    const { output } = await scanRegistry(parsed.entries, {
      timeoutMs: 300,
      concurrency: 2,
      mapLookup: async (id) => id === '3819578493' ? 'Big City' : null
    });
    assert.equal(output.servers[0].map, 'Big City');
    assert.equal(output.servers[0].lobby_id, '85568392937164698');
  } finally {
    await a2s.close();
  }
});

test('scanRegistry falls back to the manual map when map lookup fails', async () => {
  const a2s = await startA2SMock({ info: { name: 'S&box AWS', map: '', folder: 'sbox', game: 'Sandbox', players: 0, maxPlayers: 21, bots: 0, keywords: 'mapident:3819578493' } });
  try {
    const parsed = parseRegistry({
      servers: [{ game: 'S&box', name: 'SBox AWS', address: '127.0.0.1:27015', query_port: a2s.port, map: 'Old Map', query: 'a2s' }]
    });
    const { output } = await scanRegistry(parsed.entries, {
      timeoutMs: 300,
      concurrency: 2,
      mapLookup: async () => { throw new Error('lookup failed'); }
    });
    assert.equal(output.servers[0].map, 'Old Map');
  } finally {
    await a2s.close();
  }
});

test('scanRegistry prefers a valid country tag over the geo lookup', async () => {
  const parsed = parseRegistry({
    servers: [{ game: 'Rust', name: 'Tagged', address: '8.8.8.8:28015', query: 'manual', tags: ['Sandbox', 'EU'] }]
  });
  let called = false;
  const { output } = await scanRegistry(parsed.entries, { geoLookup: async () => { called = true; return 'SE'; } });
  assert.equal(output.servers[0].country, 'EU');
  assert.equal(called, false);
});

test('scanRegistry fills missing country from geo lookup and keeps existing countries', async () => {
  const parsed = parseRegistry({
    servers: [
      { game: 'Rust', name: 'Geo', address: '8.8.8.8:28015', query: 'manual' },
      { game: 'Rust', name: 'Known', address: '8.8.8.8:28015', query: 'manual', country: 'DE' }
    ]
  });
  const { output } = await scanRegistry(parsed.entries, {
    geoLookup: async (host) => host === '8.8.8.8' ? 'US' : null
  });
  assert.equal(output.servers[0].country, 'US');
  assert.equal(output.servers[1].country, 'DE');
});

test('scan CLI reads a registry file and writes status JSON', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'fish-servers-'));
  const registryFile = path.join(dir, 'registry.json');
  const outputFile = path.join(dir, 'out', 'servers.json');
  await fs.writeFile(registryFile, JSON.stringify({
    servers: [{ game: 'S&box', name: 'CLI SBox', lobby_id: '1234567890', country: 'LT', players: 2, max_players: 8 }]
  }));
  try {
    const { stdout } = await execFileAsync(process.execPath, ['src/scan.js'], {
      cwd: root,
      env: { ...process.env, REGISTRY_FILE: registryFile, OUTPUT_FILE: outputFile }
    });
    assert.match(stdout, /SBox Manual|CLI SBox/);
    assert.match(stdout, /1 manual/);
    const output = JSON.parse(await fs.readFile(outputFile, 'utf8'));
    assert.equal(output.servers.length, 1);
    assert.equal(output.servers[0].name, 'CLI SBox');
    assert.equal(output.servers[0].players, 2);

    await fs.writeFile(registryFile, 'test');
    await assert.rejects(
      execFileAsync(process.execPath, ['src/scan.js'], { cwd: root, env: { ...process.env, REGISTRY_FILE: registryFile, OUTPUT_FILE: outputFile } }),
      (error) => /Registry is not valid JSON/.test(error.stderr)
    );
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
