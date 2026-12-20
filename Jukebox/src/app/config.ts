import { z } from 'zod';

export function parseDuration(value: string): number {
  const m = value.trim().match(/^(\d+(?:\.\d+)?)\s*(ms|s|m|h|d)?$/i);
  if (!m) throw new Error(`invalid duration "${value}"`);
  const n = Number(m[1]);
  const unit = (m[2] ?? 'ms').toLowerCase();
  const factor = { ms: 1, s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 }[unit] ?? 1;
  return Math.round(n * factor);
}

const duration = (fallback: string) =>
  z
    .string()
    .default(fallback)
    .transform((v, ctx) => {
      try {
        return parseDuration(v);
      } catch (e) {
        ctx.addIssue({ code: 'custom', message: (e as Error).message });
        return z.NEVER;
      }
    });

const flag = (fallback: boolean) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v.trim() === '' ? fallback : /^(1|true|yes|on)$/i.test(v.trim())));

export const SEARCH_SOURCES = ['ytmsearch', 'ytsearch', 'scsearch', 'spsearch', 'dzsearch', 'amsearch'] as const;
export type SearchSource = (typeof SEARCH_SOURCES)[number];

const schema = z.object({
  DISCORD_TOKEN: z.string().min(1, 'DISCORD_TOKEN is required'),
  DATABASE_PATH: z.string().default('data/jukebox.db'),

  LAVALINK_HOST: z.string().default('localhost'),
  LAVALINK_PORT: z.coerce.number().int().min(1).max(65535).default(2333),
  LAVALINK_PASSWORD: z.string().default('youshallnotpass'),
  LAVALINK_SECURE: flag(false),

  DEFAULT_SEARCH: z.enum(SEARCH_SOURCES).default('ytmsearch'),
  MAX_QUEUE_LENGTH: z.coerce.number().int().min(1).default(1000),
  MAX_PLAYLISTS_PER_USER: z.coerce.number().int().min(1).default(25),
  MAX_PLAYLIST_TRACKS: z.coerce.number().int().min(1).default(500),
  IDLE_TIMEOUT: duration('3m'),
  ALONE_TIMEOUT: duration('2m'),

  LOG_LEVEL: z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal']).default('info'),
  LOG_FORMAT: z.enum(['text', 'json']).default('text'),
});

export type Config = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid configuration:\n${lines.join('\n')}`);
  }
  return parsed.data;
}
