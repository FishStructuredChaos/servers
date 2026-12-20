import net from 'node:net';

const MAX_RESPONSE_BYTES = 1024 * 1024;
const STATUS_PROTOCOL = 47; // Status handshake works across modern Java servers.

export function encodeVarInt(value) {
  let remaining = value >>> 0;
  const bytes = [];
  do {
    let byte = remaining & 0x7f;
    remaining >>>= 7;
    if (remaining !== 0) byte |= 0x80;
    bytes.push(byte);
  } while (remaining !== 0);
  return Buffer.from(bytes);
}

export function decodeVarInt(buffer, offset = 0) {
  let value = 0;
  let position = offset;
  for (let i = 0; i < 5; i++) {
    if (position >= buffer.length) return null;
    const byte = buffer[position++];
    value |= (byte & 0x7f) << (7 * i);
    if ((byte & 0x80) === 0) return { value, next: position };
  }
  throw new Error('VarInt is too large');
}

function encodeString(value) {
  const data = Buffer.from(value, 'utf8');
  return Buffer.concat([encodeVarInt(data.length), data]);
}

function packet(packetId, payload) {
  const body = Buffer.concat([encodeVarInt(packetId), payload]);
  return Buffer.concat([encodeVarInt(body.length), body]);
}

export function buildStatusRequest(host, port, protocol = STATUS_PROTOCOL) {
  const portBytes = Buffer.from([(port >> 8) & 0xff, port & 0xff]);
  const handshake = packet(0x00, Buffer.concat([encodeVarInt(protocol), encodeString(host), portBytes, encodeVarInt(1)]));
  const request = packet(0x00, Buffer.alloc(0));
  return Buffer.concat([handshake, request]);
}

function flattenMotd(part) {
  if (typeof part === 'string') return part;
  if (Array.isArray(part)) return part.map(flattenMotd).join('');
  if (part && typeof part === 'object') {
    const text = typeof part.text === 'string' ? part.text : '';
    return text + (Array.isArray(part.extra) ? part.extra.map(flattenMotd).join('') : '');
  }
  return '';
}

export function parseMinecraftStatus(json) {
  const data = typeof json === 'string' ? JSON.parse(json) : json;
  if (!data || typeof data !== 'object') throw new Error('Minecraft status response is not an object');
  const online = Number(data.players?.online);
  const max = Number(data.players?.max);
  if (!Number.isFinite(online) || !Number.isFinite(max)) throw new Error('Minecraft status response has no player counts');
  return {
    players: Math.max(0, Math.floor(online)),
    maxPlayers: Math.max(0, Math.floor(max)),
    version: typeof data.version?.name === 'string' ? data.version.name : '',
    motd: flattenMotd(data.description).trim()
  };
}

export function decodeStatusResponse(buffer) {
  const length = decodeVarInt(buffer, 0);
  if (!length) throw new Error('truncated Minecraft status length');
  const end = length.next + length.value;
  if (buffer.length < end) throw new Error('truncated Minecraft status packet');
  const packetId = decodeVarInt(buffer, length.next);
  if (!packetId || packetId.value !== 0) throw new Error('unexpected Minecraft status packet id');
  const stringLength = decodeVarInt(buffer, packetId.next);
  if (!stringLength) throw new Error('truncated Minecraft status string');
  const jsonStart = stringLength.next;
  const jsonEnd = jsonStart + stringLength.value;
  if (jsonEnd > end) throw new Error('truncated Minecraft status JSON');
  return parseMinecraftStatus(buffer.toString('utf8', jsonStart, jsonEnd));
}

export function queryMinecraft(host, port, { timeoutMs = 3000 } = {}) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host, port });
    let buffer = Buffer.alloc(0);
    let settled = false;

    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      if (error) reject(error);
      else resolve(value);
    };

    const timer = setTimeout(() => finish(new Error(`Minecraft query timed out after ${timeoutMs}ms`)), timeoutMs);
    socket.on('error', (error) => finish(error));

    socket.on('connect', () => {
      socket.write(buildStatusRequest(host, port));
    });

    socket.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      if (buffer.length > MAX_RESPONSE_BYTES) {
        finish(new Error('Minecraft status response is too large'));
        return;
      }
      try {
        const length = decodeVarInt(buffer, 0);
        if (!length) return;
        if (length.value < 0 || length.value > MAX_RESPONSE_BYTES) {
          finish(new Error('Minecraft status response is too large'));
          return;
        }
        if (buffer.length < length.next + length.value) return;
        finish(null, decodeStatusResponse(buffer.subarray(0, length.next + length.value)));
      } catch (error) {
        finish(error);
      }
    });

    socket.on('close', () => {
      if (!settled) finish(new Error('Minecraft server closed the connection before replying'));
    });
  });
}
