import { z } from 'zod';

const trimmed = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() ? v.trim() : undefined));

const schema = z.object({
  WHITELIST_RCON_HOST: trimmed,
  WHITELIST_RCON_PORT: trimmed.transform((v) => (v ? Number(v) : 25575)).pipe(z.number().int().min(1).max(65535)),
  WHITELIST_RCON_PASSWORD: trimmed,
  WHITELIST_RCON_COMMAND: trimmed
    .transform((v) => v ?? 'whitelist add {name}')
    .refine((v) => v.includes('{name}'), 'WHITELIST_RCON_COMMAND must contain {name}'),
  WHITELIST_RCON_TIMEOUT_MS: trimmed.transform((v) => (v ? Number(v) : 5000)).pipe(z.number().int().min(500).max(60_000)),
  WHITELIST_CHANNEL_ID: trimmed.pipe(z.string().regex(/^\d{17,20}$/, 'WHITELIST_CHANNEL_ID must be a channel ID').optional()),
  WHITELIST_MOJANG_URL: trimmed.transform((v) => v ?? 'https://api.mojang.com/users/profiles/minecraft/').pipe(z.url()),
});

export type WhitelistConfig = z.infer<typeof schema>;

let cached: WhitelistConfig | null = null;
export function whitelistConfig(env: NodeJS.ProcessEnv = process.env): WhitelistConfig {
  cached ??= schema.parse(env);
  return cached;
}

export const parseWhitelistConfig = (env: NodeJS.ProcessEnv) => schema.parse(env);
