import { createHash } from 'node:crypto';
import { ActivityType, type ButtonInteraction, Client, Events, GatewayIntentBits, MessageFlags } from 'discord.js';
import type { Logger } from 'pino';
import { UserError } from '../music/service.ts';
import type { Store } from '../storage/store.ts';
import { MAX_VOLUME, likeTrack, playPrevious, setLoop, setVolume, shuffle, skipOrVote, stop, togglePause } from './actions.ts';
import {
  autoplayCommand,
  filterCommand,
  leaveCommand,
  loopCommand,
  pauseCommand,
  previousCommand,
  replayCommand,
  resumeCommand,
  seekCommand,
  shuffleCommand,
  skipCommand,
  speedCommand,
  stayCommand,
  stopCommand,
  volumeCommand,
} from './commands/control.ts';
import { grabCommand, lyricsCommand } from './commands/extras.ts';
import { helpCommand, pingCommand, settingsCommand, statsCommand } from './commands/general.ts';
import { joinCommand, playCommand, playNextCommand, searchCommand } from './commands/playback.ts';
import { playlistCommand } from './commands/playlist.ts';
import { clearCommand, dedupeCommand, moveCommand, nowPlayingCommand, queueCommand, removeCommand, showQueue } from './commands/queue.ts';
import type { Command } from './commands/types.ts';
import type { BotContext } from './context.ts';
import { requirePlayer, requireTrack } from './guards.ts';
import { handleError } from './replies.ts';
import { nowPlayingButtons, nowPlayingEmbed, simpleEmbed } from './views.ts';

export function createClient(): Client {
  return new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates],
    presence: { activities: [{ name: '/play', type: ActivityType.Listening }] },
  });
}

export function buildCommands(): Command[] {
  const commands: Command[] = [
    playCommand,
    playNextCommand,
    searchCommand,
    pauseCommand,
    resumeCommand,
    skipCommand,
    previousCommand,
    stopCommand,
    seekCommand,
    replayCommand,
    volumeCommand,
    loopCommand,
    autoplayCommand,
    lyricsCommand,
    grabCommand,
    joinCommand,
    leaveCommand,
    stayCommand,
    queueCommand,
    nowPlayingCommand,
    shuffleCommand,
    removeCommand,
    moveCommand,
    clearCommand,
    dedupeCommand,
    filterCommand,
    speedCommand,
    playlistCommand,
    settingsCommand,
    pingCommand,
    statsCommand,
  ];
  commands.push(helpCommand(() => commands));
  return commands;
}

export async function syncCommands(client: Client<true>, commands: Command[], store: Store, log: Logger) {
  const body = commands.map((c) => c.data);
  const hash = createHash('sha256').update(client.application.id).update(JSON.stringify(body)).digest('hex');
  if (store.getMeta('commands_hash') === hash) {
    log.debug('commands unchanged, skipping sync');
    return;
  }
  await client.application.commands.set(body);
  store.setMeta('commands_hash', hash);
  log.info({ count: body.length }, 'global commands synced');
}

const VOLUME_STEP = 10;

async function handleMusicButton(b: ButtonInteraction<'cached'>, ctx: BotContext) {
  const action = b.customId.split(':')[1];
  const player = requirePlayer(ctx, b.guildId);
  const member = b.member;
  const tracked = ctx.music.isNowPlayingMessage(b.guildId, b.message.id);

  const quiet = async () => {
    if (tracked || !player.queue.current) await b.deferUpdate();
    else await b.update({ embeds: [nowPlayingEmbed(player, player.queue.current, true)], components: nowPlayingButtons(player) });
  };
  const announce = (text: string) => b.reply({ embeds: [simpleEmbed(`${text} • <@${member.id}>`)], allowedMentions: { parse: [] } });

  switch (action) {
    case 'pause':
      await togglePause(ctx, member, player);
      return quiet();
    case 'loop':
      await setLoop(ctx, member, player);
      return quiet();
    case 'volup':
      await setVolume(ctx, member, player, Math.min(MAX_VOLUME, player.volume + VOLUME_STEP));
      return quiet();
    case 'voldown':
      await setVolume(ctx, member, player, Math.max(0, player.volume - VOLUME_STEP));
      return quiet();
    case 'skip':
      return void (await announce(await skipOrVote(ctx, member, player)));
    case 'previous':
      return void (await announce(await playPrevious(ctx, member, player)));
    case 'stop':
      return void (await announce(await stop(ctx, member, player)));
    case 'shuffle':
      return void (await announce(await shuffle(ctx, member, player)));
    case 'like': {
      const text = likeTrack(ctx, b.user.id, requireTrack(player));
      return void (await b.reply({ embeds: [simpleEmbed(text)], flags: MessageFlags.Ephemeral }));
    }
    case 'queue':
      return showQueue(
        async (payload) => {
          const res = await b.reply({ embeds: payload.embeds, components: payload.components, flags: MessageFlags.Ephemeral, withResponse: true });
          return res.resource!.message!;
        },
        ctx,
        b.guildId,
        b.user.id,
        1,
        true,
      );
    default:
      throw new UserError('That button no longer does anything.');
  }
}

export function attachHandlers(ctx: BotContext, commands: Command[]): void {
  const byName = new Map(commands.map((c) => [c.data.name, c]));
  const { client, log } = ctx;

  client.on(Events.InteractionCreate, async (i) => {
    if (i.isAutocomplete()) {
      const cmd = byName.get(i.commandName);
      if (!cmd?.autocomplete || !i.inCachedGuild()) return void (await i.respond([]).catch(() => undefined));
      try {
        await cmd.autocomplete(i, ctx);
      } catch (err) {
        log.debug({ err, command: i.commandName }, 'autocomplete failed');
        await i.respond([]).catch(() => undefined);
      }
      return;
    }

    if (i.isButton() && i.customId.startsWith('music:')) {
      if (!i.inCachedGuild()) return;
      try {
        await handleMusicButton(i, ctx);
      } catch (err) {
        await handleError(i, err, log, { button: i.customId });
      }
      return;
    }

    if (!i.isChatInputCommand()) return;
    const cmd = byName.get(i.commandName);
    if (!cmd) return;
    if (!i.inCachedGuild()) {
      await i.reply({ content: 'Use this in a server.' }).catch(() => undefined);
      return;
    }
    try {
      await cmd.execute(i, ctx);
    } catch (err) {
      await handleError(i, err, log, { command: i.commandName });
    }
  });

  client.on(Events.VoiceStateUpdate, (oldState, newState) => {
    ctx.music.onVoiceStateUpdate(oldState, newState).catch((err) => log.warn({ err }, 'voice state handling failed'));
  });

  client.on(Events.GuildCreate, (guild) => log.info({ guildId: guild.id, name: guild.name }, 'joined guild'));
  client.on(Events.GuildDelete, (guild) => {
    if (!guild.available) return;
    log.info({ guildId: guild.id }, 'left guild');
    void ctx.music.destroy(guild.id, 'left guild').catch(() => undefined);
  });
}
