import { describe, expect, it } from 'vitest';
import { cleanTitle, paginateLyrics } from '../src/discord/commands/extras.ts';

describe('cleanTitle', () => {
  it('drops video tags and features', () => {
    expect(cleanTitle('Artist - Song (Official Video) [4K]')).toBe('Artist - Song');
    expect(cleanTitle('Song ft. Someone Else')).toBe('Song');
  });
});

describe('paginateLyrics', () => {
  it('keeps short lyrics on one page', () => expect(paginateLyrics('a\nb\n\nc')).toEqual(['a\nb\n\nc']));

  it('splits on verses and keeps every page under the limit', () => {
    const verse = Array.from({ length: 8 }, (_, n) => `line ${n} of a verse`).join('\n');
    const text = Array.from({ length: 30 }, () => verse).join('\n\n');
    const pages = paginateLyrics(text, 500);
    expect(pages.length).toBeGreaterThan(1);
    for (const p of pages) expect(p.length).toBeLessThanOrEqual(500);
    expect(pages.join('\n\n').replace(/\s+/g, ' ')).toBe(text.replace(/\s+/g, ' '));
  });

  it('splits a single huge verse on lines', () => {
    const verse = Array.from({ length: 200 }, (_, n) => `line ${n}`).join('\n');
    for (const p of paginateLyrics(verse, 300)) expect(p.length).toBeLessThanOrEqual(300);
  });
});
