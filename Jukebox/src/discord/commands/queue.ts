import { ComponentType, MessageFlags, SlashCommandBuilder } from 'discord.js';
import { normaliseTitle } from '../../music/autoplay.ts';
import { trackLabel } from '../../music/format.ts';
import { UserError } from '../../music/service.ts';
import type { BotContext } from '../context.ts';
import { requireDJ, requirePlayer, requireTrack } from '../guards.ts';
import { ok } from '../replies.ts';
import { nowPlayingButtons, nowPlayingEmbed, pagerButtons, queueEmbed } from '../views.ts';
import type { Command } from './types.ts';

export async function showQueue(
  reply: (payload: { embeds: ReturnType<typeof queueEmbed>['embed'][]; components: ReturnType<typeof pagerButtons>[]; ephemeral: boolean }) => Promise<import('discord.js').Message>,
  ctx: BotContext,
  guildId: string,
  userId: string,
  startPage: number,
  ephemeral: boolean,
) {
  const player = requirePlayer(ctx, guildId);
  let view = queueEmbed(player, startPage);
  const message = await reply({ embeds: [view.embed], components: view.pages > 1 ? [pagerButtons('queue', view.page, view.pages)] : [], ephemeral });
  if (view.pages <= 1) return;

  const collector = message.createMessageComponentCollector({ componentType: ComponentType.Button, time: 120_000 });
  collector.on('collect', async (b) => {
    if (b.user.id !== userId) {
      await b.reply({ content: 'Use `/queue` to get your own view.', flags: MessageFlags.Ephemeral }).catch(() => undefined);
      return;
    }
    const p = ctx.music.player(guildId);
    if (!p) return void b.update({ components: [] }).catch(() => undefined);
    const action = b.customId.split(':')[1];
    const target = action === 'first' ? 1 : action === 'prev' ? view.page - 1 : action === 'next' ? view.page + 1 : action === 'last' ? Infinity : view.page;
    view = queueEmbed(p, target === Infinity ? Number.MAX_SAFE_INTEGER : target);
    await b.update({ embeds: [view.embed], components: [pagerButtons('queue', view.page, view.pages)] }).catch(() => undefined);
  });
  collector.on('end', () => void message.edit({ components: [] }).catch(() => undefined));
}

export const queueCommand: Command = {
  category: 'Queue',
  data: new SlashCommandBuilder()
    .setName('queue')
    .setDescription('Show the queue')
    .addIntegerOption((o) => o.setName('page').setDescription('Page number').setMinValue(1))
    .toJSON(),
  async execute(i, ctx) {
    await showQueue(
      async (payload) => {
        const res = await i.reply({ embeds: payload.embeds, components: payload.components, withResponse: true });
        return res.resource!.message!;
      },
      ctx,
      i.guildId,
      i.user.id,
      i.options.getInteger('page') ?? 1,
      false,
    );
  },
};

export const nowPlayingCommand: Command = {
  category: 'Queue',
  data: new SlashCommandBuilder().setName('nowplaying').setDescription('Show the current song with controls').toJSON(),
  async execute(i, ctx) {
    const player = requirePlayer(ctx, i.guildId);
    const track = requireTrack(player);
    await i.reply({ embeds: [nowPlayingEmbed(player, track, true)], components: nowPlayingButtons(player), allowedMentions: { parse: [] } });
  },
};

export const removeCommand: Command = {
  category: 'Queue',
  data: new SlashCommandBuilder()
    .setName('remove')
    .setDescription('Remove a song (or a range of songs) from the queue')
    .addIntegerOption((o) => o.setName('position').setDescription('Queue position').setMinValue(1).setRequired(true))
    .addIntegerOption((o) => o.setName('to').setDescription('Remove everything up to this position too').setMinValue(1))
    .toJSON(),
  async execute(i, ctx) {
    const player = requirePlayer(ctx, i.guildId);
    const from = i.options.getInteger('position', true);
    const to = i.options.getInteger('to') ?? from;
    const size = player.queue.tracks.length;
    if (from > size || to > size) throw new UserError(`There ${size === 1 ? 'is' : 'are'} only ${size} track${size === 1 ? '' : 's'} in the queue.`);
    if (to < from) throw new UserError('`to` must be after `position`.');
    const target = player.queue.tracks[from - 1]!;
    requireDJ(ctx, i.member, player, { orRequesterOf: from === to ? (target as never) : null });
    const removed = await player.queue.splice(from - 1, to - from + 1);
    const list = Array.isArray(removed) ? removed : removed ? [removed] : [];
    await ok(i, list.length === 1 ? `🗑️ Removed ${trackLabel(list[0]!, 60)}.` : `🗑️ Removed **${list.length}** tracks.`);
  },
};

export const moveCommand: Command = {
  category: 'Queue',
  data: new SlashCommandBuilder()
    .setName('move')
    .setDescription('Move a song to a different spot in the queue')
    .addIntegerOption((o) => o.setName('from').setDescription('Current position').setMinValue(1).setRequired(true))
    .addIntegerOption((o) => o.setName('to').setDescription('New position (1 = play next)').setMinValue(1).setRequired(true))
    .toJSON(),
  async execute(i, ctx) {
    const player = requirePlayer(ctx, i.guildId);
    requireDJ(ctx, i.member, player);
    const from = i.options.getInteger('from', true);
    const to = i.options.getInteger('to', true);
    const size = player.queue.tracks.length;
    if (from > size || to > size) throw new UserError(`There are only ${size} tracks in the queue.`);
    const removed = await player.queue.splice(from - 1, 1);
    const track = Array.isArray(removed) ? removed[0] : removed;
    if (!track) throw new UserError('Nothing at that position.');
    await player.queue.add(track, to - 1);
    await ok(i, `↕️ Moved ${trackLabel(track, 60)} to position **${to}**.`);
  },
};

export const clearCommand: Command = {
  category: 'Queue',
  data: new SlashCommandBuilder()
    .setName('clear')
    .setDescription('Clear the queue (keeps the current song playing)')
    .addUserOption((o) => o.setName('user').setDescription('Only remove songs queued by this person'))
    .toJSON(),
  async execute(i, ctx) {
    const player = requirePlayer(ctx, i.guildId);
    const user = i.options.getUser('user');
    if (user?.id !== i.user.id) requireDJ(ctx, i.member, player);
    const before = player.queue.tracks.length;
    if (user) {
      const keep = player.queue.tracks.filter((t) => (t.requester as { id?: string } | undefined)?.id !== user.id);
      await player.queue.splice(0, before, keep);
    } else {
      await player.queue.splice(0, before);
    }
    const removed = before - player.queue.tracks.length;
    await ok(i, `🧹 Removed **${removed}** track${removed === 1 ? '' : 's'}${user ? ` queued by <@${user.id}>` : ''}.`);
  },
};

export const dedupeCommand: Command = {
  category: 'Queue',
  data: new SlashCommandBuilder().setName('dedupe').setDescription('Remove duplicate songs from the queue').toJSON(),
  async execute(i, ctx) {
    const player = requirePlayer(ctx, i.guildId);
    requireDJ(ctx, i.member, player);
    const seen = new Set<string>();
    if (player.queue.current) seen.add(normaliseTitle(player.queue.current.info.title));
    const before = player.queue.tracks.length;
    const keep = player.queue.tracks.filter((t) => {
      const key = t.info.uri ?? normaliseTitle(t.info.title);
      const title = normaliseTitle(t.info.title);
      if (seen.has(key) || seen.has(title)) return false;
      seen.add(key);
      seen.add(title);
      return true;
    });
    await player.queue.splice(0, before, keep);
    await ok(i, `🧹 Removed **${before - keep.length}** duplicate${before - keep.length === 1 ? '' : 's'}.`);
  },
};
