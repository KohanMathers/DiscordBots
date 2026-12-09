import { SlashCommandBuilder } from 'discord.js';
import { UserError } from '../../core/errors.ts';
import { respond } from '../../discord/replies.ts';
import type { CommandSpec, Module } from '../../modules/types.ts';
import { whitelistConfig } from './config.ts';
import { rconCommand } from './rcon.ts';

export const USERNAME = /^[A-Za-z0-9_]{1,16}$/;

export type Lookup = { status: 'found'; id: string; name: string } | { status: 'missing' } | { status: 'unavailable'; detail: string };

export async function lookupProfile(username: string, baseUrl: string, fetchFn: typeof fetch = fetch): Promise<Lookup> {
  let res: Response;
  try {
    res = await fetchFn(new URL(encodeURIComponent(username), baseUrl), { signal: AbortSignal.timeout(8000) });
  } catch (err) {
    return { status: 'unavailable', detail: (err as Error).message };
  }
  if (res.status === 204 || res.status === 404) return { status: 'missing' };
  if (res.status !== 200) return { status: 'unavailable', detail: `HTTP ${res.status}` };
  const body = (await res.json().catch(() => null)) as { id?: unknown; name?: unknown } | null;
  if (typeof body?.id !== 'string' || typeof body.name !== 'string') return { status: 'missing' };
  return { status: 'found', id: body.id, name: body.name };
}

export const stripFormatting = (s: string) => s.replace(/§./g, '').trim();

const whitelist: CommandSpec = {
  replyMode: 'ephemeral',
  slow: true,
  cooldownS: 10,
  data: new SlashCommandBuilder()
    .setName('whitelist')
    .setDescription('Add your Minecraft account to the server whitelist')
    .addStringOption((o) => o.setName('username').setDescription('Your Minecraft Java username').setRequired(true).setMinLength(1).setMaxLength(16))
    .toJSON(),
  async execute(i, ctx) {
    if (!i.isChatInputCommand()) return;
    const cfg = whitelistConfig();
    if (!cfg.WHITELIST_RCON_HOST || !cfg.WHITELIST_RCON_PASSWORD) {
      throw new UserError('Whitelisting isn’t set up on this bot (WHITELIST_RCON_HOST / WHITELIST_RCON_PASSWORD)');
    }

    const username = i.options.getString('username', true).trim();
    if (!USERNAME.test(username)) throw new UserError(`\`${username}\` isn’t a valid Minecraft username (letters, numbers and _ only, up to 16)`);

    const profile = await lookupProfile(username, cfg.WHITELIST_MOJANG_URL);
    if (profile.status === 'missing') throw new UserError(`Couldn’t find a Minecraft account called \`${username}\`. Check the spelling`);
    if (profile.status === 'unavailable') {
      ctx.log.warn({ username, detail: profile.detail }, 'mojang lookup failed');
      throw new UserError('Mojang’s API isn’t answering right now. Try again in a minute');
    }

    let reply: string;
    try {
      reply = stripFormatting(
        await rconCommand(
          { host: cfg.WHITELIST_RCON_HOST, port: cfg.WHITELIST_RCON_PORT, password: cfg.WHITELIST_RCON_PASSWORD, timeoutMs: cfg.WHITELIST_RCON_TIMEOUT_MS },
          cfg.WHITELIST_RCON_COMMAND.replaceAll('{name}', profile.name),
        ),
      );
    } catch (err) {
      ctx.log.warn({ err, username: profile.name }, 'rcon whitelist failed');
      throw new UserError('I couldn’t reach the Minecraft server. Try again later or ask an admin');
    }
    ctx.log.info({ actor_id: i.user.id, username: profile.name, uuid: profile.id, rcon_reply: reply }, 'whitelist command sent');

    if (/already whitelisted/i.test(reply)) throw new UserError(`**${profile.name}** is already on the whitelist`);

    if (cfg.WHITELIST_CHANNEL_ID) {
      const channel = await ctx.client.channels.fetch(cfg.WHITELIST_CHANNEL_ID).catch(() => null);
      if (channel?.isSendable()) {
        await channel
          .send({ content: `<@${i.user.id}> — ${profile.name}`, allowedMentions: { parse: [] } })
          .catch((err) => ctx.log.warn({ err, channel_id: cfg.WHITELIST_CHANNEL_ID }, 'could not post whitelist notice'));
      } else {
        ctx.log.warn({ channel_id: cfg.WHITELIST_CHANNEL_ID }, 'WHITELIST_CHANNEL_ID is not a channel I can post in');
      }
    }

    await respond(i, { content: `✅ **${profile.name}** is whitelisted.${reply ? `\n-# Server said: ${reply}` : ''}` }, { ephemeral: true });
  },
};

export const whitelistModule: Module = {
  id: 'whitelist',
  name: 'Whitelist',
  description: 'Adds Minecraft accounts to the server whitelist over RCON via /whitelist',
  commands: [whitelist],
};
