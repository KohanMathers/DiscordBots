import { EmbedBuilder, MessageFlags, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';
import { formatDuration } from '../../music/format.ts';
import { UserError } from '../../music/service.ts';
import { MAX_VOLUME } from '../actions.ts';
import { info } from '../replies.ts';
import { COLORS } from '../views.ts';
import type { Category, Command } from './types.ts';

const CATEGORY_ORDER: Category[] = ['Music', 'Queue', 'Effects', 'Playlists', 'Settings', 'Info'];
const CATEGORY_ICONS: Record<Category, string> = { Music: '🎵', Queue: '📜', Effects: '🎛️', Playlists: '📁', Settings: '⚙️', Info: 'ℹ️' };

export function helpCommand(all: () => Command[]): Command {
  return {
    category: 'Info',
    data: new SlashCommandBuilder().setName('help').setDescription('Every command, explained').toJSON(),
    async execute(i) {
      const embed = new EmbedBuilder()
        .setColor(COLORS.brand)
        .setTitle('🎶 Jukebox')
        .setDescription(
          'Join a voice channel and use `/play` with a song name or a link from YouTube, Spotify, SoundCloud, Deezer, Apple Music, Bandcamp or Twitch. Everything is free.',
        );
      for (const category of CATEGORY_ORDER) {
        const lines = all()
          .filter((c) => c.category === category)
          .map((c) => `\`/${c.data.name}\` ${c.data.description}`);
        if (lines.length) embed.addFields({ name: `${CATEGORY_ICONS[category]} ${category}`, value: lines.join('\n').slice(0, 1024) });
      }
      embed.setFooter({ text: 'When a DJ role is set, controls need that role. Anyone can still /play, and voting with /skip works for everyone.' });
      await i.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
    },
  };
}

export const pingCommand: Command = {
  category: 'Info',
  data: new SlashCommandBuilder().setName('ping').setDescription('Check the bot is alive').toJSON(),
  async execute(i, ctx) {
    const node = ctx.music.lavalink.nodeManager.nodes.get('main');
    const lavalink = node?.connected ? `${node.heartBeatPing >= 0 ? `${Math.round(node.heartBeatPing)} ms` : 'connected'}` : 'offline';
    await i.reply({
      embeds: [new EmbedBuilder().setColor(COLORS.brand).setDescription(`🏓 Gateway **${ctx.client.ws.ping} ms** • Music server **${lavalink}**`)],
    });
  },
};

export const statsCommand: Command = {
  category: 'Info',
  data: new SlashCommandBuilder().setName('stats').setDescription('Bot and music server stats').toJSON(),
  async execute(i, ctx) {
    const players = [...ctx.music.lavalink.players.values()];
    const playing = players.filter((p) => p.playing).length;
    const node = ctx.music.lavalink.nodeManager.nodes.get('main');
    const s = node?.stats;
    const mb = (n: number) => `${Math.round(n / 1024 / 1024)} MB`;
    const embed = new EmbedBuilder()
      .setColor(COLORS.brand)
      .setTitle('Jukebox stats')
      .addFields(
        { name: 'Servers', value: String(ctx.client.guilds.cache.size), inline: true },
        { name: 'Players', value: `${playing} playing / ${players.length}`, inline: true },
        { name: 'Uptime', value: formatDuration(Date.now() - ctx.startedAt.getTime()), inline: true },
        { name: 'Bot memory', value: mb(process.memoryUsage().rss), inline: true },
        {
          name: 'Music server',
          value: node?.connected && s ? `Up ${formatDuration(s.uptime)} • ${mb(s.memory.used)} • CPU ${(s.cpu.lavalinkLoad * 100).toFixed(1)}%` : 'Offline',
          inline: true,
        },
        { name: 'Version', value: `v${ctx.version}`, inline: true },
      );
    await i.reply({ embeds: [embed] });
  },
};

export const settingsCommand: Command = {
  category: 'Settings',
  data: new SlashCommandBuilder()
    .setName('settings')
    .setDescription('Server settings for the music bot')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((s) => s.setName('view').setDescription('Show the current settings'))
    .addSubcommand((s) =>
      s
        .setName('djrole')
        .setDescription('Only this role can control playback (leave empty to let everyone)')
        .addRoleOption((o) => o.setName('role').setDescription('The DJ role')),
    )
    .addSubcommand((s) =>
      s
        .setName('volume')
        .setDescription('The volume new sessions start at')
        .addIntegerOption((o) => o.setName('level').setDescription(`0-${MAX_VOLUME}`).setMinValue(0).setMaxValue(MAX_VOLUME).setRequired(true)),
    )
    .addSubcommand((s) =>
      s
        .setName('announce')
        .setDescription('Post a "Now playing" message with controls for each song')
        .addBooleanOption((o) => o.setName('enabled').setDescription('On or off').setRequired(true)),
    )
    .toJSON(),
  async execute(i, ctx) {
    const sub = i.options.getSubcommand();
    const guildId = i.guildId;
    if (sub === 'djrole') {
      const role = i.options.getRole('role');
      if (role?.id === i.guild.id) throw new UserError('Pick a real role, not @everyone. Leave it empty to let everyone control the music.');
      ctx.store.updateSettings(guildId, { djRoleId: role?.id ?? null });
      return info(i, role ? `🎧 Only <@&${role.id}> (and Manage Server) can control playback now.` : '🎧 Everyone can control playback now.');
    }
    if (sub === 'volume') {
      const level = i.options.getInteger('level', true);
      ctx.store.updateSettings(guildId, { defaultVolume: level });
      return info(i, `🔊 New sessions will start at **${level}%**.`);
    }
    if (sub === 'announce') {
      const enabled = i.options.getBoolean('enabled', true);
      ctx.store.updateSettings(guildId, { announce: enabled });
      return info(i, enabled ? '📣 I\'ll post a message for each song.' : '🔕 No more now playing messages.');
    }
    const s = ctx.store.settings(guildId);
    const embed = new EmbedBuilder()
      .setColor(COLORS.brand)
      .setTitle('Settings')
      .addFields(
        { name: 'DJ role', value: s.djRoleId ? `<@&${s.djRoleId}>` : 'None (everyone)', inline: true },
        { name: 'Default volume', value: `${s.defaultVolume}%`, inline: true },
        { name: 'Now playing messages', value: s.announce ? 'On' : 'Off', inline: true },
        { name: 'Autoplay', value: s.autoplay ? 'On' : 'Off', inline: true },
        { name: '24/7', value: s.stay ? `On${s.stayVoiceId ? ` (<#${s.stayVoiceId}>)` : ''}` : 'Off', inline: true },
      );
    await i.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
  },
};
