import {
  type Client,
  type Guild,
  type Message,
  type MessageCreateOptions,
  type User,
  type VoiceState,
  ChannelType,
} from 'discord.js';
import { LavalinkManager, type Player, type SearchPlatform, type SearchResult, type Track } from 'lavalink-client';
import type { Logger } from 'pino';
import type { Config } from '../app/config.ts';
import { COLORS, nowPlayingButtons, nowPlayingEmbed, simpleEmbed } from '../discord/views.ts';
import type { Requester, SessionSnapshot, SnapshotTrack, Store } from '../storage/store.ts';
import { createAutoplay } from './autoplay.ts';
import { activeFilter, applyFilter } from './filters.ts';
import { trackLabel } from './format.ts';

const SESSION_MAX_AGE_MS = 30 * 60_000;

export class UserError extends Error {
  override readonly name = 'UserError';
}

export function toRequester(user: User): Requester {
  return { id: user.id, name: user.username, avatar: user.displayAvatarURL({ size: 64 }) };
}

interface Deps {
  client: Client;
  config: Config;
  store: Store;
  log: Logger;
}

export class MusicService {
  readonly lavalink: LavalinkManager;
  private readonly client: Client;
  private readonly config: Config;
  private readonly store: Store;
  private readonly log: Logger;
  private readonly idleTimers = new Map<string, NodeJS.Timeout>();
  private readonly aloneTimers = new Map<string, NodeJS.Timeout>();
  private readonly npMessages = new Map<string, Message>();
  private restored = false;

  constructor({ client, config, store, log }: Deps) {
    this.client = client;
    this.config = config;
    this.store = store;
    this.log = log;

    this.lavalink = new LavalinkManager({
      nodes: [
        {
          id: 'main',
          host: config.LAVALINK_HOST,
          port: config.LAVALINK_PORT,
          authorization: config.LAVALINK_PASSWORD,
          secure: config.LAVALINK_SECURE,
          retryAmount: Number.MAX_SAFE_INTEGER,
          retryDelay: 10_000,
        },
      ],
      sendToShard: (guildId, payload) => this.client.guilds.cache.get(guildId)?.shard?.send(payload),
      autoSkip: true,
      autoSkipOnResolveError: true,
      emitNewSongsOnly: true,
      playerOptions: {
        defaultSearchPlatform: config.DEFAULT_SEARCH as SearchPlatform,
        volumeDecrementer: 1,
        clientBasedPositionUpdateInterval: 250,
        applyVolumeAsFilter: false,
        requesterTransformer: (r) => r,
        onDisconnect: { autoReconnect: false, destroyPlayer: true },
        onEmptyQueue: { autoPlayFunction: createAutoplay(() => this.botRequester(), log.child({ component: 'autoplay' })) },
        maxErrorsPerTime: { threshold: 10_000, maxAmount: 3 },
        useUnresolvedData: true,
      },
      queueOptions: { maxPreviousTracks: 50 },
      advancedOptions: { enableDebugEvents: false },
    });

    this.attachEvents();
  }

  private botRequester(): Requester {
    const me = this.client.user;
    return { id: me?.id ?? '0', name: me?.username ?? 'Jukebox', autoplay: true };
  }

  async start(): Promise<void> {
    const me = this.client.user!;
    await this.lavalink.init({ id: me.id, username: me.username });
  }

  get ready(): boolean {
    return [...this.lavalink.nodeManager.nodes.values()].some((n) => n.connected);
  }

  player(guildId: string): Player | undefined {
    return this.lavalink.getPlayer(guildId);
  }

  async join(guild: Guild, voiceChannelId: string, textChannelId: string | null): Promise<Player> {
    if (!this.ready) throw new UserError('The music server is offline right now. Try again in a minute.');
    const existing = this.player(guild.id);
    if (existing?.connected && existing.voiceChannelId) {
      if (existing.voiceChannelId !== voiceChannelId) await existing.changeVoiceState({ voiceChannelId });
      return existing;
    }

    const settings = this.store.settings(guild.id);
    const player =
      existing ??
      this.lavalink.createPlayer({
        guildId: guild.id,
        voiceChannelId,
        textChannelId: textChannelId ?? undefined,
        selfDeaf: true,
        volume: settings.defaultVolume,
      });
    if (existing) player.options.voiceChannelId = voiceChannelId;
    player.set('autoplay', settings.autoplay);
    await player.connect();
    if (settings.stay) this.store.updateSettings(guild.id, { stayVoiceId: voiceChannelId, stayTextId: player.textChannelId });
    return player;
  }

  async search(query: string, requester: Requester, source?: SearchPlatform, player?: Player): Promise<SearchResult> {
    if (!this.ready) throw new UserError('The music server is offline right now. Try again in a minute.');
    const node = player?.node ?? this.lavalink.nodeManager.leastUsedNodes()[0];
    if (!node) throw new UserError('The music server is offline right now. Try again in a minute.');
    let res: SearchResult;
    try {
      res = await node.search({ query, source }, requester);
    } catch (err) {
      this.log.warn({ err, query, source }, 'search failed');
      throw new UserError(`Search failed: ${(err as Error).message}`);
    }
    if (res.loadType === 'error') {
      throw new UserError(`Couldn't load that: ${res.exception?.message ?? 'unknown error'}`);
    }
    return res;
  }

  async enqueue(player: Player, tracks: Track[], opts: { next?: boolean; shuffle?: boolean } = {}): Promise<{ added: Track[]; position: number }> {
    const room = this.config.MAX_QUEUE_LENGTH - player.queue.tracks.length;
    if (room <= 0) throw new UserError(`The queue is full (${this.config.MAX_QUEUE_LENGTH} tracks).`);
    let batch = tracks.slice(0, room);
    if (opts.shuffle) batch = shuffled(batch);
    const position = opts.next ? 0 : player.queue.tracks.length;
    await player.queue.add(batch, opts.next ? 0 : undefined);
    this.cancelIdle(player.guildId);
    if (!player.playing && !player.paused) await player.play({ paused: false });
    return { added: batch, position };
  }

  async destroy(guildId: string, reason: string): Promise<void> {
    const player = this.player(guildId);
    if (player) await player.destroy(reason, true);
  }

  private async send(player: Player, payload: MessageCreateOptions): Promise<Message | undefined> {
    if (!player.textChannelId) return undefined;
    const channel = this.client.channels.cache.get(player.textChannelId);
    if (!channel?.isSendable()) return undefined;
    return channel.send({ allowedMentions: { parse: [] }, ...payload }).catch((err) => {
      this.log.debug({ err, guildId: player.guildId }, 'could not send to text channel');
      return undefined;
    });
  }

  private async clearNowPlaying(guildId: string) {
    const msg = this.npMessages.get(guildId);
    this.npMessages.delete(guildId);
    if (msg) await msg.delete().catch(() => undefined);
  }

  async refreshNowPlaying(player: Player) {
    const msg = this.npMessages.get(player.guildId);
    const track = player.queue.current;
    if (!msg || !track) return;
    await msg.edit({ embeds: [nowPlayingEmbed(player, track)], components: nowPlayingButtons(player) }).catch(() => undefined);
  }

  isNowPlayingMessage(guildId: string, messageId: string): boolean {
    return this.npMessages.get(guildId)?.id === messageId;
  }

  private scheduleIdle(player: Player) {
    this.cancelIdle(player.guildId);
    if (this.store.settings(player.guildId).stay) return;
    const timer = setTimeout(() => {
      this.idleTimers.delete(player.guildId);
      const p = this.player(player.guildId);
      if (!p || p.playing || p.queue.current) return;
      void this.send(p, { embeds: [simpleEmbed('👋 Left the voice channel after being idle. Use `/247` to keep me around.', COLORS.info)] });
      void this.destroy(p.guildId, 'idle');
    }, this.config.IDLE_TIMEOUT);
    timer.unref();
    this.idleTimers.set(player.guildId, timer);
  }

  private cancelIdle(guildId: string) {
    const t = this.idleTimers.get(guildId);
    if (t) clearTimeout(t);
    this.idleTimers.delete(guildId);
  }

  private cancelAlone(guildId: string) {
    const t = this.aloneTimers.get(guildId);
    if (t) clearTimeout(t);
    this.aloneTimers.delete(guildId);
  }

  async onVoiceStateUpdate(oldState: VoiceState, newState: VoiceState) {
    const guild = newState.guild;
    const player = this.player(guild.id);
    if (!player?.voiceChannelId) return;

    if (newState.id === this.client.user?.id) {
      if (newState.channelId && newState.channelId !== oldState.channelId && this.store.settings(guild.id).stay) {
        this.store.updateSettings(guild.id, { stayVoiceId: newState.channelId });
      }
      return;
    }
    if (oldState.channelId !== player.voiceChannelId && newState.channelId !== player.voiceChannelId) return;

    const channel = guild.channels.cache.get(player.voiceChannelId);
    if (!channel?.isVoiceBased()) return;
    const listeners = channel.members.filter((m) => !m.user.bot).size;
    const stay = this.store.settings(guild.id).stay;

    if (listeners > 0) {
      this.cancelAlone(guild.id);
      if (player.get<boolean>('pausedAlone')) {
        player.set('pausedAlone', false);
        if (player.paused) await player.resume().catch(() => undefined);
        await this.refreshNowPlaying(player);
      }
      return;
    }
    if (this.aloneTimers.has(guild.id)) return;

    if (stay) {
      if (player.playing && !player.paused) {
        await player.pause().catch(() => undefined);
        player.set('pausedAlone', true);
        await this.refreshNowPlaying(player);
      }
      return;
    }
    const timer = setTimeout(() => {
      this.aloneTimers.delete(guild.id);
      const p = this.player(guild.id);
      if (!p) return;
      void this.send(p, { embeds: [simpleEmbed('👋 Everyone left, so I did too.', COLORS.info)] });
      void this.destroy(guild.id, 'alone');
    }, this.config.ALONE_TIMEOUT);
    timer.unref();
    this.aloneTimers.set(guild.id, timer);
  }

  private attachEvents() {
    const { lavalink, log } = this;

    lavalink.nodeManager.on('connect', (node) => {
      log.info({ node: node.id }, 'connected to Lavalink');
      if (!this.restored) {
        this.restored = true;
        void this.restore();
      }
    });
    lavalink.nodeManager.on('disconnect', (node, reason) => log.warn({ node: node.id, reason }, 'Lavalink disconnected'));
    lavalink.nodeManager.on('reconnecting', (node) => log.info({ node: node.id }, 'reconnecting to Lavalink'));
    lavalink.nodeManager.on('error', (node, err) => log.error({ node: node.id, err: err?.message ?? err }, 'Lavalink error'));

    lavalink.on('trackStart', async (player, track) => {
      this.cancelIdle(player.guildId);
      player.set('votes', []);
      if (!track) return;
      await this.clearNowPlaying(player.guildId);
      if (!this.store.settings(player.guildId).announce) return;
      const msg = await this.send(player, { embeds: [nowPlayingEmbed(player, track)], components: nowPlayingButtons(player) });
      if (msg) this.npMessages.set(player.guildId, msg);
    });

    lavalink.on('queueEnd', async (player) => {
      await this.clearNowPlaying(player.guildId);
      if (this.store.settings(player.guildId).announce) {
        await this.send(player, {
          embeds: [simpleEmbed('✅ The queue has finished. Add more with `/play`, or turn on `/autoplay` to keep the music going.', COLORS.info)],
        });
      }
      this.scheduleIdle(player);
    });

    lavalink.on('trackError', async (player, track, payload) => {
      log.warn({ guildId: player.guildId, track: track?.info.title, error: payload.exception?.message }, 'track error');
      await this.send(player, {
        embeds: [simpleEmbed(`⚠️ Couldn't play ${track ? trackLabel(track) : 'that track'}: ${payload.exception?.message ?? 'unknown error'}`, COLORS.warn)],
      });
    });

    lavalink.on('trackStuck', async (player, track) => {
      log.warn({ guildId: player.guildId, track: track?.info.title }, 'track stuck');
      await this.send(player, { embeds: [simpleEmbed(`⚠️ ${track ? trackLabel(track) : 'The track'} got stuck, skipping it.`, COLORS.warn)] });
    });

    lavalink.on('playerDestroy', async (player, reason) => {
      log.info({ guildId: player.guildId, reason }, 'player destroyed');
      if (reason === 'Disconnected' && this.store.settings(player.guildId).stay) {
        this.store.updateSettings(player.guildId, { stay: false });
      }
      this.cancelIdle(player.guildId);
      this.cancelAlone(player.guildId);
      await this.clearNowPlaying(player.guildId);
    });

    this.client.on('raw', (d) => void this.lavalink.sendRawData(d));
  }

  snapshot(): SessionSnapshot[] {
    const out: SessionSnapshot[] = [];
    const encode = (t: Track | { encoded?: string; requester?: unknown }): SnapshotTrack | null =>
      t.encoded ? { encoded: t.encoded, requester: (t.requester as Requester | undefined) ?? null } : null;
    for (const player of this.lavalink.players.values()) {
      if (!player.voiceChannelId) continue;
      const current = player.queue.current ? encode(player.queue.current) : null;
      const tracks = player.queue.tracks.map(encode).filter((t): t is SnapshotTrack => t !== null);
      if (!current && !tracks.length) continue;
      out.push({
        guildId: player.guildId,
        voiceChannelId: player.voiceChannelId,
        textChannelId: player.textChannelId,
        volume: player.volume,
        repeatMode: player.repeatMode,
        paused: player.paused,
        position: player.position,
        autoplay: Boolean(player.get('autoplay')),
        filter: activeFilter(player),
        current,
        tracks,
      });
    }
    return out;
  }

  saveSessions() {
    const snapshots = this.snapshot();
    this.store.saveSessions(snapshots);
    return snapshots.length;
  }

  private async restore() {
    const sessions = this.store.takeSessions(SESSION_MAX_AGE_MS);
    const restoredGuilds = new Set<string>();
    for (const s of sessions) {
      try {
        const guild = this.client.guilds.cache.get(s.guildId);
        const channel = guild?.channels.cache.get(s.voiceChannelId);
        if (!guild || !channel?.isVoiceBased()) continue;
        const player = await this.join(guild, s.voiceChannelId, s.textChannelId);
        const all = [s.current, ...s.tracks].filter((t): t is SnapshotTrack => t !== null);
        const decoded = await player.node.decode.multipleTracks(all.map((t) => t.encoded), undefined);
        decoded.forEach((t, idx) => (t.requester = all[idx]?.requester ?? this.botRequester()));
        await player.setVolume(s.volume);
        await player.setRepeatMode(s.repeatMode);
        player.set('autoplay', s.autoplay);
        await player.queue.add(decoded);
        await player.play({ position: s.current ? s.position : 0, paused: s.paused });
        if (s.filter) await applyFilter(player, s.filter).catch(() => undefined);
        restoredGuilds.add(s.guildId);
        this.log.info({ guildId: s.guildId, tracks: decoded.length }, 'restored session');
      } catch (err) {
        this.log.warn({ err, guildId: s.guildId }, 'could not restore session');
      }
    }

    for (const settings of this.store.stayGuilds()) {
      if (restoredGuilds.has(settings.guildId) || !settings.stayVoiceId) continue;
      const guild = this.client.guilds.cache.get(settings.guildId);
      const channel = guild?.channels.cache.get(settings.stayVoiceId);
      if (!guild || !channel || (channel.type !== ChannelType.GuildVoice && channel.type !== ChannelType.GuildStageVoice)) continue;
      await this.join(guild, settings.stayVoiceId, settings.stayTextId).catch((err) =>
        this.log.warn({ err, guildId: settings.guildId }, 'could not rejoin 24/7 channel'),
      );
    }
  }
}

export function shuffled<T>(items: T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}
