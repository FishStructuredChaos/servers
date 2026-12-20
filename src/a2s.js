import dgram from 'node:dgram';
import { resolveIPv4 } from './net.js';

const A2S_INFO_REQUEST = Buffer.concat([
  Buffer.from([0xff, 0xff, 0xff, 0xff, 0x54]),
  Buffer.from('Source Engine Query\0', 'ascii')
]);
const HEADER_SIMPLE = -1;
const HEADER_SPLIT = -2;

function readCString(buffer, offset) {
  const end = buffer.indexOf(0, offset);
  if (end === -1) throw new Error('truncated A2S string');
  return { value: buffer.toString('utf8', offset, end), next: end + 1 };
}

function requireBytes(buffer, offset, count) {
  if (offset + count > buffer.length) throw new Error('truncated A2S response');
}

export function parseA2SInfo(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 7) throw new Error('A2S response is too short');
  let offset = 0;
  if (buffer.readInt32LE(0) === HEADER_SIMPLE) offset = 4;
  if (buffer[offset] !== 0x49) throw new Error(`Unexpected A2S response type 0x${(buffer[offset] ?? 0).toString(16)}`);
  offset += 1;
  requireBytes(buffer, offset, 1);
  const protocol = buffer[offset];
  offset += 1;

  const name = readCString(buffer, offset);
  offset = name.next;
  const map = readCString(buffer, offset);
  offset = map.next;
  const folder = readCString(buffer, offset);
  offset = folder.next;
  const game = readCString(buffer, offset);
  offset = game.next;

  requireBytes(buffer, offset, 9);
  offset += 2; // app ID
  const listedPlayers = buffer[offset++];
  const maxPlayers = buffer[offset++];
  const bots = buffer[offset++];
  const serverType = String.fromCharCode(buffer[offset++]);
  const environment = String.fromCharCode(buffer[offset++]);
  const visibility = buffer[offset++];
  const vac = buffer[offset++];
  const version = readCString(buffer, offset);
  offset = version.next;

  let keywords = '';
  let port = null;
  let steamId = null;
  if (offset < buffer.length) {
    const edf = buffer[offset++];
    if (edf & 0x80) { requireBytes(buffer, offset, 2); port = buffer.readUInt16LE(offset); offset += 2; }
    if (edf & 0x10) { requireBytes(buffer, offset, 8); steamId = buffer.readBigUInt64LE(offset).toString(); offset += 8; }
    if (edf & 0x40) {
      requireBytes(buffer, offset, 2);
      offset += 2;
      offset = readCString(buffer, offset).next;
    }
    if (edf & 0x20) {
      const tags = readCString(buffer, offset);
      keywords = tags.value;
      offset = tags.next;
    }
    if (edf & 0x01) { requireBytes(buffer, offset, 8); offset += 8; }
  }

  // Bots are included in the A2S player byte; report human players only.
  return {
    protocol,
    name: name.value,
    map: map.value,
    folder: folder.value,
    game: game.value,
    players: Math.max(0, listedPlayers - bots),
    maxPlayers,
    bots,
    listedPlayers,
    serverType,
    environment,
    visibility,
    vac,
    version: version.value,
    keywords,
    port,
    steamId
  };
}

function collectResponse(message, state) {
  if (!Buffer.isBuffer(message) || message.length < 5) throw new Error('A2S packet is too short');
  const header = message.readInt32LE(0);
  if (header === HEADER_SIMPLE) return message;
  if (header !== HEADER_SPLIT) throw new Error(`Unexpected A2S packet header ${header}`);

  if (message.length < 12) throw new Error('truncated A2S split packet');
  const id = message.readUInt32LE(4);
  if ((id & 0x80000000) !== 0) throw new Error('compressed A2S responses are not supported');
  const total = message[8];
  const number = message[9];
  if (total < 1 || total > 64 || number >= total) throw new Error('invalid A2S split packet');
  if (state.id === null) state.id = id;
  if (state.id !== id || (state.total !== null && state.total !== total)) throw new Error('inconsistent A2S split packets');
  state.total = total;
  if (!state.fragments.has(number)) state.fragments.set(number, message.subarray(12));
  if (state.fragments.size < total) return null;
  const parts = [];
  for (let i = 0; i < total; i++) parts.push(state.fragments.get(i));
  return Buffer.concat(parts);
}

export async function queryA2S(host, port, { timeoutMs = 3000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  const ip = await resolveIPv4(host, timeoutMs);
  const remainingMs = Math.max(1, deadline - Date.now());
  return new Promise((resolve, reject) => {
    const socket = dgram.createSocket('udp4');
    const splitState = { id: null, total: null, fragments: new Map() };
    let settled = false;
    let challengeSent = false;
    let retryTimer = null;
    const retryDelay = Math.max(20, Math.min(1000, Math.floor(remainingMs / 3)));

    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(retryTimer);
      try { socket.close(); } catch { /* already closed */ }
      if (error) reject(error);
      else resolve(value);
    };

    const timer = setTimeout(() => finish(new Error(`A2S query timed out after ${timeoutMs}ms`)), remainingMs);

    const send = (payload) => {
      socket.send(payload, port, ip, (error) => {
        if (error) finish(error);
      });
      clearTimeout(retryTimer);
      retryTimer = setTimeout(() => {
        if (!settled) send(payload);
      }, retryDelay);
    };

    socket.on('error', (error) => finish(error));
    socket.on('message', (message) => {
      if (settled) return;
      try {
        if (message.length >= 9 && message.readInt32LE(0) === HEADER_SIMPLE && message[4] === 0x41) {
          if (challengeSent) return;
          challengeSent = true;
          send(Buffer.concat([A2S_INFO_REQUEST, message.subarray(5, 9)]));
          return;
        }
        const response = collectResponse(message, splitState);
        if (!response) return;
        finish(null, parseA2SInfo(response));
      } catch (error) {
        finish(error);
      }
    });

    send(A2S_INFO_REQUEST);
  });
}
