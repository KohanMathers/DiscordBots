import {
  ChannelType,
  type Guild,
  type GuildTextBasedChannel,
  InteractionContextType,
  type Message,
  type MessageReaction,
  type PartialMessageReaction,
  type PartialUser,
  PermissionFlagsBits,
  Routes,
  SlashCommandBuilder,
  type User,
} from 'discord.js';
import type { Kysely } from 'kysely';
import { UserError } from '../../core/errors.ts';
import type { BotContext } from '../../discord/context.ts';
import { embed, respond } from '../../discord/replies.ts';
import type { CommandSpec, Module } from '../../modules/types.ts';
import { guildFk } from '../../storage/migrations.ts';
import type { Database } from '../../storage/schema.ts';
import { emojiKey, emojiRouteParam, findRole, loadPanels, type Panel, type PanelRole, renderPanel } from './panels.ts';

const P = PermissionFlagsBits;

export interface ReactionRolePanelTable {
  guild_id: string;
  key: string;
  channel_id: string;
  message_id: string;
  exclusive: number;
  roles_json: string;
  posted_by: string;
  posted_at: string;
}

interface RRDatabase extends Database {
  reaction_role_panel: ReactionRolePanelTable;
}

const db = (ctx: BotContext) => ctx.db as unknown as Kysely<RRDatabase>;

class PanelStore {
  private readonly db: Kysely<RRDatabase>;
  constructor(d: Kysely<RRDatabase>) {
    this.db = d;
  }
  byMessage(messageId: string) {
    return this.db.selectFrom('reaction_role_panel').selectAll().where('message_id', '=', messageId).executeTakeFirst();
  }
  byKey(guildId: string, key: string) {
    return this.db.selectFrom('reaction_role_panel').selectAll().where('guild_id', '=', guildId).where('key', '=', key).executeTakeFirst();
  }
  all(guildId: string) {
    return this.db.selectFrom('reaction_role_panel').selectAll().where('guild_id', '=', guildId).orderBy('key').execute();
  }
  async put(row: ReactionRolePanelTable) {
    await this.db
      .insertInto('reaction_role_panel')
      .values(row)
      .onConflict((oc) => oc.columns(['guild_id', 'key']).doUpdateSet({ channel_id: row.channel_id, message_id: row.message_id, exclusive: row.exclusive, roles_json: row.roles_json, posted_by: row.posted_by, posted_at: row.posted_at }))
      .execute();
  }
  async remove(guildId: string, key: string) {
    await this.db.deleteFrom('reaction_role_panel').where('guild_id', '=', guildId).where('key', '=', key).execute();
  }
}
const store = (ctx: BotContext) => new PanelStore(db(ctx));

async function checkRoles(guild: Guild, panel: Panel): Promise<string[]> {
  const me = guild.members.me ?? (await guild.members.fetchMe());
  const problems: string[] = [];
  for (const r of panel.roles) {
    const role = guild.roles.cache.get(r.id) ?? (await guild.roles.fetch(r.id).catch(() => null));
    if (!role) problems.push(`${r.emoji} role \`${r.id}\` doesn't exist in this server`);
    else if (role.id === guild.id || role.managed) problems.push(`${r.emoji} <@&${r.id}> can't be self-assigned (it's @everyone or managed by an integration)`);
    else if (role.comparePositionTo(me.roles.highest) >= 0) problems.push(`${r.emoji} <@&${r.id}> is above my highest role. Move my role above it`);
  }
  return problems;
}

async function fetchMessage(guild: Guild, channelId: string, messageId: string): Promise<Message | null> {
  const ch = await guild.channels.fetch(channelId).catch(() => null);
  if (!ch?.isTextBased()) return null;
  return ch.messages.fetch(messageId).catch(() => null);
}

const removeReaction = (ctx: BotContext, channelId: string, messageId: string, emoji: string, userId: string) =>
  ctx.client.rest.delete(Routes.channelMessageUserReaction(channelId, messageId, emojiRouteParam(emoji), userId));

async function publish(ctx: BotContext, guild: Guild, channel: GuildTextBasedChannel, panel: Panel, actorId: string): Promise<{ message: Message; fresh: boolean }> {
  const s = store(ctx);
  const existing = await s.byKey(guild.id, panel.key);
  const content = renderPanel(panel);
  let message: Message | null = null;
  let fresh = false;
  if (existing) {
    const old = await fetchMessage(guild, existing.channel_id, existing.message_id);
    if (old && old.channelId === channel.id) {
      message = await old.edit({ content, allowedMentions: { parse: [] } });
      const keep = new Set(panel.roles.map((r) => emojiKey(r.emoji)));
      for (const r of JSON.parse(existing.roles_json) as PanelRole[]) {
        if (!keep.has(emojiKey(r.emoji))) {
          await ctx.client.rest.delete(Routes.channelMessageReaction(channel.id, message.id, emojiRouteParam(r.emoji))).catch(() => undefined);
        }
      }
    } else if (old) {
      await old.delete().catch(() => undefined);
    }
  }
  if (!message) {
    message = await channel.send({ content, allowedMentions: { parse: [] } });
    fresh = true;
  }
  for (const r of panel.roles) {
    try {
      await message.react(r.emoji);
    } catch (err) {
      ctx.log.warn({ err, emoji: r.emoji, panel: panel.key }, 'could not add reaction');
      throw new UserError(`I couldn't react with ${r.emoji} on **${panel.title}**. Is it a real emoji, from a server I'm in?`);
    }
  }
  await s.put({
    guild_id: guild.id,
    key: panel.key,
    channel_id: channel.id,
    message_id: message.id,
    exclusive: panel.exclusive ? 1 : 0,
    roles_json: JSON.stringify(panel.roles),
    posted_by: actorId,
    posted_at: ctx.clock.now().toISOString(),
  });
  return { message, fresh };
}

function readPanels(): Panel[] {
  try {
    return loadPanels();
  } catch (err) {
    throw new UserError(`The reaction roles file has a problem: ${err instanceof Error ? err.message : String(err)}`);
  }
}

const reactionRolesCmd: CommandSpec = {
  replyMode: 'ephemeral',
  slow: true,
  memberPermissions: [P.ManageRoles],
  permAction: 'set up reaction roles',
  botPermissions: [P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.AddReactions, P.ManageRoles],
  channelOption: 'channel',
  data: new SlashCommandBuilder()
    .setName('reactionroles')
    .setDescription('React-to-get-a-role panels')
    .setContexts(InteractionContextType.Guild)
    .addSubcommand((s) =>
      s
        .setName('setup')
        .setDescription('Post the panels from the config file, or update ones already posted')
        .addChannelOption((o) => o.setName('channel').setDescription('Where to post (default: here)').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
        .addStringOption((o) => o.setName('panel').setDescription('Only this panel (default: all of them)').setAutocomplete(true)),
    )
    .addSubcommand((s) => s.setName('list').setDescription('Panels in the config file and where each is posted'))
    .addSubcommand((s) =>
      s
        .setName('remove')
        .setDescription('Delete a posted panel and stop handling its reactions')
        .addStringOption((o) => o.setName('panel').setDescription('Which panel').setRequired(true).setAutocomplete(true)),
    )
    .toJSON(),
  async autocomplete(i, ctx) {
    const typed = i.options.getFocused().toLowerCase();
    const posted = await store(ctx).all(i.guildId!);
    let fromFile: Panel[] = [];
    try {
      fromFile = loadPanels();
    } catch { }
    const choices = new Map<string, string>();
    for (const p of fromFile) choices.set(p.key, `${p.title} (${p.key})`);
    for (const r of posted) if (!choices.has(r.key)) choices.set(r.key, `${r.key} (no longer in the file)`);
    await i.respond(
      [...choices]
        .filter(([k, name]) => !typed || k.includes(typed) || name.toLowerCase().includes(typed))
        .slice(0, 25)
        .map(([value, name]) => ({ name: name.slice(0, 100), value })),
    );
  },
  async execute(i, ctx) {
    if (!i.isChatInputCommand()) return;
    const guild = i.guild!;
    const sub = i.options.getSubcommand();
    const s = store(ctx);

    if (sub === 'list') {
      const panels = readPanels();
      const posted = new Map((await s.all(guild.id)).map((r) => [r.key, r]));
      const link = (r: ReactionRolePanelTable) => `https://discord.com/channels/${guild.id}/${r.channel_id}/${r.message_id}`;
      const lines = panels.map((p) => {
        const r = posted.get(p.key);
        posted.delete(p.key);
        return `**${p.title}** \`${p.key}\`${p.exclusive ? ' · pick one' : ''} · ${p.roles.length} role${p.roles.length === 1 ? '' : 's'} · ${r ? `[posted](${link(r)}) in <#${r.channel_id}>` : '*not posted*'}`;
      });
      for (const r of posted.values()) lines.push(`~~\`${r.key}\`~~ · removed from the file but still [posted](${link(r)}) in <#${r.channel_id}> (\`/reactionroles remove\`)`);
      await respond(i, { embeds: [embed('info').setTitle('Reaction roles').setDescription(lines.join('\n').slice(0, 4000))] });
      return;
    }

    if (sub === 'remove') {
      const key = i.options.getString('panel', true);
      const row = await s.byKey(guild.id, key);
      if (!row) throw new UserError(`\`${key}\` isn't posted in this server`);
      const msg = await fetchMessage(guild, row.channel_id, row.message_id);
      await msg?.delete().catch(() => undefined);
      await s.remove(guild.id, key);
      await ctx.audit.record({ guildId: guild.id, actorId: i.user.id, action: 'reactionroles.remove', target: row.channel_id, payload: { panel: key } });
      ctx.kickWorker();
      await respond(i, { content: `🗑️ Removed \`${key}\`. Roles people already have are left alone.` });
      return;
    }

    const only = i.options.getString('panel');
    const panels = readPanels().filter((p) => !only || p.key === only);
    if (!panels.length) throw new UserError(`There's no panel \`${only}\` in the config file`);
    const channel = i.options.getChannel('channel') ?? i.channel;
    const target = channel ? await guild.channels.fetch(channel.id).catch(() => null) : null;
    if (!target?.isTextBased()) throw new UserError('Pick a text channel to post in');

    const problems = (await Promise.all(panels.map(async (p) => (await checkRoles(guild, p)).map((x) => `**${p.title}**: ${x}`)))).flat();
    if (problems.length) throw new UserError(`Nothing was posted. Fix these first:\n${problems.join('\n')}`);

    const done: string[] = [];
    for (const p of panels) {
      const { message, fresh } = await publish(ctx, guild, target, p, i.user.id);
      done.push(`${fresh ? '📨 Posted' : '✏️ Updated'} **${p.title}**: ${message.url}`);
    }
    await ctx.audit.record({ guildId: guild.id, actorId: i.user.id, action: 'reactionroles.setup', target: target.id, payload: { panels: panels.map((p) => p.key) } });
    ctx.kickWorker();
    const exclusive = panels.some((p) => p.exclusive) && !target.permissionsFor(guild.members.me!)?.has(P.ManageMessages);
    await respond(i, {
      content: [...done, ...(exclusive ? ['⚠️ Give me **Manage Messages** here so I can clear the old reaction when someone switches on a pick-one panel.'] : [])].join('\n'),
    });
  },
};

const queues = new Map<string, Promise<void>>();
function serialized(key: string, fn: () => Promise<void>): Promise<void> {
  const next = (queues.get(key) ?? Promise.resolve()).then(fn, fn);
  queues.set(key, next);
  void next.finally(() => {
    if (queues.get(key) === next) queues.delete(key);
  });
  return next;
}

async function onReaction(added: boolean, reaction: MessageReaction | PartialMessageReaction, user: User | PartialUser, ctx: BotContext): Promise<void> {
  if (user.id === ctx.client.user?.id) return;
  const row = await store(ctx).byMessage(reaction.message.id);
  if (!row) return;
  const roles = JSON.parse(row.roles_json) as PanelRole[];
  const role = findRole(roles, reaction.emoji);
  if (!role) return;
  const guild = ctx.client.guilds.cache.get(row.guild_id);
  const member = await guild?.members.fetch(user.id).catch(() => null);
  if (!member || member.user.bot) return;

  const reason = `reaction role: ${row.key}`;
  try {
    if (!added) {
      if (member.roles.cache.has(role.id)) await member.roles.remove(role.id, reason);
      return;
    }
    if (row.exclusive) {
      const others = roles.filter((r) => r.id !== role.id && member.roles.cache.has(r.id));
      if (others.length) await member.roles.remove(others.map((r) => r.id), reason);
      for (const r of others) await removeReaction(ctx, row.channel_id, row.message_id, r.emoji, user.id).catch(() => undefined);
    }
    if (!member.roles.cache.has(role.id)) await member.roles.add(role.id, reason);
  } catch (err) {
    ctx.log.warn({ err, guild_id: row.guild_id, role_id: role.id, user_id: user.id, panel: row.key }, 'reaction role change failed');
  }
}

export const reactionRolesModule: Module = {
  id: 'reactionroles',
  name: 'Reaction roles',
  description: 'React to a panel message to get a role, unreact to drop it. Panels come from content/reactionroles.yaml',
  needsReactions: true,
  commands: [reactionRolesCmd],
  events: {
    reactionAdd: (r, u, ctx) => serialized(`${r.message.guildId}:${u.id}`, () => onReaction(true, r, u, ctx)),
    reactionRemove: (r, u, ctx) => serialized(`${r.message.guildId}:${u.id}`, () => onReaction(false, r, u, ctx)),
  },
  migrations: {
    '9001_reaction_roles': {
      async up(d) {
        await d.schema
          .createTable('reaction_role_panel')
          .addColumn('guild_id', 'text', guildFk)
          .addColumn('key', 'text', (c) => c.notNull())
          .addColumn('channel_id', 'text', (c) => c.notNull())
          .addColumn('message_id', 'text', (c) => c.notNull())
          .addColumn('exclusive', 'integer', (c) => c.notNull())
          .addColumn('roles_json', 'text', (c) => c.notNull())
          .addColumn('posted_by', 'text', (c) => c.notNull())
          .addColumn('posted_at', 'text', (c) => c.notNull())
          .addPrimaryKeyConstraint('reaction_role_panel_pk', ['guild_id', 'key'])
          .execute();
        await d.schema.createIndex('reaction_role_panel_message').on('reaction_role_panel').column('message_id').unique().execute();
      },
    },
  },
  exportData: async (guildId, ctx) => ({ panels: await store(ctx).all(guildId) }),
};
