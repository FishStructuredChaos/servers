import test from 'node:test';
import assert from 'node:assert/strict';
import { parseMinecraftStatus, queryMinecraft } from '../src/minecraft.js';
import { startMinecraftMock } from '../test-support/helpers.js';

test('parseMinecraftStatus reads players, max, version and MOTD', () => {
  const status = parseMinecraftStatus({
    version: { name: 'Paper 1.21.4' },
    players: { online: 5, max: 20 },
    description: { text: 'Fish ', extra: [{ text: 'MC' }] }
  });
  assert.deepEqual(status, { players: 5, maxPlayers: 20, version: 'Paper 1.21.4', motd: 'Fish MC' });
  assert.throws(() => parseMinecraftStatus({ version: {} }), /no player counts/);
});

test('queryMinecraft sends a Java status handshake and parses the reply', async () => {
  const mock = await startMinecraftMock();
  try {
    const status = await queryMinecraft('127.0.0.1', mock.port, { timeoutMs: 1000 });
    assert.equal(status.players, 7);
    assert.equal(status.maxPlayers, 20);
    assert.equal(status.version, 'Paper 1.21.4');
    assert.equal(status.motd, 'Fish MC');
    assert.equal(mock.requests.length, 1);
    assert.deepEqual(
      { packetId: mock.requests[0].packetId, nextState: mock.requests[0].nextState, host: mock.requests[0].host, port: mock.requests[0].port },
      { packetId: 0, nextState: 1, host: '127.0.0.1', port: mock.port }
    );
    assert.equal(mock.requests[0].requestPacketLength, 1);
    assert.equal(mock.requests[0].requestPacketId, 0);
  } finally {
    await mock.close();
  }
});

test('queryMinecraft times out when the server accepts but never replies', async () => {
  const mock = await startMinecraftMock({ mode: 'silent' });
  try {
    await assert.rejects(queryMinecraft('127.0.0.1', mock.port, { timeoutMs: 120 }), /timed out/);
  } finally {
    await mock.close();
  }
});

test('queryMinecraft uses an absolute deadline when the server trickles bytes', async () => {
  const mock = await startMinecraftMock({ mode: 'slow' });
  try {
    const startedAt = Date.now();
    await assert.rejects(queryMinecraft('127.0.0.1', mock.port, { timeoutMs: 180 }), /timed out/);
    assert.ok(Date.now() - startedAt < 1500);
  } finally {
    await mock.close();
  }
});
