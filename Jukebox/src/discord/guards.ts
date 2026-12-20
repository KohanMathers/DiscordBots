import { type GuildMember, type VoiceBasedChannel, PermissionFlagsBits } from 'discord.js';
import type { Player, Track } from 'lavalink-client';
import { requesterId } from '../music/format.ts';
import { UserError } from '../music/service.ts';
import type { BotContext } from './context.ts';

export function requirePlayer(ctx: BotContext, guildId: string): Player {
  const player = ctx.music.player(guildId);
  if (!player || !player.voiceChannelId) throw new UserError("I'm not in a voice channel. Use `/play` to start.");
  return player;
}

export function requireTrack(player: Player): Track {
  const track = player.queue.current;
  if (!track) throw new UserError('Nothing is playing right now.');
  return track;
}

export function requireListener(member: GuildMember, player: Player): void {
  if (member.voice.channelId !== player.voiceChannelId) {
    throw new UserError(`You need to be in <#${player.voiceChannelId}> to do that.`);
  }
}

export function listeners(channel: VoiceBasedChannel | null | undefined): GuildMember[] {
  return channel ? [...channel.members.filter((m) => !m.user.bot).values()] : [];
}

export function isDJ(ctx: BotContext, member: GuildMember, player: Player): boolean {
  const { djRoleId } = ctx.store.settings(member.guild.id);
  if (!djRoleId) return true;
  if (member.roles.cache.has(djRoleId)) return true;
  if (member.permissions.has(PermissionFlagsBits.ManageGuild)) return true;
  const channel = member.guild.channels.cache.get(player.voiceChannelId ?? '');
  return channel?.isVoiceBased() ? listeners(channel).length <= 1 : false;
}

export function requireDJ(ctx: BotContext, member: GuildMember, player: Player, opts: { orRequesterOf?: Track | null } = {}): void {
  requireListener(member, player);
  if (isDJ(ctx, member, player)) return;
  if (opts.orRequesterOf && requesterId(opts.orRequesterOf) === member.id) return;
  const { djRoleId } = ctx.store.settings(member.guild.id);
  throw new UserError(`You need the <@&${djRoleId}> role to do that.`);
}

export function requireJoinableVoice(member: GuildMember, ctx: BotContext): VoiceBasedChannel {
  const channel = member.voice.channel;
  if (!channel) throw new UserError('Join a voice channel first.');
  const player = ctx.music.player(member.guild.id);
  if (player?.voiceChannelId && player.voiceChannelId !== channel.id) {
    const others = listeners(member.guild.channels.cache.get(player.voiceChannelId) as VoiceBasedChannel | undefined);
    if (others.length > 0 && player.queue.current) {
      throw new UserError(`I'm already playing in <#${player.voiceChannelId}>. Join me there!`);
    }
  }
  const me = member.guild.members.me;
  const perms = me ? channel.permissionsFor(me) : null;
  if (!perms?.has(PermissionFlagsBits.ViewChannel) || !perms.has(PermissionFlagsBits.Connect)) {
    throw new UserError(`I don't have permission to join <#${channel.id}>.`);
  }
  if (!perms.has(PermissionFlagsBits.Speak)) throw new UserError(`I don't have permission to speak in <#${channel.id}>.`);
  if (channel.full && !perms.has(PermissionFlagsBits.MoveMembers)) throw new UserError(`<#${channel.id}> is full.`);
  return channel;
}
