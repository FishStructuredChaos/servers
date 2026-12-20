import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRegistryEntry, parseRegistry } from '../src/registry.js';

test('registry normalizes known games, aliases, default ports and query overrides', () => {
  const rust = normalizeRegistryEntry({ game: 'rust', name: 'Rust', address: '203.0.113.10:28015', query_port: 28017 });
  assert.equal(rust.kind, 'a2s');
  assert.equal(rust.host, '203.0.113.10');
  assert.equal(rust.port, 28015);
  assert.equal(rust.queryPort, 28017);
  assert.equal(rust.address, '203.0.113.10:28015');

  const cs2 = normalizeRegistryEntry({ game: 'Counter-Strike 2', name: 'CS2', address: '203.0.113.11' });
  assert.equal(cs2.gameId, 'cs2');
  assert.equal(cs2.port, 27015);
  assert.equal(cs2.address, '203.0.113.11:27015');

  const gmod = normalizeRegistryEntry({ game: "Garry's Mod", name: 'TTT', host: 'gmod.example.com', port: 27016 });
  assert.equal(gmod.gameId, 'gmod');
  assert.equal(gmod.kind, 'a2s');
  assert.equal(gmod.address, 'gmod.example.com:27016');

  const mc = normalizeRegistryEntry({ game: 'Minecraft: Java Edition', name: 'MC', address: 'mc.example.com' });
  assert.equal(mc.kind, 'minecraft');
  assert.equal(mc.port, 25565);
  assert.equal(mc.address, 'mc.example.com:25565');

  const sbox = normalizeRegistryEntry({ game: 'S&box', name: 'SBox', lobby_id: '109775241234567890' });
  assert.equal(sbox.kind, 'manual');
  assert.equal(sbox.host, null);
  assert.equal(sbox.address, null);
  const sboxLive = normalizeRegistryEntry({ game: 'S&box', name: 'SBox Live', address: '203.0.113.20:27015', query_port: 27016, lobby_id: '123' });
  assert.equal(sboxLive.kind, 'a2s');
  assert.equal(sboxLive.queryPort, 27016);

  const tf2 = normalizeRegistryEntry({ game: 'Team Fortress 2', name: 'TF2', address: '203.0.113.12:27015' });
  assert.equal(tf2.kind, 'a2s');

  const future = normalizeRegistryEntry({ game: 'Some Future Game', name: 'Future', host: 'future.example.com', port: 7777, query: 'a2s' });
  assert.equal(future.kind, 'a2s');
  assert.equal(future.address, 'future.example.com:7777');

  const manualOverride = normalizeRegistryEntry({ game: 'rust', name: 'Manual Rust', address: '203.0.113.13:28015', query: 'manual' });
  assert.equal(manualOverride.kind, 'manual');

  const hostWithPort = normalizeRegistryEntry({ game: 'rust', name: 'Host Port', host: '203.0.113.14:28016' });
  assert.equal(hostWithPort.address, '203.0.113.14:28016');
  assert.equal(hostWithPort.port, 28016);

  const ipv6 = normalizeRegistryEntry({ game: 'Minecraft', name: 'MC v6', address: '[2001:db8::1]:25565' });
  assert.equal(ipv6.host, '2001:db8::1');
  assert.equal(ipv6.port, 25565);
  assert.equal(ipv6.address, '[2001:db8::1]:25565');
});

test('registry skips invalid entries and accepts object or array roots', () => {
  const parsed = parseRegistry({
    servers: [
      { game: 'rust', name: 'Valid', address: '203.0.113.1:28015' },
      { game: 'rust', name: 'No target' },
      { name: 'No game', address: '203.0.113.2:28015' },
      { game: 'rust', address: '203.0.113.3:28015' },
      null,
      'nope'
    ]
  });
  assert.equal(parsed.found, true);
  assert.equal(parsed.total, 6);
  assert.equal(parsed.entries.length, 2);
  assert.equal(parsed.skipped, 4);
  assert.equal(parsed.entries[0].name, 'Valid');
  assert.equal(parsed.entries[1].name, '');

  assert.equal(parseRegistry({ servers: [] }).found, true);
  assert.equal(parseRegistry({ servers: 'nope' }).found, false);
  assert.equal(parseRegistry('test').found, false);
  assert.equal(parseRegistry([{ game: 'S&box', name: 'SBox', lobby_id: '123' }]).entries.length, 1);
});
