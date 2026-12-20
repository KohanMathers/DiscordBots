import { ComponentType, EmbedBuilder, MessageFlags, SlashCommandBuilder } from 'discord.js';
import { formatDuration, trackDuration, truncate } from '../../music/format.ts';
import { UserError } from '../../music/service.ts';
import type { BotContext } from '../context.ts';
import { requirePlayer, requireTrack } from '../guards.ts';
import { COLORS, pagerButtons } from '../views.ts';
import type { Command } from './types.ts';

interface Lyrics {
  title: string;
  artist: string;
  text: string;
  provider: string;
}

export function paginateLyrics(text: string, max = 1800): string[] {
  const pages: string[] = [];
  let current = '';
  for (const block of text.split(/\n{2,}/)) {
    const piece = current ? `\n\n${block}` : block;
    if ((current + piece).length <= max) {
      current += piece;
      continue;
    }
    if (current) pages.push(current);
    if (block.length <= max) {
      current = block;
      continue;
    }
    current = '';
    for (const line of block.split('\n')) {
      if ((current + '\n' + line).length > max && current) {
        pages.push(current);
        current = line;
      } else current = current ? `${current}\n${line}` : line;
    }
  }
  if (current) pages.push(current);
  return pages.length ? pages : [''];
}

export function cleanTitle(title: string): string {
  return title
    .replace(/\(.*?\)|\[.*?\]/g, '')
    .replace(/\b(ft|feat)\.?\s.*$/i, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

async function lrclib(title: string, artist?: string): Promise<Lyrics | null> {
  const params = new URLSearchParams(artist ? { track_name: title, artist_name: artist } : { q: title });
  const res = await fetch(`https://lrclib.net/api/search?${params}`, {
    headers: { 'User-Agent': 'Jukebox Discord music bot' },
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) return null;
  const results = (await res.json()) as Array<{ trackName: string; artistName: string; plainLyrics: string | null; instrumental: boolean }>;
  const hit = results.find((r) => r.plainLyrics) ?? results.find((r) => r.instrumental);
  if (!hit) return null;
  return { title: hit.trackName, artist: hit.artistName, text: hit.plainLyrics ?? '*(Instrumental)*', provider: 'LRCLIB' };
}

async function findLyrics(ctx: BotContext, guildId: string, query: string | null): Promise<Lyrics | null> {
  if (query) return lrclib(query);

  const player = requirePlayer(ctx, guildId);
  const track = requireTrack(player);
  try {
    const res = await player.getCurrentLyrics();
    const text = res?.text ?? res?.lines?.map((l) => l.line).join('\n');
    if (text?.trim()) return { title: track.info.title, artist: track.info.author, text, provider: res?.provider || res?.sourceName || 'Lavalink' };
  } catch {
    // The lyrics plugin may not be installed so fall back to LRCLIB
  }
  const artist = track.info.author.replace(/\s*-\s*Topic$/i, '');
  return (await lrclib(cleanTitle(track.info.title), artist)) ?? (await lrclib(`${artist} ${cleanTitle(track.info.title)}`));
}

export const lyricsCommand: Command = {
  category: 'Music',
  data: new SlashCommandBuilder()
    .setName('lyrics')
    .setDescription('Show lyrics for the current song, or search for a song')
    .addStringOption((o) => o.setName('query').setDescription('Song to look up (default: what is playing)'))
    .toJSON(),
  async execute(i, ctx) {
    const query = i.options.getString('query');
    if (!query) requireTrack(requirePlayer(ctx, i.guildId));
    await i.deferReply();
    const lyrics = await findLyrics(ctx, i.guildId, query);
    if (!lyrics) throw new UserError("Couldn't find lyrics for that song.");

    const pages = paginateLyrics(lyrics.text.replace(/^(\s*♪\s*\n)+/, '').trim());
    let page = 1;
    const render = () =>
      new EmbedBuilder()
        .setColor(COLORS.brand)
        .setTitle(truncate(`${lyrics.title} - ${lyrics.artist}`, 250))
        .setDescription(pages[page - 1]!)
        .setFooter({ text: `Lyrics from ${lyrics.provider}${pages.length > 1 ? ` • Page ${page}/${pages.length}` : ''}` });
    const message = await i.editReply({ embeds: [render()], components: pages.length > 1 ? [pagerButtons('lyrics', page, pages.length)] : [] });
    if (pages.length <= 1) return;

    const collector = message.createMessageComponentCollector({ componentType: ComponentType.Button, time: 300_000 });
    collector.on('collect', async (b) => {
      if (b.user.id !== i.user.id) {
        await b.reply({ content: 'Run `/lyrics` to get your own copy.', flags: MessageFlags.Ephemeral }).catch(() => undefined);
        return;
      }
      const action = b.customId.split(':')[1];
      page = action === 'first' ? 1 : action === 'prev' ? page - 1 : action === 'next' ? page + 1 : action === 'last' ? pages.length : page;
      page = Math.min(Math.max(1, page), pages.length);
      await b.update({ embeds: [render()], components: [pagerButtons('lyrics', page, pages.length)] }).catch(() => undefined);
    });
    collector.on('end', () => void i.editReply({ components: [] }).catch(() => undefined));
  },
};

export const grabCommand: Command = {
  category: 'Music',
  data: new SlashCommandBuilder().setName('grab').setDescription('DM yourself the song that is playing').toJSON(),
  async execute(i, ctx) {
    const player = requirePlayer(ctx, i.guildId);
    const track = requireTrack(player);
    const embed = new EmbedBuilder()
      .setColor(COLORS.brand)
      .setAuthor({ name: `Saved from ${i.guild.name}` })
      .setTitle(truncate(track.info.title, 250))
      .setDescription(`by **${truncate(track.info.author, 100)}** • \`${trackDuration(track)}\`\nYou grabbed it at \`${formatDuration(player.position)}\``);
    if (track.info.uri) embed.setURL(track.info.uri);
    if (track.info.artworkUrl) embed.setThumbnail(track.info.artworkUrl);
    try {
      await i.user.send({ embeds: [embed] });
    } catch {
      throw new UserError("I couldn't DM you. Check that you allow DMs from server members.");
    }
    await i.reply({ content: '📬 Sent it to your DMs.', flags: MessageFlags.Ephemeral });
  },
};
