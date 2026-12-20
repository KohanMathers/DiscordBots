import type { Track } from 'lavalink-client';
import { describe, expect, it } from 'vitest';
import { normaliseTitle, pickFresh } from '../src/music/autoplay.ts';
import { votesNeeded } from '../src/discord/actions.ts';

const track = (identifier: string, title: string, isStream = false) =>
  ({ info: { identifier, title, author: 'x', duration: 1000, isStream } }) as unknown as Track;

describe('normaliseTitle', () => {
  it('treats different uploads of the same song as equal', () => {
    expect(normaliseTitle('Song Name (Official Video)')).toBe(normaliseTitle('Song Name [Lyrics]'));
    expect(normaliseTitle('Song Name - Official Music Video HD')).toBe('song name');
  });
});

describe('pickFresh', () => {
  it('skips played ids, same-title reuploads, streams and duplicates', () => {
    const played = [track('a', 'First Song')];
    const candidates = [
      track('a', 'First Song'),
      track('b', 'First Song (Official Audio)'),
      track('c', 'Live Radio', true),
      track('d', 'Second Song'),
      track('e', 'Second Song [Lyrics]'),
      track('f', 'Third Song'),
      track('g', 'Fourth Song'),
    ];
    expect(pickFresh(candidates, played, 2).map((t) => t.info.identifier)).toEqual(['d', 'f']);
  });
});

describe('votesNeeded', () => {
  it.each([
    [0, 1],
    [1, 1],
    [2, 1],
    [3, 2],
    [4, 2],
    [5, 3],
  ])('%d listeners -> %d votes', (n, out) => expect(votesNeeded(n)).toBe(out));
});
