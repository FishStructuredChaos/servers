import test from 'node:test';
import assert from 'node:assert/strict';
import { parseA2SInfo, queryA2S } from '../src/a2s.js';
import { buildA2SInfoPacket, startA2SMock } from '../test-support/helpers.js';

test('parseA2SInfo reads server info and excludes bots from players', () => {
  const info = parseA2SInfo(buildA2SInfoPacket({ name: 'Fish Rust', map: 'Procedural Map', players: 8, maxPlayers: 50, bots: 2 }));
  assert.equal(info.name, 'Fish Rust');
  assert.equal(info.map, 'Procedural Map');
  assert.equal(info.players, 6);
  assert.equal(info.listedPlayers, 8);
  assert.equal(info.maxPlayers, 50);
  assert.equal(info.bots, 2);
});

test('parseA2SInfo reads EDF keywords, port and server SteamID', () => {
  const info = parseA2SInfo(buildA2SInfoPacket({ map: '', port: 27015, steamId: '85568392937164698', keywords: 'gameident:facepunch.sandbox,mapident:3819578493' }));
  assert.equal(info.keywords, 'gameident:facepunch.sandbox,mapident:3819578493');
  assert.equal(info.port, 27015);
  assert.equal(info.steamId, '85568392937164698');
});

test('parseA2SInfo rejects a non-info packet', () => {
  assert.throws(() => parseA2SInfo(Buffer.from([0xff, 0xff, 0xff, 0xff, 0x44, 0x00, 0x00, 0x00])), /Unexpected A2S response type/);
});

test('queryA2S answers a challenge and parses the server response', async () => {
  const mock = await startA2SMock({ info: { name: 'Fish Rust EU', players: 12, maxPlayers: 100, bots: 2 } });
  try {
    const info = await queryA2S('127.0.0.1', mock.port, { timeoutMs: 1000 });
    assert.equal(info.name, 'Fish Rust EU');
    assert.equal(info.players, 10);
    assert.equal(info.maxPlayers, 100);
    assert.equal(mock.requests.length, 2);
    assert.equal(mock.requests[0].length, 25);
    assert.equal(mock.requests[1].length, 29);
    assert.deepEqual([...mock.requests[1].message.subarray(25, 29)], [0x11, 0x22, 0x33, 0x44]);
  } finally {
    await mock.close();
  }
});

test('queryA2S reassembles an uncompressed split response', async () => {
  const mock = await startA2SMock({ mode: 'split', delayBetweenSplitMs: 15, info: { name: 'Split Server', players: 3, maxPlayers: 10, bots: 0 } });
  try {
    const info = await queryA2S('127.0.0.1', mock.port, { timeoutMs: 1000 });
    assert.equal(info.name, 'Split Server');
    assert.equal(info.players, 3);
    assert.equal(info.maxPlayers, 10);
  } finally {
    await mock.close();
  }
});

test('queryA2S times out when the server never replies', async () => {
  const mock = await startA2SMock({ mode: 'silent' });
  try {
    await assert.rejects(queryA2S('127.0.0.1', mock.port, { timeoutMs: 120 }), /timed out/);
  } finally {
    await mock.close();
  }
});

test('queryA2S retries when the first request packet is lost', async () => {
  const mock = await startA2SMock({ mode: 'drop-first', info: { name: 'Retry Server', players: 4, maxPlayers: 10, bots: 0 } });
  try {
    const info = await queryA2S('127.0.0.1', mock.port, { timeoutMs: 600 });
    assert.equal(info.name, 'Retry Server');
    assert.equal(info.players, 4);
    assert.equal(mock.requests.length, 3);
  } finally {
    await mock.close();
  }
});
