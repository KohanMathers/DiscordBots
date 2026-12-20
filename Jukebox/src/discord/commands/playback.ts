import {
  ActionRowBuilder,
  type AutocompleteInteraction,
  ChannelType,
  type ChatInputCommandInteraction,
  ComponentType,
  EmbedBuilder,
  MessageFlags,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
} from 'discord.js';
import type { SearchPlatform, Track } from 'lavalink-client';
import { formatDuration, isUrl, trackDuration, trackLabel, truncate } from '../../music/format.ts';
import { UserError, toRequester } from '../../music/service.ts';
import type { BotContext } from '../context.ts';
import { requireJoinableVoice } from '../guards.ts';
import { respond } from '../replies.ts';
import { COLORS, addedEmbed, simpleEmbed } from '../views.ts';
import type { Command } from './types.ts';

export const SOURCE_CHOICES = [
  { name: 'YouTube Music', value: 'ytmsearch' },
  { name: 'YouTube', value: 'ytsearch' },
  { name: 'Spotify', value: 'spsearch' },
  { name: 'SoundCloud', value: 'scsearch' },
  { name: 'Deezer', value: 'dzsearch' },
  { name: 'Apple Music', value: 'amsearch' },
];

async function suggestions(query: string): Promise<string[]> {
  const url = `https://suggestqueries-clients6.youtube.com/complete/search?client=firefox&ds=yt&q=${encodeURIComponent(query)}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(1500) });
  if (!res.ok) return [];
  const body = (await res.json()) as [string, string[]];
  return Array.isArray(body[1]) ? body[1] : [];
}

async function queryAutocomplete(i: AutocompleteInteraction<'cached'>) {
  const value = i.options.getFocused().trim();
  if (!value || isUrl(value)) {
    await i.respond([]);
    return;
  }
  const list = await suggestions(value).catch(() => []);
  const options = [value, ...list.filter((s) => s.toLowerCase() !== value.toLowerCase())].slice(0, 25);
  await i.respond(options.map((s) => ({ name: truncate(s, 100), value: truncate(s, 100) })));
}

async function joinFor(i: ChatInputCommandInteraction<'cached'>, ctx: BotContext) {
  const channel = requireJoinableVoice(i.member, ctx);
  const player = await ctx.music.join(i.guild, channel.id, i.channelId);
  if (channel.type === ChannelType.GuildStageVoice) {
    await i.guild.members.me?.voice.setSuppressed(false).catch(() => undefined);
  }
  return player;
}

async function leaveIfUnused(ctx: BotContext, guildId: string) {
  const player = ctx.music.player(guildId);
  if (player && !player.queue.current && !player.queue.tracks.length && !ctx.store.settings(guildId).stay) {
    await ctx.music.destroy(guildId, 'unused');
  }
}

async function playQuery(i: ChatInputCommandInteraction<'cached'>, ctx: BotContext, next: boolean) {
  const query = i.options.getString('query', true).trim();
  const source = (i.options.getString('source') ?? undefined) as SearchPlatform | undefined;
  const shuffle = i.options.getBoolean('shuffle') ?? false;
  requireJoinableVoice(i.member, ctx);
  await i.deferReply();

  const player = await joinFor(i, ctx);
  try {
    const result = await ctx.music.search(query, toRequester(i.user), isUrl(query) ? undefined : source, player);
    if (!result.tracks.length) throw new UserError(`No results for **${truncate(query, 100)}**.`);
    const tracks = (result.loadType === 'playlist' ? result.tracks : result.tracks.slice(0, 1)) as Track[];
    const { added, position } = await ctx.music.enqueue(player, tracks, { next, shuffle });
    await respond(i, { embeds: [addedEmbed(result, added, position, player)] });
  } catch (err) {
    await leaveIfUnused(ctx, i.guildId);
    throw err;
  }
}

const playOptions = (b: SlashCommandBuilder) =>
  b
    .addStringOption((o) =>
      o.setName('query').setDescription('Song name, or a YouTube / Spotify / SoundCloud / Deezer / Apple Music link').setRequired(true).setAutocomplete(true),
    )
    .addStringOption((o) => o.setName('source').setDescription('Where to search (links ignore this)').addChoices(...SOURCE_CHOICES))
    .addBooleanOption((o) => o.setName('shuffle').setDescription('Shuffle a playlist before adding it'));

export const playCommand: Command = {
  category: 'Music',
  data: playOptions(new SlashCommandBuilder().setName('play').setDescription('Play a song or playlist, or add it to the queue')).toJSON(),
  execute: (i, ctx) => playQuery(i, ctx, false),
  autocomplete: (i) => queryAutocomplete(i),
};

export const playNextCommand: Command = {
  category: 'Music',
  data: playOptions(new SlashCommandBuilder().setName('playnext').setDescription('Add a song or playlist to the front of the queue')).toJSON(),
  execute: (i, ctx) => playQuery(i, ctx, true),
  autocomplete: (i) => queryAutocomplete(i),
};

export const searchCommand: Command = {
  category: 'Music',
  data: new SlashCommandBuilder()
    .setName('search')
    .setDescription('Search and pick which results to queue')
    .addStringOption((o) => o.setName('query').setDescription('What to search for').setRequired(true).setAutocomplete(true))
    .addStringOption((o) => o.setName('source').setDescription('Where to search').addChoices(...SOURCE_CHOICES))
    .toJSON(),
  autocomplete: (i) => queryAutocomplete(i),
  async execute(i, ctx) {
    const query = i.options.getString('query', true).trim();
    const source = (i.options.getString('source') ?? ctx.config.DEFAULT_SEARCH) as SearchPlatform;
    requireJoinableVoice(i.member, ctx);
    await i.deferReply();

    const result = await ctx.music.search(query, toRequester(i.user), source);
    const tracks = (result.tracks as Track[]).slice(0, 10);
    if (!tracks.length) throw new UserError(`No results for **${truncate(query, 100)}**.`);

    const embed = new EmbedBuilder()
      .setColor(COLORS.brand)
      .setTitle(`Results for "${truncate(query, 80)}"`)
      .setDescription(tracks.map((t, n) => `\`${n + 1}.\` ${trackLabel(t, 55)} • ${truncate(t.info.author, 30)} \`${trackDuration(t)}\``).join('\n'))
      .setFooter({ text: 'Pick one or more within 60 seconds' });
    const menu = new StringSelectMenuBuilder()
      .setCustomId('search:pick')
      .setPlaceholder('Choose tracks to queue')
      .setMinValues(1)
      .setMaxValues(tracks.length)
      .addOptions(
        tracks.map((t, n) => ({
          label: truncate(`${n + 1}. ${t.info.title}`, 100),
          description: truncate(`${t.info.author} • ${trackDuration(t)}`, 100),
          value: String(n),
        })),
      );
    const message = await i.editReply({ embeds: [embed], components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu)] });

    let picked;
    try {
      picked = await message.awaitMessageComponent({
        componentType: ComponentType.StringSelect,
        time: 60_000,
        filter: async (c) => {
          if (c.user.id === i.user.id) return true;
          await c.reply({ content: 'Run `/search` yourself to pick songs.', flags: MessageFlags.Ephemeral }).catch(() => undefined);
          return false;
        },
      });
    } catch {
      await i.editReply({ embeds: [simpleEmbed('⌛ Search timed out.', COLORS.info)], components: [] }).catch(() => undefined);
      return;
    }
    await picked.deferUpdate();
    const chosen = picked.values.map((v) => tracks[Number(v)]!).filter(Boolean);
    const member = await i.guild.members.fetch(i.user.id);
    const channel = requireJoinableVoice(member, ctx);
    const player = await ctx.music.join(i.guild, channel.id, i.channelId);
    const { added, position } = await ctx.music.enqueue(player, chosen);
    const text =
      added.length === 1
        ? addedEmbed({ ...result, loadType: 'track', playlist: null }, added, position, player)
        : simpleEmbed(`✅ Added **${added.length}** tracks • \`${formatDuration(added.reduce((a, t) => a + t.info.duration, 0))}\``, COLORS.ok);
    await i.editReply({ embeds: [text], components: [] });
  },
};

export const joinCommand: Command = {
  category: 'Music',
  data: new SlashCommandBuilder().setName('join').setDescription('Bring the bot to your voice channel').toJSON(),
  async execute(i, ctx) {
    await i.deferReply();
    const player = await joinFor(i, ctx);
    await respond(i, { embeds: [simpleEmbed(`👋 Joined <#${player.voiceChannelId}>. Use \`/play\` to start the music.`)] });
    if (!player.queue.current) {
      setTimeout(() => void leaveIfIdle(ctx, i.guildId), ctx.config.IDLE_TIMEOUT).unref();
    }
  },
};

async function leaveIfIdle(ctx: BotContext, guildId: string) {
  const player = ctx.music.player(guildId);
  if (player && !player.playing && !player.queue.current && !player.queue.tracks.length && !ctx.store.settings(guildId).stay) {
    await ctx.music.destroy(guildId, 'idle');
  }
}
