import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/app/config.ts';

describe('loadConfig', () => {
  it('requires a token', () => expect(() => loadConfig({})).toThrow(/DISCORD_TOKEN/));

  it('fills in defaults', () => {
    const c = loadConfig({ DISCORD_TOKEN: 'x' });
    expect(c).toMatchObject({ LAVALINK_HOST: 'localhost', LAVALINK_PORT: 2333, LAVALINK_SECURE: false, DEFAULT_SEARCH: 'ytmsearch', IDLE_TIMEOUT: 180_000 });
  });

  it('parses flags and durations', () => {
    const c = loadConfig({ DISCORD_TOKEN: 'x', LAVALINK_SECURE: 'true', ALONE_TIMEOUT: '30s' });
    expect(c.LAVALINK_SECURE).toBe(true);
    expect(c.ALONE_TIMEOUT).toBe(30_000);
  });

  it('rejects unknown search sources', () => expect(() => loadConfig({ DISCORD_TOKEN: 'x', DEFAULT_SEARCH: 'bing' })).toThrow());
});
