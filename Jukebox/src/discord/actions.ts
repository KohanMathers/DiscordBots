import type { GuildMember } from 'discord.js';
import type { Player, Track } from 'lavalink-client';
import { trackLabel } from '../music/format.ts';
import { UserError } from '../music/service.ts';
import type { BotContext } from './context.ts';
import { isDJ, listeners, requireDJ, requireListener, requireTrack } from './guards.ts';
import { loopLabel } from './views.ts';

export async function skipTrack(player: Player, to?: number): Promise<void> {
  if (to && to > player.queue.tracks.length) throw new UserError(`There are only ${player.queue.tracks.length} tracks in the queue.`);
  if (player.queue.tracks.length === 0) {
    await player.stopPlaying(false, true);
    return;
  }
  await player.skip(to ?? 0);
}

export function votesNeeded(listenerCount: number): number {
  return Math.max(1, Math.ceil(listenerCount / 2));
}

export async function skipOrVote(ctx: BotContext, member: GuildMember, player: Player, to?: number): Promise<string> {
  const track = requireTrack(player);
  requireListener(member, player);
  const label = trackLabel(track, 50);

  if (to || isDJ(ctx, member, player) || (track.requester as { id?: string } | undefined)?.id === member.id) {
    if (to) requireDJ(ctx, member, player);
    await skipTrack(player, to);
    return to ? `⏭️ Skipped to track **${to}**.` : `⏭️ Skipped ${label}.`;
  }

  const channel = member.guild.channels.cache.get(player.voiceChannelId ?? '');
  const needed = votesNeeded(channel?.isVoiceBased() ? listeners(channel).length : 1);
  const votes = new Set(player.get<string[]>('votes') ?? []);
  if (votes.has(member.id)) throw new UserError(`You already voted to skip. (${votes.size}/${needed})`);
  votes.add(member.id);
  player.set('votes', [...votes]);
  if (votes.size >= needed) {
    await skipTrack(player);
    return `⏭️ Vote passed (${votes.size}/${needed}). Skipped ${label}.`;
  }
  return `🗳️ <@${member.id}> voted to skip ${label} (${votes.size}/${needed}).`;
}

export async function togglePause(ctx: BotContext, member: GuildMember, player: Player, want?: boolean): Promise<string> {
  requireTrack(player);
  requireDJ(ctx, member, player);
  const pause = want ?? !player.paused;
  if (pause === player.paused) throw new UserError(pause ? 'Already paused.' : "I'm not paused.");
  player.set('pausedAlone', false);
  if (pause) await player.pause();
  else await player.resume();
  await ctx.music.refreshNowPlaying(player);
  return pause ? '⏸️ Paused.' : '▶️ Resumed.';
}

export async function playPrevious(ctx: BotContext, member: GuildMember, player: Player): Promise<string> {
  requireDJ(ctx, member, player);
  const prev = await player.queue.shiftPrevious();
  if (!prev) throw new UserError('There is no previous track.');
  const current = player.queue.current;
  if (current) await player.queue.add(current, 0);
  prev.pluginInfo = { ...prev.pluginInfo, clientData: { ...prev.pluginInfo?.clientData, previousTrack: true } };
  await player.play({ clientTrack: prev });
  return `⏮️ Back to ${trackLabel(prev, 50)}.`;
}

export async function stop(ctx: BotContext, member: GuildMember, player: Player): Promise<string> {
  requireDJ(ctx, member, player);
  player.set('autoplay', false);
  await player.stopPlaying(true, false);
  return '⏹️ Stopped and cleared the queue.';
}

const LOOP_ORDER = ['off', 'track', 'queue'] as const;

export async function setLoop(ctx: BotContext, member: GuildMember, player: Player, mode?: Player['repeatMode']): Promise<string> {
  requireDJ(ctx, member, player);
  const next = mode ?? LOOP_ORDER[(LOOP_ORDER.indexOf(player.repeatMode) + 1) % LOOP_ORDER.length]!;
  await player.setRepeatMode(next);
  await ctx.music.refreshNowPlaying(player);
  return `Loop: **${loopLabel(next)}**`;
}

export async function shuffle(ctx: BotContext, member: GuildMember, player: Player): Promise<string> {
  requireDJ(ctx, member, player);
  if (player.queue.tracks.length < 2) throw new UserError('Need at least two tracks in the queue to shuffle.');
  await player.queue.shuffle();
  await ctx.music.refreshNowPlaying(player);
  return `🔀 Shuffled **${player.queue.tracks.length}** tracks.`;
}

export const MAX_VOLUME = 150;

export async function setVolume(ctx: BotContext, member: GuildMember, player: Player, volume: number): Promise<string> {
  requireDJ(ctx, member, player);
  const v = Math.max(0, Math.min(MAX_VOLUME, Math.round(volume)));
  await player.setVolume(v);
  await ctx.music.refreshNowPlaying(player);
  return `${v === 0 ? '🔇' : v < 50 ? '🔉' : '🔊'} Volume set to **${v}%**.`;
}

export const LIKED_PLAYLIST = 'Liked Songs';

export function savedTrack(track: Track) {
  return {
    encoded: track.encoded ?? '',
    title: track.info.title,
    author: track.info.author,
    uri: track.info.uri ?? null,
    durationMs: track.info.duration ?? 0,
  };
}

export function likeTrack(ctx: BotContext, userId: string, track: Track): string {
  if (!track.encoded) throw new UserError("This track can't be saved.");
  const playlist = ctx.store.playlist(userId, LIKED_PLAYLIST) ?? ctx.store.createPlaylist(userId, LIKED_PLAYLIST);
  if (ctx.store.playlistTracks(playlist.id).some((t) => t.uri === track.info.uri && t.title === track.info.title)) {
    throw new UserError(`${trackLabel(track, 50)} is already in your **${LIKED_PLAYLIST}**.`);
  }
  const added = ctx.store.addPlaylistTracks(playlist.id, [savedTrack(track)], ctx.config.MAX_PLAYLIST_TRACKS);
  if (!added) throw new UserError(`Your **${LIKED_PLAYLIST}** playlist is full.`);
  return `❤️ Added ${trackLabel(track, 50)} to your **${LIKED_PLAYLIST}**. Play it with \`/playlist play\`.`;
}
