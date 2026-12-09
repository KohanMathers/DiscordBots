import { createServer, type Server } from 'node:net';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { parseWhitelistConfig } from '../src/fork/whitelist/config.ts';
import { lookupProfile, stripFormatting, USERNAME } from '../src/fork/whitelist/index.ts';
import { decodePackets, encodePacket, rconCommand } from '../src/fork/whitelist/rcon.ts';

const MOJANG = 'https://api.mojang.com/users/profiles/minecraft/';
const fakeFetch = (status: number, body?: unknown) =>
  (async (url: URL | string) => {
    fakeFetch.lastUrl = String(url);
    return new Response(body === undefined ? null : JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
fakeFetch.lastUrl = '';

describe('Mojang lookup', () => {
  it('returns the canonical name on 200', async () => {
    const r = await lookupProfile('ieatsystemfiles', MOJANG, fakeFetch(200, { id: 'fb6647dbad524a549c7b56fff703c299', name: 'IEatSystemFiles' }));
    expect(r).toEqual({ status: 'found', id: 'fb6647dbad524a549c7b56fff703c299', name: 'IEatSystemFiles' });
    expect(fakeFetch.lastUrl).toBe(`${MOJANG}ieatsystemfiles`);
  });
  it('treats 404 with an errorMessage body, and 204, as missing', async () => {
    const body = { path: '/users/profiles/minecraft/nope', errorMessage: "Couldn't find any profile with name nope" };
    expect(await lookupProfile('nope', MOJANG, fakeFetch(404, body))).toEqual({ status: 'missing' });
    expect(await lookupProfile('nope', MOJANG, fakeFetch(204))).toEqual({ status: 'missing' });
  });
  it('reports outages separately', async () => {
    expect((await lookupProfile('x', MOJANG, fakeFetch(503))).status).toBe('unavailable');
    const boom = (async () => {
      throw new Error('ECONNRESET');
    }) as unknown as typeof fetch;
    expect(await lookupProfile('x', MOJANG, boom)).toEqual({ status: 'unavailable', detail: 'ECONNRESET' });
  });
  it('validates usernames locally', () => {
    expect(USERNAME.test('IEatSystemFiles')).toBe(true);
    expect(USERNAME.test('a_b_9')).toBe(true);
    expect(USERNAME.test('has space')).toBe(false);
    expect(USERNAME.test('../etc')).toBe(false);
    expect(USERNAME.test('x'.repeat(17))).toBe(false);
  });
  it('strips § codes from server replies', () => expect(stripFormatting('§aAdded §lBob§r to the whitelist ')).toBe('Added Bob to the whitelist'));
});

describe('RCON packets', () => {
  it('round-trips and handles split frames', () => {
    const a = encodePacket(7, 2, 'whitelist add Bob');
    const b = encodePacket(8, 0, '');
    const both = Buffer.concat([a, b]);
    const first = decodePackets(both.subarray(0, a.length + 3));
    expect(first.packets).toEqual([{ id: 7, type: 2, body: 'whitelist add Bob' }]);
    const second = decodePackets(Buffer.concat([first.rest, both.subarray(a.length + 3)]));
    expect(second.packets).toEqual([{ id: 8, type: 0, body: '' }]);
    expect(second.rest.length).toBe(0);
  });
});

describe('RCON client', () => {
  let server: Server | undefined;
  afterEach(() => server?.close());

  function fakeMinecraft(password: string): Promise<{ port: number; commands: string[] }> {
    const commands: string[] = [];
    server = createServer((sock) => {
      let buf: Buffer = Buffer.alloc(0);
      sock.on('data', (chunk: Buffer) => {
        const { packets, rest } = decodePackets(Buffer.concat([buf, chunk]));
        buf = rest;
        for (const p of packets) {
          if (p.type === 3) sock.write(encodePacket(p.body === password ? p.id : -1, 2, ''));
          else if (p.type === 2) {
            commands.push(p.body);
            sock.write(encodePacket(p.id, 0, `Added ${p.body.split(' ').pop()} to the whitelist`));
          }
        }
      });
    });
    return new Promise((res) => server!.listen(0, '127.0.0.1', () => res({ port: (server!.address() as AddressInfo).port, commands })));
  }

  it('authenticates and returns the command reply', async () => {
    const { port, commands } = await fakeMinecraft('hunter2');
    const reply = await rconCommand({ host: '127.0.0.1', port, password: 'hunter2', timeoutMs: 2000 }, 'whitelist add IEatSystemFiles');
    expect(reply).toBe('Added IEatSystemFiles to the whitelist');
    expect(commands).toEqual(['whitelist add IEatSystemFiles']);
  });
  it('rejects a wrong password without sending the command', async () => {
    const { port, commands } = await fakeMinecraft('hunter2');
    await expect(rconCommand({ host: '127.0.0.1', port, password: 'nope', timeoutMs: 2000 }, 'whitelist add x')).rejects.toThrow(/wrong RCON password/);
    expect(commands).toEqual([]);
  });
  it('times out against a silent server', async () => {
    server = createServer(() => {});
    const port = await new Promise<number>((res) => server!.listen(0, '127.0.0.1', () => res((server!.address() as AddressInfo).port)));
    await expect(rconCommand({ host: '127.0.0.1', port, password: 'x', timeoutMs: 600 }, 'list')).rejects.toThrow(/timed out/);
  });
});

describe('whitelist config', () => {
  it('has sensible defaults', () => {
    const c = parseWhitelistConfig({});
    expect(c.WHITELIST_RCON_PORT).toBe(25575);
    expect(c.WHITELIST_RCON_COMMAND).toBe('whitelist add {name}');
    expect(c.WHITELIST_MOJANG_URL).toBe(MOJANG);
    expect(c.WHITELIST_RCON_HOST).toBeUndefined();
    expect(c.WHITELIST_CHANNEL_ID).toBeUndefined();
  });
  it('rejects bad values', () => {
    expect(() => parseWhitelistConfig({ WHITELIST_RCON_COMMAND: 'whitelist add' })).toThrow(/\{name\}/);
    expect(() => parseWhitelistConfig({ WHITELIST_CHANNEL_ID: 'general' })).toThrow(/channel ID/);
    expect(() => parseWhitelistConfig({ WHITELIST_RCON_PORT: '99999' })).toThrow();
  });
});
