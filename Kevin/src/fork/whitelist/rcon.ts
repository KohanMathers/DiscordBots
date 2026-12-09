import { Socket } from 'node:net';

const AUTH = 3;
const EXEC = 2;
const AUTH_RESPONSE = 2;
const RESPONSE = 0;

export interface RconOptions {
  host: string;
  port: number;
  password: string;
  timeoutMs: number;
}

export class RconError extends Error {
  override readonly name = 'RconError';
}

export function encodePacket(id: number, type: number, body: string): Buffer {
  const payload = Buffer.from(body, 'utf8');
  const buf = Buffer.alloc(14 + payload.length);
  buf.writeInt32LE(10 + payload.length, 0);
  buf.writeInt32LE(id, 4);
  buf.writeInt32LE(type, 8);
  payload.copy(buf, 12);
  return buf;
}

export interface Packet {
  id: number;
  type: number;
  body: string;
}

export function decodePackets(buf: Buffer): { packets: Packet[]; rest: Buffer } {
  const packets: Packet[] = [];
  let off = 0;
  while (buf.length - off >= 4) {
    const len = buf.readInt32LE(off);
    if (len < 10) throw new RconError(`bad packet length ${len}`);
    if (buf.length - off - 4 < len) break;
    const id = buf.readInt32LE(off + 4);
    const type = buf.readInt32LE(off + 8);
    const body = buf.toString('utf8', off + 12, off + 4 + len - 2);
    packets.push({ id, type, body });
    off += 4 + len;
  }
  return { packets, rest: buf.subarray(off) };
}

export function rconCommand(opts: RconOptions, command: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = new Socket();
    let pending: Buffer = Buffer.alloc(0);
    let authed = false;
    const AUTH_ID = 1;
    const CMD_ID = 2;

    const finish = (err: Error | null, value?: string) => {
      socket.removeAllListeners();
      socket.on('error', () => { });
      socket.destroy();
      if (err) reject(err);
      else resolve(value ?? '');
    };

    socket.setTimeout(opts.timeoutMs, () => finish(new RconError(`timed out after ${opts.timeoutMs} ms`)));
    socket.once('error', (err) => finish(new RconError(err.message)));
    socket.once('close', () => finish(new RconError('connection closed by server')));

    socket.on('data', (chunk: Buffer) => {
      let packets: Packet[];
      try {
        ({ packets, rest: pending } = decodePackets(Buffer.concat([pending, chunk])));
      } catch (err) {
        finish(err as Error);
        return;
      }
      for (const p of packets) {
        if (!authed) {
          if (p.type !== AUTH_RESPONSE) continue;
          if (p.id === -1) return finish(new RconError('wrong RCON password'));
          if (p.id !== AUTH_ID) continue;
          authed = true;
          socket.write(encodePacket(CMD_ID, EXEC, command));
        } else if (p.type === RESPONSE && p.id === CMD_ID) {
          return finish(null, p.body);
        }
      }
    });

    socket.connect(opts.port, opts.host, () => socket.write(encodePacket(AUTH_ID, AUTH, opts.password)));
  });
}
