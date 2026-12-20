import { ComponentType, EmbedBuilder, MessageFlags, SlashCommandBuilder } from 'discord.js';
import type { Player, Track } from 'lavalink-client';
import { escapeMarkdown, formatDuration, isUrl, truncate } from '../../music/format.ts';
import { UserError, toRequester } from '../../music/service.ts';
import type { Requester, SavedTrack } from '../../storage/store.ts';
import { savedTrack } from '../actions.ts';
import type { BotContext } from '../context.ts';
import { requireJoinableVoice, requirePlayer, requireTrack } from '../guards.ts';
import { info, ok } from '../replies.ts';
import { COLORS, pagerButtons } from '../views.ts';
import type { Command } from './types.ts';

const PAGE = 15;
const nameOption = (o: import('discord.js').SlashCommandStringOption, description = 'Playlist name') =>
  o.setName('name').setDescription(description).setRequired(true).setAutocomplete(true).setMaxLength(50);

function getPlaylist(ctx: BotContext, userId: string, name: string) {
  const p = ctx.store.playlist(userId, name);
  if (!p) throw new UserError(`You don't have a playlist called **${escapeMarkdown(name)}**. See \`/playlist list\`.`);
  return p;
}

async function revive(ctx: BotContext, player: Player, saved: SavedTrack[], requester: Requester): Promise<Track[]> {
  try {
    const tracks = await player.node.decode.multipleTracks(saved.map((s) => s.encoded), requester);
    tracks.forEach((t) => (t.requester = requester));
    return tracks;
  } catch {
    const out: Track[] = [];
    for (const s of saved) {
      try {
        const t = await player.node.decode.singleTrack(s.encoded, requester);
        t.requester = requester;
        out.push(t);
      } catch {
        const res = await ctx.music.search(s.uri ?? `${s.author} - ${s.title}`, requester, s.uri ? undefined : 'ytmsearch', player).catch(() => null);
        if (res?.tracks[0]) out.push(res.tracks[0] as Track);
      }
    }
    return out;
  }
}

export const playlistCommand: Command = {
  category: 'Playlists',
  data: new SlashCommandBuilder()
    .setName('playlist')
    .setDescription('Your saved playlists (they work in every server)')
    .addSubcommand((s) => s.setName('play').setDescription('Queue one of your playlists').addStringOption((o) => nameOption(o)).addBooleanOption((o) => o.setName('shuffle').setDescription('Shuffle it first')))
    .addSubcommand((s) => s.setName('list').setDescription('List your playlists'))
    .addSubcommand((s) => s.setName('show').setDescription('Show the songs in a playlist').addStringOption((o) => nameOption(o)))
    .addSubcommand((s) => s.setName('create').setDescription('Create an empty playlist').addStringOption((o) => o.setName('name').setDescription('Playlist name').setRequired(true).setMaxLength(50)))
    .addSubcommand((s) =>
      s
        .setName('add')
        .setDescription('Add a song to a playlist (the current song if you leave the query empty)')
        .addStringOption((o) => nameOption(o))
        .addStringOption((o) => o.setName('query').setDescription('Song name or link (a playlist link adds every song)')),
    )
    .addSubcommand((s) => s.setName('savequeue').setDescription('Save the current song and the whole queue as a playlist').addStringOption((o) => o.setName('name').setDescription('Playlist name').setRequired(true).setAutocomplete(true).setMaxLength(50)))
    .addSubcommand((s) => s.setName('remove').setDescription('Remove a song from a playlist').addStringOption((o) => nameOption(o)).addIntegerOption((o) => o.setName('position').setDescription('Song number from /playlist show').setRequired(true).setMinValue(1)))
    .addSubcommand((s) => s.setName('rename').setDescription('Rename a playlist').addStringOption((o) => nameOption(o)).addStringOption((o) => o.setName('new_name').setDescription('New name').setRequired(true).setMaxLength(50)))
    .addSubcommand((s) => s.setName('delete').setDescription('Delete a playlist').addStringOption((o) => nameOption(o)))
    .toJSON(),

  async autocomplete(i, ctx) {
    const value = i.options.getFocused().toLowerCase();
    const lists = ctx.store.playlists(i.user.id).filter((p) => p.name.toLowerCase().includes(value));
    await i.respond(lists.slice(0, 25).map((p) => ({ name: truncate(`${p.name} (${p.trackCount} songs)`, 100), value: p.name })));
  },

  async execute(i, ctx) {
    const sub = i.options.getSubcommand();
    const userId = i.user.id;
    const limit = ctx.config.MAX_PLAYLIST_TRACKS;

    switch (sub) {
      case 'list': {
        const lists = ctx.store.playlists(userId);
        if (!lists.length) return info(i, 'You have no playlists yet. Make one with `/playlist create`, or press ❤️ on a song.');
        const embed = new EmbedBuilder()
          .setColor(COLORS.brand)
          .setTitle('Your playlists')
          .setDescription(lists.map((p) => `• **${escapeMarkdown(p.name)}** - ${p.trackCount} songs • \`${formatDuration(p.durationMs)}\``).join('\n'));
        return void (await i.reply({ embeds: [embed], flags: MessageFlags.Ephemeral }));
      }

      case 'create': {
        const name = i.options.getString('name', true).trim();
        if (ctx.store.playlist(userId, name)) throw new UserError('You already have a playlist with that name.');
        if (ctx.store.playlists(userId).length >= ctx.config.MAX_PLAYLISTS_PER_USER) throw new UserError(`You can have at most ${ctx.config.MAX_PLAYLISTS_PER_USER} playlists.`);
        ctx.store.createPlaylist(userId, name);
        return info(i, `📁 Created **${escapeMarkdown(name)}**. Add songs with \`/playlist add\`.`);
      }

      case 'delete': {
        const p = getPlaylist(ctx, userId, i.options.getString('name', true));
        ctx.store.deletePlaylist(p.id);
        return info(i, `🗑️ Deleted **${escapeMarkdown(p.name)}** (${p.trackCount} songs).`);
      }

      case 'rename': {
        const p = getPlaylist(ctx, userId, i.options.getString('name', true));
        const next = i.options.getString('new_name', true).trim();
        const clash = ctx.store.playlist(userId, next);
        if (clash && clash.id !== p.id) throw new UserError('You already have a playlist with that name.');
        ctx.store.renamePlaylist(p.id, next);
        return info(i, `✏️ Renamed **${escapeMarkdown(p.name)}** to **${escapeMarkdown(next)}**.`);
      }

      case 'remove': {
        const p = getPlaylist(ctx, userId, i.options.getString('name', true));
        const removed = ctx.store.removePlaylistTrack(p.id, i.options.getInteger('position', true));
        if (!removed) throw new UserError(`**${escapeMarkdown(p.name)}** only has ${p.trackCount} songs.`);
        return info(i, `🗑️ Removed **${escapeMarkdown(truncate(removed.title, 80))}** from **${escapeMarkdown(p.name)}**.`);
      }

      case 'add': {
        const p = getPlaylist(ctx, userId, i.options.getString('name', true));
        const query = i.options.getString('query');
        let tracks: Track[];
        if (!query) {
          tracks = [requireTrack(requirePlayer(ctx, i.guildId))];
        } else {
          await i.deferReply({ flags: MessageFlags.Ephemeral });
          const res = await ctx.music.search(query, toRequester(i.user), isUrl(query) ? undefined : 'ytmsearch');
          tracks = (res.loadType === 'playlist' ? res.tracks : res.tracks.slice(0, 1)) as Track[];
          if (!tracks.length) throw new UserError('No results for that.');
        }
        const saveable = tracks.filter((t) => t.encoded).map(savedTrack);
        const added = ctx.store.addPlaylistTracks(p.id, saveable, limit);
        if (!added) throw new UserError(`**${escapeMarkdown(p.name)}** is full (${limit} songs).`);
        const what = added === 1 ? `**${escapeMarkdown(truncate(saveable[0]!.title, 80))}**` : `**${added}** songs`;
        return info(i, `✅ Added ${what} to **${escapeMarkdown(p.name)}**${added < saveable.length ? ` (stopped at the ${limit} song limit)` : ''}.`);
      }

      case 'savequeue': {
        const player = requirePlayer(ctx, i.guildId);
        const tracks = [player.queue.current, ...player.queue.tracks].filter((t): t is Track => Boolean(t?.encoded));
        if (!tracks.length) throw new UserError('There is nothing in the queue to save.');
        const name = i.options.getString('name', true).trim();
        let p = ctx.store.playlist(userId, name);
        if (!p) {
          if (ctx.store.playlists(userId).length >= ctx.config.MAX_PLAYLISTS_PER_USER) throw new UserError(`You can have at most ${ctx.config.MAX_PLAYLISTS_PER_USER} playlists.`);
          p = ctx.store.createPlaylist(userId, name);
        }
        const added = ctx.store.addPlaylistTracks(p.id, tracks.map(savedTrack), limit);
        return info(i, `💾 Saved **${added}** songs to **${escapeMarkdown(p.name)}**.`);
      }

      case 'show': {
        const p = getPlaylist(ctx, userId, i.options.getString('name', true));
        const tracks = ctx.store.playlistTracks(p.id);
        const pages = Math.max(1, Math.ceil(tracks.length / PAGE));
        let page = 1;
        const render = () =>
          new EmbedBuilder()
            .setColor(COLORS.brand)
            .setTitle(truncate(p.name, 250))
            .setDescription(
              tracks.length
                ? tracks
                  .slice((page - 1) * PAGE, page * PAGE)
                  .map((t, n) => `\`${(page - 1) * PAGE + n + 1}.\` ${t.uri ? `[${escapeMarkdown(truncate(t.title, 55))}](${t.uri})` : escapeMarkdown(truncate(t.title, 55))} \`${formatDuration(t.durationMs)}\``)
                  .join('\n')
                : '*Empty. Add songs with `/playlist add`.*',
            )
            .setFooter({ text: `${tracks.length} songs • ${formatDuration(p.durationMs)}${pages > 1 ? ` • Page ${page}/${pages}` : ''}` });
        const res = await i.reply({ embeds: [render()], components: pages > 1 ? [pagerButtons('pl', page, pages)] : [], flags: MessageFlags.Ephemeral, withResponse: true });
        if (pages <= 1 || !res.resource?.message) return;
        const collector = res.resource.message.createMessageComponentCollector({ componentType: ComponentType.Button, time: 300_000 });
        collector.on('collect', async (b) => {
          const action = b.customId.split(':')[1];
          page = action === 'first' ? 1 : action === 'prev' ? page - 1 : action === 'next' ? page + 1 : action === 'last' ? pages : page;
          page = Math.min(Math.max(1, page), pages);
          await b.update({ embeds: [render()], components: [pagerButtons('pl', page, pages)] }).catch(() => undefined);
        });
        collector.on('end', () => void i.editReply({ components: [] }).catch(() => undefined));
        return;
      }

      case 'play': {
        const p = getPlaylist(ctx, userId, i.options.getString('name', true));
        const saved = ctx.store.playlistTracks(p.id);
        if (!saved.length) throw new UserError(`**${escapeMarkdown(p.name)}** is empty.`);
        const channel = requireJoinableVoice(i.member, ctx);
        await i.deferReply();
        const player = await ctx.music.join(i.guild, channel.id, i.channelId);
        const tracks = await revive(ctx, player, saved, toRequester(i.user));
        if (!tracks.length) throw new UserError("None of the songs in that playlist could be loaded.");
        const { added } = await ctx.music.enqueue(player, tracks, { shuffle: i.options.getBoolean('shuffle') ?? false });
        const duration = added.reduce((acc, t) => acc + t.info.duration, 0);
        return ok(i, `📁 Queued **${added.length}** songs from **${escapeMarkdown(p.name)}** • \`${formatDuration(duration)}\``);
      }
    }
  },
};
