import { PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';
import { FILTERS, FILTER_KEYS, activeFilter, applyFilter } from '../../music/filters.ts';
import { formatDuration, parseTimestamp } from '../../music/format.ts';
import { UserError } from '../../music/service.ts';
import { MAX_VOLUME, playPrevious, setLoop, setVolume, shuffle, skipOrVote, stop, togglePause } from '../actions.ts';
import { requireDJ, requirePlayer, requireTrack } from '../guards.ts';
import { ok } from '../replies.ts';
import type { Command } from './types.ts';

const simple = (name: string, description: string) => new SlashCommandBuilder().setName(name).setDescription(description);

export const pauseCommand: Command = {
  category: 'Music',
  data: simple('pause', 'Pause the music').toJSON(),
  execute: async (i, ctx) => ok(i, await togglePause(ctx, i.member, requirePlayer(ctx, i.guildId), true)),
};

export const resumeCommand: Command = {
  category: 'Music',
  data: simple('resume', 'Resume the music').toJSON(),
  execute: async (i, ctx) => ok(i, await togglePause(ctx, i.member, requirePlayer(ctx, i.guildId), false)),
};

export const skipCommand: Command = {
  category: 'Music',
  data: simple('skip', 'Skip the current song (votes if you are not a DJ)')
    .addIntegerOption((o) => o.setName('to').setDescription('Jump straight to this queue position').setMinValue(1))
    .toJSON(),
  execute: async (i, ctx) => ok(i, await skipOrVote(ctx, i.member, requirePlayer(ctx, i.guildId), i.options.getInteger('to') ?? undefined)),
};

export const previousCommand: Command = {
  category: 'Music',
  data: simple('previous', 'Go back to the previous song').toJSON(),
  execute: async (i, ctx) => ok(i, await playPrevious(ctx, i.member, requirePlayer(ctx, i.guildId))),
};

export const stopCommand: Command = {
  category: 'Music',
  data: simple('stop', 'Stop the music and clear the queue (stays in the channel)').toJSON(),
  execute: async (i, ctx) => ok(i, await stop(ctx, i.member, requirePlayer(ctx, i.guildId))),
};

export const leaveCommand: Command = {
  category: 'Music',
  data: simple('leave', 'Disconnect the bot from voice').toJSON(),
  async execute(i, ctx) {
    const player = requirePlayer(ctx, i.guildId);
    requireDJ(ctx, i.member, player);
    if (ctx.store.settings(i.guildId).stay) ctx.store.updateSettings(i.guildId, { stay: false });
    await ctx.music.destroy(i.guildId, 'leave command');
    await ok(i, '👋 Left the voice channel.');
  },
};

export const seekCommand: Command = {
  category: 'Music',
  data: simple('seek', 'Jump to a time in the song')
    .addStringOption((o) => o.setName('time').setDescription('e.g. 1:30, 90, 2m10s, or +30 / -15 to skip forward or back').setRequired(true))
    .toJSON(),
  async execute(i, ctx) {
    const player = requirePlayer(ctx, i.guildId);
    const track = requireTrack(player);
    requireDJ(ctx, i.member, player, { orRequesterOf: track });
    if (!track.info.isSeekable || track.info.isStream) throw new UserError("This track can't be seeked.");
    const target = parseTimestamp(i.options.getString('time', true));
    if (!target) throw new UserError('I didn\'t understand that time. Try `1:30`, `90`, `2m10s` or `+30`.');
    const ms = target.kind === 'relative' ? player.position + target.ms : target.ms;
    const clamped = Math.max(0, Math.min(ms, track.info.duration - 1000));
    await player.seek(clamped);
    await ok(i, `⏩ Jumped to \`${formatDuration(clamped)}\` / \`${formatDuration(track.info.duration)}\`.`);
  },
};

export const replayCommand: Command = {
  category: 'Music',
  data: simple('replay', 'Restart the current song').toJSON(),
  async execute(i, ctx) {
    const player = requirePlayer(ctx, i.guildId);
    const track = requireTrack(player);
    requireDJ(ctx, i.member, player, { orRequesterOf: track });
    if (!track.info.isSeekable) throw new UserError("This track can't be restarted.");
    await player.seek(0);
    await ok(i, '🔄 Restarted the song.');
  },
};

export const volumeCommand: Command = {
  category: 'Music',
  data: simple('volume', 'Show or change the volume')
    .addIntegerOption((o) => o.setName('level').setDescription(`0-${MAX_VOLUME}`).setMinValue(0).setMaxValue(MAX_VOLUME))
    .toJSON(),
  async execute(i, ctx) {
    const player = requirePlayer(ctx, i.guildId);
    const level = i.options.getInteger('level');
    if (level === null) return ok(i, `🔊 Volume is **${player.volume}%**.`);
    await ok(i, await setVolume(ctx, i.member, player, level));
  },
};

export const loopCommand: Command = {
  category: 'Music',
  data: simple('loop', 'Repeat the current song or the whole queue')
    .addStringOption((o) =>
      o
        .setName('mode')
        .setDescription('Leave empty to cycle off → track → queue')
        .addChoices({ name: 'Off', value: 'off' }, { name: 'Track', value: 'track' }, { name: 'Queue', value: 'queue' }),
    )
    .toJSON(),
  async execute(i, ctx) {
    const mode = (i.options.getString('mode') ?? undefined) as 'off' | 'track' | 'queue' | undefined;
    await ok(i, await setLoop(ctx, i.member, requirePlayer(ctx, i.guildId), mode));
  },
};

export const shuffleCommand: Command = {
  category: 'Queue',
  data: simple('shuffle', 'Shuffle the queue').toJSON(),
  execute: async (i, ctx) => ok(i, await shuffle(ctx, i.member, requirePlayer(ctx, i.guildId))),
};

export const autoplayCommand: Command = {
  category: 'Music',
  data: simple('autoplay', 'Keep playing related songs when the queue runs out').toJSON(),
  async execute(i, ctx) {
    const player = ctx.music.player(i.guildId);
    const enabled = !(player ? Boolean(player.get('autoplay')) : ctx.store.settings(i.guildId).autoplay);
    if (player) {
      requireDJ(ctx, i.member, player);
      player.set('autoplay', enabled);
      await ctx.music.refreshNowPlaying(player);
    }
    ctx.store.updateSettings(i.guildId, { autoplay: enabled });
    await ok(i, enabled ? '✨ Autoplay is **on**. I\'ll keep the music going with related songs.' : 'Autoplay is **off**.');
  },
};

export const stayCommand: Command = {
  category: 'Music',
  data: simple('247', 'Stay in the voice channel 24/7, even when the queue is empty')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .toJSON(),
  async execute(i, ctx) {
    const enabled = !ctx.store.settings(i.guildId).stay;
    if (!enabled) {
      ctx.store.updateSettings(i.guildId, { stay: false });
      return ok(i, '24/7 mode is **off**. I\'ll leave when idle or alone.');
    }
    const player = ctx.music.player(i.guildId);
    const voiceId = player?.voiceChannelId ?? i.member.voice.channelId;
    if (!voiceId) throw new UserError('Join a voice channel (or start some music) first, so I know where to stay.');
    ctx.store.updateSettings(i.guildId, { stay: true, stayVoiceId: voiceId, stayTextId: player?.textChannelId ?? i.channelId });
    if (!player) await ctx.music.join(i.guild, voiceId, i.channelId);
    await ok(i, `🌙 24/7 mode is **on**. I'll stay in <#${voiceId}>, and rejoin it after restarts.`);
  },
};

export const filterCommand: Command = {
  category: 'Effects',
  data: simple('filter', 'Apply an audio effect (bass boost, nightcore, 8D...)')
    .addStringOption((o) =>
      o
        .setName('effect')
        .setDescription('The effect to apply')
        .setRequired(true)
        .addChoices({ name: 'Off (clear effects)', value: 'off' }, ...FILTER_KEYS.map((k) => ({ name: `${FILTERS[k]!.name} - ${FILTERS[k]!.description}`, value: k }))),
    )
    .toJSON(),
  async execute(i, ctx) {
    const player = requirePlayer(ctx, i.guildId);
    requireDJ(ctx, i.member, player);
    const key = i.options.getString('effect', true);
    await i.deferReply();
    if (key === 'off') {
      if (!activeFilter(player)) throw new UserError('No effect is active.');
      await applyFilter(player, null);
      await ctx.music.refreshNowPlaying(player);
      return ok(i, '🎛️ Effects cleared.');
    }
    await applyFilter(player, key);
    await ctx.music.refreshNowPlaying(player);
    await ok(i, `🎛️ **${FILTERS[key]!.name}** on. It can take a couple of seconds to kick in. Use \`/filter off\` to clear.`);
  },
};

export const speedCommand: Command = {
  category: 'Effects',
  data: simple('speed', 'Change playback speed and pitch')
    .addNumberOption((o) => o.setName('speed').setDescription('0.5-2.0 (1 = normal)').setMinValue(0.5).setMaxValue(2).setRequired(true))
    .addNumberOption((o) => o.setName('pitch').setDescription('0.5-2.0 (1 = normal)').setMinValue(0.5).setMaxValue(2))
    .toJSON(),
  async execute(i, ctx) {
    const player = requirePlayer(ctx, i.guildId);
    requireDJ(ctx, i.member, player);
    const speed = i.options.getNumber('speed', true);
    const pitch = i.options.getNumber('pitch') ?? 1;
    await applyFilter(player, null);
    await player.filterManager.setSpeed(speed);
    await player.filterManager.setPitch(pitch);
    player.set('filter', speed === 1 && pitch === 1 ? null : 'custom');
    await ok(i, `⏱️ Speed **${speed}x**, pitch **${pitch}x**.`);
  },
};
