import dgram from 'node:dgram';
import net from 'node:net';
import { decodeVarInt, encodeVarInt } from '../src/minecraft.js';

function cstring(value) {
  return Buffer.from(`${value}\0`, 'utf8');
}

export function buildA2SInfoPacket({
  name = 'FISH Test Server',
  map = 'Procedural Map',
  folder = 'rust',
  game = 'Rust',
  players = 5,
  maxPlayers = 20,
  bots = 1,
  version = '1.0.0',
  keywords = null,
  port = null,
  steamId = null
} = {}) {
  const parts = [
    Buffer.from([0xff, 0xff, 0xff, 0xff, 0x49, 17]),
    cstring(name),
    cstring(map),
    cstring(folder),
    cstring(game),
    Buffer.from([0xde, 0xad]),
    Buffer.from([players, maxPlayers, bots, 'd'.charCodeAt(0), 'l'.charCodeAt(0), 0, 1]),
    cstring(version)
  ];
  const edf = (port !== null ? 0x80 : 0) | (steamId !== null ? 0x10 : 0) | (keywords !== null ? 0x20 : 0);
  if (edf) {
    parts.push(Buffer.from([edf]));
    if (port !== null) {
      const b = Buffer.alloc(2);
      b.writeUInt16LE(port, 0);
      parts.push(b);
    }
    if (steamId !== null) {
      const b = Buffer.alloc(8);
      b.writeBigUInt64LE(BigInt(steamId), 0);
      parts.push(b);
    }
    if (keywords !== null) parts.push(cstring(keywords));
  }
  return Buffer.concat(parts);
}

function splitPackets(payload) {
  const middle = Math.ceil(payload.length / 2);
  const parts = [payload.subarray(0, middle), payload.subarray(middle)];
  return parts.map((part, number) => {
    const header = Buffer.alloc(12);
    header.writeInt32LE(-2, 0);
    header.writeUInt32LE(0x11223344, 4);
    header[8] = parts.length;
    header[9] = number;
    header.writeUInt16LE(1400, 10);
    return Buffer.concat([header, part]);
  });
}

export async function startA2SMock({ mode = 'normal', info = {}, challenge = Buffer.from([0x11, 0x22, 0x33, 0x44]), delayBetweenSplitMs = 0 } = {}) {
  const socket = dgram.createSocket('udp4');
  const requests = [];
  const infoPacket = buildA2SInfoPacket(info);
  let droppedFirst = false;

  socket.on('message', (message, remote) => {
    requests.push({ length: message.length, message: Buffer.from(message) });
    if (mode === 'drop-first' && !droppedFirst) {
      droppedFirst = true;
      return;
    }
    if (mode === 'silent') return;
    if (mode === 'half') {
      if (message.length === 25) socket.send(Buffer.concat([Buffer.from([0xff, 0xff, 0xff, 0xff, 0x41]), challenge]), remote.port, remote.address);
      return;
    }
    if (message.length === 25) {
      socket.send(Buffer.concat([Buffer.from([0xff, 0xff, 0xff, 0xff, 0x41]), challenge]), remote.port, remote.address);
      return;
    }
    if (message.length === 29 && message.subarray(25, 29).equals(challenge)) {
      if (mode === 'split') {
        const packets = splitPackets(infoPacket);
        socket.send(packets[0], remote.port, remote.address);
        const sendSecond = () => socket.send(packets[1], remote.port, remote.address);
        if (delayBetweenSplitMs > 0) setTimeout(sendSecond, delayBetweenSplitMs);
        else sendSecond();
        return;
      }
      socket.send(infoPacket, remote.port, remote.address);
    }
  });

  await new Promise((resolve, reject) => {
    socket.once('error', reject);
    socket.bind(0, '127.0.0.1', resolve);
  });
  return {
    port: socket.address().port,
    requests,
    close: () => new Promise((resolve) => socket.close(resolve))
  };
}

export function buildMinecraftResponse(status) {
  const json = Buffer.from(JSON.stringify(status), 'utf8');
  const body = Buffer.concat([encodeVarInt(0), encodeVarInt(json.length), json]);
  return Buffer.concat([encodeVarInt(body.length), body]);
}

function parseMinecraftRequest(buffer) {
  const packetLength = decodeVarInt(buffer, 0);
  if (!packetLength) return null;
  const packetEnd = packetLength.next + packetLength.value;
  const requestEnd = packetEnd + 2;
  if (buffer.length < requestEnd) return null;

  let offset = packetLength.next;
  const packetId = decodeVarInt(buffer, offset);
  offset = packetId.next;
  const protocol = decodeVarInt(buffer, offset);
  offset = protocol.next;
  const hostLength = decodeVarInt(buffer, offset);
  offset = hostLength.next;
  const host = buffer.toString('utf8', offset, offset + hostLength.value);
  offset += hostLength.value;
  const port = buffer.readUInt16BE(offset);
  offset += 2;
  const nextState = decodeVarInt(buffer, offset);
  return {
    packetId: packetId.value,
    protocol: protocol.value,
    host,
    port,
    nextState: nextState.value,
    requestPacketLength: buffer[packetEnd],
    requestPacketId: buffer[packetEnd + 1]
  };
}

export async function startMinecraftMock({ mode = 'normal', status = {}, responseOverride = null } = {}) {
  const payload = responseOverride ?? buildMinecraftResponse({
    version: { name: 'Paper 1.21.4', protocol: 769 },
    players: { max: 20, online: 7 },
    description: { text: 'Fish ', extra: [{ text: 'MC' }] },
    ...status
  });
  const requests = [];
  const sockets = new Set();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    if (mode === 'slow') {
      const timer = setInterval(() => {
        if (!socket.destroyed) socket.write(Buffer.from([0x05]));
      }, 30);
      socket.on('close', () => clearInterval(timer));
      socket.on('error', () => clearInterval(timer));
      return;
    }
    let buffer = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      const parsed = parseMinecraftRequest(buffer);
      if (!parsed) return;
      requests.push(parsed);
      if (mode === 'normal') socket.write(payload);
    });
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    port: server.address().port,
    requests,
    close: () => new Promise((resolve) => {
      for (const socket of sockets) socket.destroy();
      server.close(resolve);
    })
  };
}
