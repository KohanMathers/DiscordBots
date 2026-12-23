import { randomBytes } from 'node:crypto';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import {
  ActionRowBuilder,
  type APIMessage,
  ApplicationFlags,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  DiscordAPIError,
  type GuildTextBasedChannel,
  InteractionContextType,
  PermissionFlagsBits,
  Routes,
  SlashCommandBuilder,
} from 'discord.js';
import { UserError } from '../../core/errors.ts';
import { compareIds, EXPORT_FORMATS, type ExportMeta, exportFilename, isExportFormat, parseMessageRef, renderExport, toExported } from '../../core/export.ts';
import type { BotContext } from '../../discord/context.ts';
import { respond } from '../../discord/replies.ts';
import { targetChannel } from '../../discord/router.ts';
import { t } from '../../messages.ts';
import { collectMessages, type ExportPort } from '../../services/export.ts';
import type { CommandInteraction, CommandSpec, ComponentSpec } from '../types.ts';

const MM = PermissionFlagsBits.ManageMessages;
const EXPORTABLE = [
  ChannelType.GuildText,
  ChannelType.GuildAnnouncement,
  ChannelType.GuildVoice,
  ChannelType.GuildStageVoice,
  ChannelType.PublicThread,
  ChannelType.PrivateThread,
  ChannelType.AnnouncementThread,
] as const;
const TIME_LIMIT_MS = 12 * 60_000;
const PROGRESS_EVERY_MS = 3000;

const gz = promisify(gzip);
const runs = new Map<string, { guildId: string; cancelled: boolean }>();

function exportPort(ctx: BotContext, channelId: string): ExportPort<APIMessage> {
  return {
    async fetchPage(after) {
      return (await ctx.client.rest.get(Routes.channelMessages(channelId), { query: new URLSearchParams({ limit: '100', after }) })) as APIMessage[];
    },
  };
}

async function assertCanRead(i: CommandInteraction, channel: GuildTextBasedChannel) {
  if (channel.type !== ChannelType.PrivateThread) return;
  const member = await i.guild!.members.fetch(i.user.id);
  if (channel.permissionsFor(member).has(PermissionFlagsBits.ManageThreads)) return;
  if (!(await channel.members.fetch(i.user.id).catch(() => null))) throw new UserError('You’re not in that private thread');
}

async function assertMessageContent(ctx: BotContext) {
  const app = await ctx.client.application!.fetch();
  if (!app.flags.any([ApplicationFlags.GatewayMessageContent, ApplicationFlags.GatewayMessageContentLimited])) {
    throw new UserError('Discord hides message text from me because the **Message Content** intent is off, so the export would be blank. The bot’s owner can turn it on in the Developer Portal');
  }
}

export const exportMessages: CommandSpec = {
  replyMode: 'ephemeral',
  slow: true,
  cooldownS: 10,
  memberPermissions: [MM, PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory],
  permAction: 'export messages from that channel',
  botPermissions: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory],
  channelOption: 'channel',
  data: new SlashCommandBuilder()
    .setName('exportmessages')
    .setDescription('Save a channel’s messages to a file')
    .setContexts(InteractionContextType.Guild)
    .setDefaultMemberPermissions(MM)
    .addChannelOption((o) => o.setName('channel').setDescription('Channel or thread to export').setRequired(true).addChannelTypes(...EXPORTABLE))
    .addStringOption((o) =>
      o
        .setName('format')
        .setDescription('File format')
        .setRequired(true)
        .addChoices(...Object.entries(EXPORT_FORMATS).map(([value, name]) => ({ name, value }))),
    )
    .addStringOption((o) => o.setName('from').setDescription('First message: ID or link (default: the start of the channel)').setMaxLength(200))
    .addStringOption((o) => o.setName('to').setDescription('Last message: ID or link (default: the newest message)').setMaxLength(200))
    .toJSON(),
  async execute(i, ctx) {
    if (!i.isChatInputCommand()) return;
    const format = i.options.getString('format', true);
    if (!isExportFormat(format)) throw new UserError('I don’t know that format');
    const channel = await targetChannel(i, this);
    if (!channel.isTextBased()) throw new UserError('That channel has no messages of its own. Pick a text channel or a thread');
    const ref = (name: string) => {
      const raw = i.options.getString(name);
      return raw ? parseMessageRef(raw, channel.id) : null;
    };
    let from = ref('from');
    let to = ref('to') ?? i.id;
    if (from && i.options.getString('to') && compareIds(from, to) > 0) [from, to] = [to, from];
    await assertCanRead(i, channel);
    await assertMessageContent(ctx);

    const guildId = i.guildId!;
    if ([...runs.values()].some((r) => r.guildId === guildId)) throw new UserError('Another export is already running in this server. Try again when it finishes');
    const token = randomBytes(5).toString('hex');
    const run = { guildId, cancelled: false };
    runs.set(token, run);
    try {
      const cancelRow = new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId(`export:cancel:${token}`).setLabel('Cancel').setStyle(ButtonStyle.Danger));
      let lastUpdate = Date.now();
      const { messages: raw, outcome } = await collectMessages({
        port: exportPort(ctx, channel.id),
        from,
        to,
        isCancelled: () => run.cancelled,
        isTimedOut: () => Date.now() - i.createdTimestamp > TIME_LIMIT_MS,
        onProgress: async (n) => {
          if (run.cancelled || Date.now() - lastUpdate < PROGRESS_EVERY_MS) return;
          lastUpdate = Date.now();
          await i.editReply({ content: `📥 Exporting… ${n} messages so far`, components: [cancelRow] }).catch(() => undefined);
        },
      }).catch((err: unknown) => {
        if (err instanceof DiscordAPIError && (err.status === 403 || err.status === 404)) throw new UserError(`I can’t read messages in <#${channel.id}>`);
        throw err;
      });
      if (outcome === 'cancelled') {
        await respond(i, { content: t('export.cancelled'), components: [] });
        return;
      }
      if (!raw.length) throw new UserError(t('export.empty', { channel: `<#${channel.id}>` }));

      const guild = i.guild!;
      const names = { role: (id: string) => guild.roles.cache.get(id)?.name, channel: (id: string) => guild.channels.cache.get(id)?.name };
      const meta: ExportMeta = { server: guild.name, channel: channel.name, channelId: channel.id, exportedAt: ctx.clock.now().toISOString() };
      let file: Buffer = Buffer.from(renderExport(format, raw.map((m) => toExported(m, names)), meta));
      let name = exportFilename(meta, format);
      const compressed = file.length > i.attachmentSizeLimit;
      if (compressed) {
        file = await gz(file);
        name += '.gz';
      }
      if (file.length > i.attachmentSizeLimit) {
        throw new UserError(`That’s ${raw.length} messages, which is too big to upload here even compressed. Export it in parts with \`from\` and \`to\``);
      }

      await ctx.audit.record({ guildId, actorId: i.user.id, action: 'messages.export', target: channel.id, payload: { format, messages: raw.length, first: raw[0]!.id, last: raw.at(-1)!.id } });
      ctx.kickWorker();
      const notes = [
        outcome === 'timeout' ? `⚠️ This is only part of the range: I ran out of time. To get the rest, run it again with \`from: ${BigInt(raw.at(-1)!.id) + 1n}\`.` : '',
        compressed ? 'The file was too big to upload as it is, so it’s compressed with gzip.' : '',
        raw.some((m) => m.attachments.length) ? 'Attachments are saved as links, which Discord expires after about a day.' : '',
      ].filter(Boolean);
      await respond(i, {
        content: [t('export.done', { n: raw.length, channel: `<#${channel.id}>` }), ...notes].join('\n'),
        files: [new AttachmentBuilder(file, { name })],
        components: [],
      });
    } finally {
      runs.delete(token);
    }
  },
};

export const exportCancel: ComponentSpec = {
  prefix: 'export',
  memberPermissions: [MM],
  async handle(i, _ctx, [, token = '']) {
    if (!i.isButton()) return;
    const run = runs.get(token);
    if (!run) {
      await i.deferUpdate();
      return;
    }
    run.cancelled = true;
    await i.update({ content: '⏹️ Cancelling…', components: [] });
  },
};
