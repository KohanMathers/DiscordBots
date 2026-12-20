import { randomBytes } from 'node:crypto';
import { type EmbedBuilder, type RepliableInteraction, MessageFlags } from 'discord.js';
import type { Logger } from 'pino';
import { UserError } from '../music/service.ts';
import { COLORS, simpleEmbed } from './views.ts';

export async function respond(
  i: RepliableInteraction,
  content: { content?: string; embeds?: EmbedBuilder[] },
  ephemeral = false,
): Promise<void> {
  const payload = { ...content, allowedMentions: { parse: [] } };
  if (i.deferred || i.replied) await i.editReply(payload);
  else await i.reply({ ...payload, ...(ephemeral ? { flags: MessageFlags.Ephemeral } : {}) });
}

export const ok = (i: RepliableInteraction, text: string) => respond(i, { embeds: [simpleEmbed(text)] });
export const info = (i: RepliableInteraction, text: string) => respond(i, { embeds: [simpleEmbed(text, COLORS.info)] }, true);

export async function handleError(i: RepliableInteraction, err: unknown, log: Logger, context: Record<string, unknown> = {}): Promise<void> {
  let text: string;
  if (err instanceof UserError) {
    text = err.message;
  } else {
    const ref = randomBytes(4).toString('hex');
    log.error({ err, ref, guildId: i.guildId, userId: i.user.id, ...context }, 'interaction failed');
    text = `Something went wrong on my end. If it keeps happening, give the bot owner this reference: \`${ref}\``;
  }
  const embeds = [simpleEmbed(`❌ ${text}`, COLORS.error)];
  try {
    if (i.deferred || i.replied) await i.followUp({ embeds, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
    else await i.reply({ embeds, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
  } catch (replyErr) {
    log.warn({ err: replyErr }, 'could not send error reply');
  }
}
