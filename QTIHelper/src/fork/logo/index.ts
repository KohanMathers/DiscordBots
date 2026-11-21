import { InteractionContextType, SlashCommandBuilder } from 'discord.js';
import type { Kysely } from 'kysely';
import { UserError } from '../../core/errors.ts';
import { utcToLocal } from '../../core/time.ts';
import type { BotContext } from '../../discord/context.ts';
import { embed, respond } from '../../discord/replies.ts';
import type { CommandSpec, Module } from '../../modules/types.ts';
import type { Database } from '../../storage/schema.ts';
import { requireQti } from '../qti/access.ts';
import { qtiConfig } from '../qti/config.ts';
import { type ChosenLogo, logoFor, validateCalendar } from './calendar.ts';

const CHECK_EVERY_MS = 10 * 60_000;

interface LogoDatabase extends Database {
  logo_state: { guild_id: string; url: string; applied_at: string };
}
const db = (ctx: BotContext) => ctx.db as unknown as Kysely<LogoDatabase>;

export function todaysLogo(nowMs: number, zone: string): ChosenLogo {
  const l = utcToLocal(nowMs, zone);
  return logoFor(l.month, l.day);
}

type SyncResult = { status: 'off' } | { status: 'unchanged' | 'applied'; logo: ChosenLogo; guildId: string };

export async function syncLogo(ctx: BotContext, force = false): Promise<SyncResult> {
  const cfg = qtiConfig();
  const guildId = cfg.QTI_LOGO_GUILD_ID;
  if (!guildId) return { status: 'off' };
  const logo = todaysLogo(ctx.clock.now().getTime(), cfg.QTI_LOGO_TZ);
  const last = await db(ctx).selectFrom('logo_state').select('url').where('guild_id', '=', guildId).executeTakeFirst();
  if (!force && last?.url === logo.url) return { status: 'unchanged', logo, guildId };

  const guild = await ctx.client.guilds.fetch(guildId).catch(() => null);
  if (!guild) throw new Error(`logo: I'm not in server ${guildId} (QTI_LOGO_GUILD_ID)`);
  await guild.setIcon(logo.url, `Scheduled logo: ${logo.name}`);
  const appliedAt = ctx.clock.now().toISOString();
  await db(ctx)
    .insertInto('logo_state')
    .values({ guild_id: guildId, url: logo.url, applied_at: appliedAt })
    .onConflict((oc) => oc.column('guild_id').doUpdateSet({ url: logo.url, applied_at: appliedAt }))
    .execute();
  ctx.log.info({ guild_id: guildId, logo: logo.name }, 'server logo changed');
  return { status: 'applied', logo, guildId };
}

const logoCmd: CommandSpec = {
  replyMode: 'ephemeral',
  slow: true,
  cooldownS: 10,
  data: new SlashCommandBuilder()
    .setName('logo')
    .setDescription('The scheduled QTI server logo')
    .setContexts(InteractionContextType.Guild)
    .addSubcommand((s) => s.setName('status').setDescription('Show which logo today should have'))
    .addSubcommand((s) => s.setName('sync').setDescription('Re-upload today’s logo now, even if it looks up to date'))
    .toJSON(),
  async execute(i, ctx) {
    if (!i.isChatInputCommand()) return;
    await requireQti(i, ctx, 'manage the server logo');
    const cfg = qtiConfig();
    if (!cfg.QTI_LOGO_GUILD_ID) throw new UserError('Scheduled logos are off on this bot (QTI_LOGO_GUILD_ID is not set)');

    if (i.options.getSubcommand() === 'status') {
      const logo = todaysLogo(ctx.clock.now().getTime(), cfg.QTI_LOGO_TZ);
      const last = await db(ctx).selectFrom('logo_state').selectAll().where('guild_id', '=', cfg.QTI_LOGO_GUILD_ID).executeTakeFirst();
      const e = embed('info')
        .setTitle(`🖼️ Today: ${logo.name}`)
        .setThumbnail(logo.url)
        .addFields(
          { name: 'Server', value: cfg.QTI_LOGO_GUILD_ID, inline: true },
          { name: 'Time zone', value: cfg.QTI_LOGO_TZ, inline: true },
          { name: 'Last applied', value: last ? `<t:${Math.floor(Date.parse(last.applied_at) / 1000)}:R>\n${last.url}` : 'never' },
        );
      await respond(i, { embeds: [e] });
      return;
    }

    let result: SyncResult;
    try {
      result = await syncLogo(ctx, true);
    } catch (err) {
      ctx.log.warn({ err }, 'logo sync failed');
      throw new UserError(`I couldn’t change the logo (${(err as Error).message}). I need **Manage Server** in that server`);
    }
    if (result.status === 'off') return;
    await ctx.audit.record({ guildId: result.guildId, actorId: i.user.id, action: 'logo-sync', payload: { logo: result.logo.name, url: result.logo.url } });
    ctx.kickWorker();
    await respond(i, { embeds: [embed('ok').setTitle(`✅ Logo set to ${result.logo.name}`).setThumbnail(result.logo.url)] });
  },
};

validateCalendar();

export const logoModule: Module = {
  id: 'logo',
  name: 'Scheduled logo',
  description: 'Swaps the QTI server icon on special days',
  commands: [logoCmd],
  periodic: [
    {
      name: 'sync',
      intervalMs: CHECK_EVERY_MS,
      initialDelayMs: 15_000,
      run: async (ctx) => {
        const guildId = qtiConfig().QTI_LOGO_GUILD_ID;
        if (guildId && (await ctx.isModuleEnabled(guildId, 'logo'))) await syncLogo(ctx);
      },
    },
  ],
  migrations: {
    '9002_logo_state': {
      async up(db) {
        await db.schema
          .createTable('logo_state')
          .addColumn('guild_id', 'text', (c) => c.primaryKey())
          .addColumn('url', 'text', (c) => c.notNull())
          .addColumn('applied_at', 'text', (c) => c.notNull())
          .execute();
      },
    },
  },
};
