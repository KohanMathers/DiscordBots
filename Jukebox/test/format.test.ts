import { describe, expect, it } from 'vitest';
import { escapeMarkdown, formatDuration, isUrl, parseTimestamp, progressBar, truncate } from '../src/music/format.ts';

describe('formatDuration', () => {
  it.each([
    [0, '0:00'],
    [5_000, '0:05'],
    [65_000, '1:05'],
    [3_600_000, '1:00:00'],
    [3_725_000, '1:02:05'],
    [-1, '0:00'],
    [Number.NaN, '0:00'],
  ])('%d ms -> %s', (ms, out) => expect(formatDuration(ms)).toBe(out));
});

describe('parseTimestamp', () => {
  it.each([
    ['90', { kind: 'absolute', ms: 90_000 }],
    ['1:30', { kind: 'absolute', ms: 90_000 }],
    ['01:02:03', { kind: 'absolute', ms: 3_723_000 }],
    ['2m10s', { kind: 'absolute', ms: 130_000 }],
    ['1h', { kind: 'absolute', ms: 3_600_000 }],
    ['+30', { kind: 'relative', ms: 30_000 }],
    ['-15', { kind: 'relative', ms: -15_000 }],
    ['- 1:00', { kind: 'relative', ms: -60_000 }],
    ['+1m', { kind: 'relative', ms: 60_000 }],
  ])('%s', (input, out) => expect(parseTimestamp(input)).toEqual(out));

  it.each(['', 'abc', '1:75', '1:2:3:4', '+', 'm'])('rejects %j', (input) => expect(parseTimestamp(input)).toBeNull());
});

describe('progressBar', () => {
  it('puts the marker at the start, middle and end', () => {
    expect(progressBar(0, 100, 5)).toBe('🔘▬▬▬▬');
    expect(progressBar(50, 100, 5)).toBe('▬▬🔘▬▬');
    expect(progressBar(100, 100, 5)).toBe('▬▬▬▬🔘');
    expect(progressBar(500, 100, 5)).toBe('▬▬▬▬🔘');
  });
  it('shows LIVE without a duration', () => expect(progressBar(10, 0)).toBe('🔴 LIVE'));
});

describe('text helpers', () => {
  it('truncates with an ellipsis', () => {
    expect(truncate('hello', 10)).toBe('hello');
    expect(truncate('hello world', 6)).toBe('hello…');
  });
  it('escapes markdown that breaks link labels', () => expect(escapeMarkdown('a [b] *c*')).toBe('a \\[b\\] \\*c\\*'));
  it('detects urls', () => {
    expect(isUrl('https://open.spotify.com/track/abc')).toBe(true);
    expect(isUrl('never gonna give you up')).toBe(false);
  });
});
