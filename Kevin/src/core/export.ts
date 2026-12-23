import { type APIEmbed, type APIMessage, MessageType } from 'discord.js';
import { UserError } from './errors.ts';

export const EXPORT_FORMATS = {
  txt: 'Plain text (.txt)',
  md: 'Markdown (.md)',
  html: 'Web page (.html)',
  json: 'JSON (.json)',
  jsonl: 'JSON Lines, one message per line (.jsonl)',
  csv: 'Spreadsheet (.csv)',
  xml: 'XML (.xml)',
} as const;

export type ExportFormat = keyof typeof EXPORT_FORMATS;

export const isExportFormat = (s: string): s is ExportFormat => Object.hasOwn(EXPORT_FORMATS, s);

export interface ExportedMessage {
  id: string;
  timestamp: string;
  editedAt: string | null;
  author: { id: string; username: string; name: string; bot: boolean; avatarUrl: string | null };
  system: string | null;
  content: string;
  text: string;
  replyTo: { id: string; author: string | null } | null;
  attachments: Array<{ name: string; url: string; size: number; contentType: string | null }>;
  embeds: Array<{ title: string | null; url: string | null; text: string }>;
  stickers: string[];
  reactions: Array<{ emoji: string; count: number }>;
  pinned: boolean;
}

export interface ExportMeta {
  server: string;
  channel: string;
  channelId: string;
  exportedAt: string;
}

export interface NameLookup {
  role(id: string): string | undefined;
  channel(id: string): string | undefined;
}

export function parseMessageRef(raw: string, channelId: string): string {
  const s = raw.trim();
  if (/^\d{15,20}$/.test(s)) return s;
  const m = s.match(/^(\d{15,20})-(\d{15,20})$/) ?? s.match(/^https:\/\/(?:\w+\.)?discord(?:app)?\.com\/channels\/\d+\/(\d{15,20})\/(\d{15,20})\/?$/);
  if (!m) throw new UserError(`\`${s.slice(0, 100).replaceAll('`', '')}\` isn’t a message ID or link. Right-click a message and choose **Copy Message ID** or **Copy Message Link**`);
  if (m[1] !== channelId) throw new UserError(`That message is in <#${m[1]}>, not in the channel you’re exporting`);
  return m[2]!;
}

export const compareIds = (a: string, b: string): number => (BigInt(a) < BigInt(b) ? -1 : BigInt(a) > BigInt(b) ? 1 : 0);

const SYSTEM_TEXT: Partial<Record<MessageType, string>> = {
  [MessageType.RecipientAdd]: 'added someone to the thread',
  [MessageType.RecipientRemove]: 'removed someone from the thread',
  [MessageType.ChannelNameChange]: 'renamed the channel',
  [MessageType.ChannelPinnedMessage]: 'pinned a message',
  [MessageType.UserJoin]: 'joined the server',
  [MessageType.GuildBoost]: 'boosted the server',
  [MessageType.GuildBoostTier1]: 'boosted the server to level 1',
  [MessageType.GuildBoostTier2]: 'boosted the server to level 2',
  [MessageType.GuildBoostTier3]: 'boosted the server to level 3',
  [MessageType.ChannelFollowAdd]: 'followed a channel',
  [MessageType.ThreadCreated]: 'started a thread',
  [MessageType.PollResult]: 'closed a poll',
};
const ORDINARY = new Set<MessageType>([MessageType.Default, MessageType.Reply, MessageType.ChatInputCommand, MessageType.ContextMenuCommand, MessageType.ThreadStarterMessage]);

const displayName = (u: { username: string; global_name?: string | null }) => u.global_name ?? u.username;

function resolveMentions(text: string, m: Pick<APIMessage, 'mentions'>, names: NameLookup): string {
  return text
    .replace(/<@!?(\d+)>/g, (_, id: string) => {
      const u = m.mentions?.find((x) => x.id === id);
      return `@${u ? displayName(u) : id}`;
    })
    .replace(/<@&(\d+)>/g, (_, id: string) => `@${names.role(id) ?? id}`)
    .replace(/<#(\d+)>/g, (_, id: string) => `#${names.channel(id) ?? id}`)
    .replace(/<a?:(\w+):\d+>/g, ':$1:')
    .replace(/<\/([^:>]+):\d+>/g, '/$1')
    .replace(/<t:(-?\d+)(?::\w)?>/g, (raw, s: string) => {
      const d = new Date(Number(s) * 1000);
      return Number.isNaN(d.getTime()) ? raw : stamp(d.toISOString());
    });
}

function componentText(components: readonly unknown[] | undefined): string[] {
  return (components ?? []).flatMap((c) => {
    const x = c as { type: number; content?: string; components?: unknown[] };
    return [...(x.type === 10 && x.content ? [x.content] : []), ...componentText(x.components)];
  });
}

const embedText = (e: APIEmbed) =>
  [e.author?.name, e.description, ...(e.fields ?? []).map((f) => `${f.name}: ${f.value}`), e.image?.url, e.footer?.text].filter(Boolean).join('\n');

export function toExported(raw: APIMessage, names: NameLookup): ExportedMessage {
  const m = raw.type === MessageType.ThreadStarterMessage && raw.referenced_message ? raw.referenced_message : raw;
  const forwarded = (m.message_snapshots ?? []).map((s) => s.message);
  const readable = (s: string) => resolveMentions(s, m, names);
  const parts = [
    m.content,
    ...componentText(m.components),
    ...forwarded.map((f) => `[Forwarded] ${f.content}`.trimEnd()),
    ...(m.poll ? [`[Poll] ${m.poll.question.text ?? ''}`, ...m.poll.answers.map((a) => `- ${a.poll_media.text ?? ''}`)] : []),
  ];
  return {
    id: m.id,
    timestamp: new Date(m.timestamp).toISOString(),
    editedAt: m.edited_timestamp ? new Date(m.edited_timestamp).toISOString() : null,
    author: {
      id: m.author.id,
      username: m.author.username,
      name: displayName(m.author),
      bot: Boolean(m.author.bot || m.webhook_id),
      avatarUrl: m.author.avatar ? `https://cdn.discordapp.com/avatars/${m.author.id}/${m.author.avatar}.png?size=64` : null,
    },
    system: ORDINARY.has(m.type) ? null : (SYSTEM_TEXT[m.type] ?? `system message (type ${m.type})`),
    content: m.content,
    text: readable(parts.filter(Boolean).join('\n')),
    replyTo: m.type === MessageType.Reply && m.message_reference?.message_id ? { id: m.message_reference.message_id, author: m.referenced_message ? displayName(m.referenced_message.author) : null } : null,
    attachments: [...m.attachments, ...forwarded.flatMap((f) => f.attachments)].map((a) => ({ name: a.filename, url: a.url, size: a.size, contentType: a.content_type ?? null })),
    embeds: [...m.embeds, ...forwarded.flatMap((f) => f.embeds)]
      .filter((e) => (e.type as string | undefined) === 'rich')
      .map((e) => ({ title: e.title ? readable(e.title) : null, url: e.url ?? null, text: readable(embedText(e)) })),
    stickers: (m.sticker_items ?? []).map((s) => s.name),
    reactions: (m.reactions ?? []).map((r) => ({ emoji: r.emoji.id ? `:${r.emoji.name ?? r.emoji.id}:` : (r.emoji.name ?? '?'), count: r.count })),
    pinned: m.pinned,
  };
}

const stamp = (iso: string) => `${iso.slice(0, 19).replace('T', ' ')} UTC`;
const who = (m: ExportedMessage) => `${m.author.name === m.author.username ? m.author.name : `${m.author.name} (@${m.author.username})`}${m.author.bot ? ' [bot]' : ''}`;
const flags = (m: ExportedMessage) => [m.editedAt ? 'edited' : '', m.pinned ? 'pinned' : ''].filter(Boolean);
const replyLabel = (m: ExportedMessage) => (m.replyTo ? `replying to ${m.replyTo.author ?? 'a deleted message'}` : '');
const reactionText = (m: ExportedMessage) => m.reactions.map((r) => `${r.emoji} ${r.count}`).join('  ');
const heading = (meta: ExportMeta) => `#${meta.channel} in ${meta.server}`;
const summary = (messages: ExportedMessage[], meta: ExportMeta) => `${messages.length} message${messages.length === 1 ? '' : 's'}, exported ${stamp(meta.exportedAt)}`;

function toTxt(messages: ExportedMessage[], meta: ExportMeta): string {
  const blocks = messages.map((m) => {
    const notes = [replyLabel(m), ...flags(m)].filter(Boolean);
    const body = [
      m.text,
      ...m.embeds.map((e) => `[Embed] ${[e.title, e.url, e.text].filter(Boolean).join('\n')}`),
      ...m.attachments.map((a) => `[Attachment] ${a.name}: ${a.url}`),
      ...m.stickers.map((s) => `[Sticker] ${s}`),
      m.reactions.length ? `[Reactions] ${reactionText(m)}` : '',
    ].filter(Boolean);
    const head = `[${stamp(m.timestamp)}] ${who(m)}${m.system ? ` ${m.system}` : ''}${notes.length ? ` (${notes.join(', ')})` : ''}`;
    return body.length ? `${head}:\n${body.join('\n').replace(/^/gm, '  ')}` : head;
  });
  return `${heading(meta)}\n${summary(messages, meta)}\n\n${blocks.join('\n\n')}\n`;
}

const mdEscape = (s: string) => s.replace(/[\\`*_[\]<>#~|]/g, '\\$&');

function toMd(messages: ExportedMessage[], meta: ExportMeta): string {
  const blocks = messages.map((m) => {
    const notes = [replyLabel(m), ...flags(m)].filter(Boolean).map(mdEscape);
    const body = [
      m.text,
      ...m.embeds.map((e) => [e.title ? `**${mdEscape(e.title)}**` : '', e.url ? `<${e.url}>` : '', e.text].filter(Boolean).join('\n')),
      m.attachments.map((a) => `- 📎 [${mdEscape(a.name)}](<${a.url}>)`).join('\n'),
      m.stickers.map((s) => `- Sticker: ${mdEscape(s)}`).join('\n'),
      m.reactions.length ? reactionText(m) : '',
    ].filter(Boolean);
    const head = `**${mdEscape(who(m))}**${m.system ? ` *${m.system}*` : ''} · ${[stamp(m.timestamp), ...notes].join(' · ')}`;
    return body.length ? `${head}\n\n${body.join('\n\n').replace(/^/gm, '> ')}` : head;
  });
  return `# ${mdEscape(heading(meta))}\n\n${summary(messages, meta)}\n\n${blocks.join('\n\n')}\n`;
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const link = (url: string, label: string) => (/^https?:\/\//i.test(url) ? `<a href="${escapeHtml(url)}" rel="noopener noreferrer">${escapeHtml(label)}</a>` : escapeHtml(label));

export function discordToHtml(text: string): string {
  const held: string[] = [];
  const hold = (html: string) => `\uE000${held.push(html) - 1}\uE001`;
  const protectedText = text
    .replace(/[\uE000\uE001]/g, '')
    .replace(/```(?:[\w+-]+\n)?\n?([\s\S]+?)```/g, (_, code: string) => hold(`<pre>${escapeHtml(code.trimEnd())}</pre>`))
    .replace(/`([^`\n]+)`/g, (_, code: string) => hold(`<code>${escapeHtml(code)}</code>`))
    .replace(/\[([^\]\n]+)\]\(<?(https?:\/\/[^\s<>)]+)>?\)/g, (_, label: string, url: string) => hold(link(url, label)))
    .replace(/<?(https?:\/\/[^\s<>\uE000]*[^\s<>\uE000.,;:!?)'"*~|])>?/g, (_, url: string) => hold(link(url, url)));
  let html = escapeHtml(protectedText)
    .replace(/\*\*(.+?)\*\*/gs, '<strong>$1</strong>')
    .replace(/__(.+?)__/gs, '<u>$1</u>')
    .replace(/~~(.+?)~~/gs, '<s>$1</s>')
    .replace(/\|\|(.+?)\|\|/gs, '<details><summary>Spoiler</summary>$1</details>')
    .replace(/\*([^\s*][^*\n]*)\*/g, '<em>$1</em>')
    .replace(/(?<![\w])_([^\s_][^_\n]*)_(?![\w])/g, '<em>$1</em>');
  while (/\uE000\d+\uE001/.test(html)) html = html.replace(/\uE000(\d+)\uE001/g, (_, n: string) => held[Number(n)]!);
  return html;
}

const CSS = `:root{color-scheme:light dark}body{font:16px/1.45 system-ui,sans-serif;max-width:52rem;margin:2rem auto;padding:0 1rem;background:light-dark(#fff,#1e1f22);color:light-dark(#222,#dcdde1)}
h1{font-size:1.4rem;margin:0}.meta,time,.note{color:light-dark(#666,#999);font-size:.8rem}article{display:grid;grid-template-columns:2.5rem 1fr;gap:.75rem;margin:1.1rem 0}
article>div{min-width:0}.avatar{width:2.5rem;height:2.5rem;border-radius:50%;background:#5865f2}.text{white-space:pre-wrap;overflow-wrap:anywhere}.reply{font-size:.8rem}
pre,code{background:light-dark(#f0f0f3,#2b2d31);border-radius:4px;font-size:.9em}code{padding:.1em .3em}pre{padding:.6rem;margin:.3rem 0;white-space:pre-wrap}
.embed{border-left:4px solid #5865f2;padding:.4rem .8rem;margin:.4rem 0;background:light-dark(#f5f5f7,#2b2d31)}.file img{display:block;max-width:min(100%,25rem);max-height:20rem}details{display:inline}a{color:light-dark(#0b5cad,#6cb2ff)}`;

function toHtml(messages: ExportedMessage[], meta: ExportMeta): string {
  const ids = new Set(messages.map((m) => m.id));
  const articles = messages.map((m) => {
    const reply = m.replyTo ? `<div class="reply">↪ ${ids.has(m.replyTo.id) ? `<a href="#m${m.replyTo.id}">${escapeHtml(replyLabel(m))}</a>` : escapeHtml(replyLabel(m))}</div>` : '';
    const files = m.attachments.map((a) => `<div class="file">📎 ${link(a.url, a.name)}${a.contentType?.startsWith('image/') && /^https:/.test(a.url) ? `<img loading="lazy" src="${escapeHtml(a.url)}" alt="${escapeHtml(a.name)}">` : ''}</div>`);
    const embeds = m.embeds.map((e) => `<div class="embed text">${e.title ? `<strong>${e.url ? link(e.url, e.title) : escapeHtml(e.title)}</strong>\n` : ''}${discordToHtml(e.text)}</div>`);
    return [
      `<article id="m${m.id}">${m.author.avatarUrl ? `<img class="avatar" loading="lazy" src="${escapeHtml(m.author.avatarUrl)}" alt="">` : '<span class="avatar"></span>'}<div>${reply}`,
      `<strong>${escapeHtml(who(m))}</strong>${m.system ? ` <em>${escapeHtml(m.system)}</em>` : ''} <time datetime="${m.timestamp}">${stamp(m.timestamp)}</time>${flags(m).map((f) => ` <span class="note">${f}</span>`).join('')}`,
      m.text ? `<div class="text">${discordToHtml(m.text)}</div>` : '',
      ...embeds,
      ...files,
      ...m.stickers.map((s) => `<div class="note">Sticker: ${escapeHtml(s)}</div>`),
      m.reactions.length ? `<div class="note">${escapeHtml(reactionText(m))}</div>` : '',
      '</div></article>',
    ]
      .filter(Boolean)
      .join('\n');
  });
  const title = escapeHtml(heading(meta));
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src https:">
<title>${title}</title>
<style>${CSS}</style>
</head>
<body>
<h1>${title}</h1>
<p class="meta">${summary(messages, meta)}</p>
${articles.join('\n')}
</body>
</html>
`;
}

function csvCell(v: string | number | boolean): string {
  const s = String(v);
  return `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replaceAll('"', '""')}"`;
}

function toCsv(messages: ExportedMessage[]): string {
  const header = ['id', 'timestamp', 'edited_at', 'author_id', 'author_username', 'author_name', 'bot', 'system', 'text', 'reply_to', 'attachments', 'embeds', 'stickers', 'reactions', 'pinned'];
  const rows = messages.map((m) => [
    m.id,
    m.timestamp,
    m.editedAt ?? '',
    m.author.id,
    m.author.username,
    m.author.name,
    m.author.bot,
    m.system ?? '',
    m.text,
    m.replyTo?.id ?? '',
    m.attachments.map((a) => a.url).join('\n'),
    m.embeds.map((e) => [e.title, e.url, e.text].filter(Boolean).join('\n')).join('\n\n'),
    m.stickers.join('\n'),
    reactionText(m),
    m.pinned,
  ]);
  return `\uFEFF${[header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

const xml = (s: string) => escapeHtml(s.toWellFormed().replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF]/g, ''));
const xmlTag = (name: string, attrs: Record<string, string | number | boolean | null>, body = '') => {
  const a = Object.entries(attrs)
    .filter(([, v]) => v !== null)
    .map(([k, v]) => ` ${k}="${xml(String(v))}"`)
    .join('');
  return body ? `<${name}${a}>${body}</${name}>` : `<${name}${a}/>`;
};

function toXml(messages: ExportedMessage[], meta: ExportMeta): string {
  const items = messages.map((m) =>
    xmlTag(
      'message',
      { id: m.id, timestamp: m.timestamp, editedAt: m.editedAt, pinned: m.pinned, system: m.system, replyTo: m.replyTo?.id ?? null },
      [
        xmlTag('author', { id: m.author.id, username: m.author.username, name: m.author.name, bot: m.author.bot }),
        m.text ? xmlTag('text', {}, xml(m.text)) : '',
        ...m.attachments.map((a) => xmlTag('attachment', { name: a.name, url: a.url, size: a.size, contentType: a.contentType })),
        ...m.embeds.map((e) => xmlTag('embed', { title: e.title, url: e.url }, xml(e.text))),
        ...m.stickers.map((s) => xmlTag('sticker', { name: s })),
        ...m.reactions.map((r) => xmlTag('reaction', { emoji: r.emoji, count: r.count })),
      ].join(''),
    ),
  );
  return `<?xml version="1.0" encoding="UTF-8"?>\n${xmlTag('export', { ...meta, count: messages.length }, `\n${items.join('\n')}\n`)}\n`;
}

export function renderExport(format: ExportFormat, messages: ExportedMessage[], meta: ExportMeta): string {
  switch (format) {
    case 'txt':
      return toTxt(messages, meta);
    case 'md':
      return toMd(messages, meta);
    case 'html':
      return toHtml(messages, meta);
    case 'json':
      return `${JSON.stringify({ ...meta, count: messages.length, messages }, null, 2)}\n`;
    case 'jsonl':
      return messages.map((m) => `${JSON.stringify(m)}\n`).join('');
    case 'csv':
      return toCsv(messages);
    case 'xml':
      return toXml(messages, meta);
  }
}

export function exportFilename(meta: ExportMeta, format: ExportFormat): string {
  const slug = meta.channel.replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'channel';
  return `${slug}-${meta.exportedAt.slice(0, 10)}.${format}`;
}
