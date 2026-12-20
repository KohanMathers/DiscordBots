import type { Player } from 'lavalink-client';

export interface FilterPreset {
  name: string;
  description: string;
  apply(player: Player): Promise<unknown>;
}

const fm = (p: Player) => p.filterManager;

export const FILTERS: Record<string, FilterPreset> = {
  bassboost: { name: 'Bass boost', description: 'Punchier lows', apply: (p) => fm(p).setEQPreset('BassboostMedium') },
  'bassboost-high': { name: 'Bass boost (high)', description: 'A lot more bass', apply: (p) => fm(p).setEQPreset('BassboostHigh') },
  earrape: { name: 'Earrape', description: 'You were warned', apply: (p) => fm(p).setEQPreset('BassboostEarrape') },
  nightcore: { name: 'Nightcore', description: 'Faster and higher', apply: (p) => fm(p).toggleNightcore() },
  vaporwave: { name: 'Vaporwave', description: 'Slower and lower', apply: (p) => fm(p).toggleVaporwave() },
  '8d': { name: '8D', description: 'Audio circles around your head', apply: (p) => fm(p).toggleRotation(0.2) },
  karaoke: { name: 'Karaoke', description: 'Removes most vocals', apply: (p) => fm(p).toggleKaraoke() },
  tremolo: { name: 'Tremolo', description: 'Wobbling volume', apply: (p) => fm(p).toggleTremolo(4, 0.75) },
  vibrato: { name: 'Vibrato', description: 'Wobbling pitch', apply: (p) => fm(p).toggleVibrato(4, 0.75) },
  lofi: { name: 'Lo-fi', description: 'Muffled and slightly slower', apply: async (p) => { await fm(p).toggleLowPass(20); await fm(p).setSpeed(0.9); } },
  pop: { name: 'Pop EQ', description: 'Balanced for pop', apply: (p) => fm(p).setEQPreset('Pop') },
  rock: { name: 'Rock EQ', description: 'Balanced for rock', apply: (p) => fm(p).setEQPreset('Rock') },
  electronic: { name: 'Electronic EQ', description: 'Balanced for EDM', apply: (p) => fm(p).setEQPreset('Electronic') },
  classical: { name: 'Classical EQ', description: 'Balanced for orchestral', apply: (p) => fm(p).setEQPreset('Classic') },
  gaming: { name: 'Gaming EQ', description: 'Clear mids for game audio', apply: (p) => fm(p).setEQPreset('Gaming') },
  mono: { name: 'Mono', description: 'Both ears get the same audio', apply: (p) => fm(p).setAudioOutput('mono') },
};

export const FILTER_KEYS = Object.keys(FILTERS);

export async function applyFilter(player: Player, key: string | null): Promise<void> {
  await player.filterManager.resetFilters();
  if (key) {
    const preset = FILTERS[key];
    if (!preset) throw new Error(`unknown filter ${key}`);
    await preset.apply(player);
  }
  player.set('filter', key);
}

export function activeFilter(player: Player): string | null {
  return player.get<string | null>('filter') ?? null;
}
