import { type APIMessage, MessageType } from 'discord.js';
import { describe, expect, it } from 'vitest';
import { discordToHtml, EXPORT_FORMATS, type ExportFormat, exportFilename, parseMessageRef, renderExport, toExported } from '../src/core/export.ts';
import { moderationModule } from '../src/modules/moderation/index.ts';
import { collectMessages } from '../src/services/export.ts';
import { CH } from './helpers.ts';

const BASE = 1_000_000_000_000_000_000n;
const id = (n: number) => String(BASE + BigInt(n));
const names = { role: (x: string) => (x === '11' ? 'Mods' : undefined), channel: (x: string) => (x === '22' ? 'rules' : undefined) };
const meta = { server: 'A & B', channel: 'general', channelId: CH, exportedAt: '2026-11-06T12:00:00.000Z' };

function msg(over: Record<string, unknown> = {}): APIMessage {
  return {
    id: id(1),
    type: MessageType.Default,
    channel_id: CH,
    timestamp: '2026-11-06T10:00:00.000000+00:00',
    edited_timestamp: null,
    author: { id: '5', username: 'sam', global_name: 'Sam', avatar: null, discriminator: '0' },
    content: 'hello',
    mentions: [],
    attachments: [],
    embeds: [],
    pinned: false,
    ...over,
  } as unknown as APIMessage;
}
const render = (format: ExportFormat, ...raw: APIMessage[]) => renderExport(format, raw.map((m) => toExported(m, names)), meta);

function history(count: number) {
  const all = Array.from({ length: count }, (_, n) => ({ id: id(n + 1) }));
  const calls: string[] = [];
  return {
    calls,
    port: {
      async fetchPage(after: string) {
        calls.push(after);
        return all.filter((m) => BigInt(m.id) > BigInt(after)).slice(0, 100).reverse();
      },
    },
  };
}

describe('collecting messages', () => {
  it('reads the whole channel, oldest first', async () => {
    const h = history(250);
    const r = await collectMessages({ port: h.port, from: null, to: id(9999) });
    expect(r.outcome).toBe('complete');
    expect(r.messages.map((m) => m.id)).toEqual(Array.from({ length: 250 }, (_, n) => id(n + 1)));
    expect(h.calls).toHaveLength(3);
  });
  it('starts at the first ID and includes it', async () => {
    const r = await collectMessages({ port: history(250).port, from: id(200), to: id(9999) });
    expect([r.messages[0]!.id, r.messages.at(-1)!.id, r.messages.length]).toEqual([id(200), id(250), 51]);
  });
  it('includes both ends of a range and reads no further', async () => {
    const h = history(1000);
    const r = await collectMessages({ port: h.port, from: id(10), to: id(20) });
    expect([r.messages[0]!.id, r.messages.at(-1)!.id, r.messages.length]).toEqual([id(10), id(20), 11]);
    expect(h.calls).toHaveLength(1);
  });
  it('handles an empty channel and a page that is exactly full', async () => {
    expect((await collectMessages({ port: history(0).port, from: null, to: id(9) })).messages).toEqual([]);
    expect((await collectMessages({ port: history(100).port, from: null, to: id(999) })).messages).toHaveLength(100);
  });
  it('stops when cancelled, and keeps what it has when time runs out', async () => {
    let stop = false;
    const onProgress = async () => {
      stop = true;
    };
    expect((await collectMessages({ port: history(500).port, from: null, to: id(999), isCancelled: () => stop, onProgress })).outcome).toBe('cancelled');
    stop = false;
    const r = await collectMessages({ port: history(500).port, from: null, to: id(999), isTimedOut: () => stop, onProgress });
    expect([r.outcome, r.messages.length]).toEqual(['timeout', 100]);
  });
});

describe('message references', () => {
  it('accepts IDs, copied ID pairs and links', () => {
    expect(parseMessageRef(` ${id(1)} `, CH)).toBe(id(1));
    expect(parseMessageRef(`${CH}-${id(1)}`, CH)).toBe(id(1));
    expect(parseMessageRef(`https://discord.com/channels/1/${CH}/${id(1)}`, CH)).toBe(id(1));
    expect(parseMessageRef(`https://ptb.discord.com/channels/1/${CH}/${id(1)}`, CH)).toBe(id(1));
  });
  it('refuses nonsense and messages from another channel', () => {
    expect(() => parseMessageRef('latest', CH)).toThrow(/isn’t a message ID/);
    expect(() => parseMessageRef(`https://discord.com/channels/1/${id(7)}/${id(1)}`, CH)).toThrow(/not in the channel/);
  });
});

describe('reading a message', () => {
  it('makes mentions readable and keeps the raw content', () => {
    const content = '<@5> <@!6> <@&11> <#22> <:wave:123> <t:0:R> </help:9>';
    const m = toExported(msg({ content, mentions: [{ id: '5', username: 'sam', global_name: 'Sam' }] }), names);
    expect(m.content).toBe(content);
    expect(m.text).toBe('@Sam @6 @Mods #rules :wave: 1970-01-01 00:00:00 UTC /help');
  });
  it('covers system messages, forwards, polls, component text and thread starters', () => {
    expect(toExported(msg({ type: MessageType.UserJoin, content: '' }), names).system).toBe('joined the server');
    expect(toExported(msg({ content: '', message_snapshots: [{ message: { content: 'news', attachments: [], embeds: [] } }] }), names).text).toBe('[Forwarded] news');
    expect(toExported(msg({ content: '', poll: { question: { text: 'Tea?' }, answers: [{ poll_media: { text: 'Yes' } }] } }), names).text).toBe('[Poll] Tea?\n- Yes');
    expect(toExported(msg({ content: '', components: [{ type: 17, components: [{ type: 10, content: 'card' }] }] }), names).text).toBe('card');
    expect(toExported(msg({ type: MessageType.ThreadStarterMessage, content: '', referenced_message: msg({ content: 'first' }) }), names).text).toBe('first');
  });
});

describe('formats', () => {
  const rich = msg({
    type: MessageType.Reply,
    content: 'two\nlines, "quoted"',
    message_reference: { message_id: id(0) },
    referenced_message: msg({ author: { id: '6', username: 'alex', global_name: null } }),
    attachments: [{ id: '1', filename: 'a.png', url: 'https://cdn.example/a.png?x=1&y=2', size: 3, content_type: 'image/png' }],
    embeds: [{ type: 'rich', title: 'Card', description: 'body' }, { type: 'link', title: 'Preview' }],
    reactions: [{ emoji: { id: null, name: '👍' }, count: 2 }],
  });

  it.each(Object.keys(EXPORT_FORMATS) as ExportFormat[])('%s carries the text, author, attachment, embed and reaction', (format) => {
    const out = render(format, rich);
    for (const s of ['lines', 'Sam', 'https://cdn.example/a.png', 'Card', '👍']) expect(out).toContain(s);
    expect(out).not.toContain('Preview');
  });
  it('writes JSON and JSON Lines that parse', () => {
    expect(JSON.parse(render('json', rich, msg()))).toMatchObject({ channel: 'general', count: 2, messages: [{ replyTo: { author: 'alex' } }, { content: 'hello' }] });
    expect(render('jsonl', rich, msg()).trimEnd().split('\n').map((l) => JSON.parse(l).content)).toEqual(['two\nlines, "quoted"', 'hello']);
  });
  it('quotes CSV and defuses formulas', () => {
    expect(render('csv', rich)).toContain('"two\nlines, ""quoted"""');
    expect(render('csv', msg({ content: '=HYPERLINK("x")' }))).toContain(`"'=HYPERLINK(""x"")"`);
  });
  it('escapes HTML everywhere a user controls text', () => {
    const evil = '<img src=x onerror=alert(1)>"\'';
    const out = render('html', msg({ content: `${evil} \`${evil}\` [${evil}](https://e.example/)`, author: { id: '5', username: evil, global_name: evil }, attachments: [{ filename: evil, url: 'javascript:alert(1)', size: 1 }], embeds: [{ type: 'rich', title: evil, url: 'javascript:alert(1)', description: evil }] }));
    expect(out).not.toContain('<img src=x');
    expect(out).not.toContain('href="javascript');
  });
  it('escapes XML and drops characters XML forbids', () => {
    const out = render('xml', msg({ content: 'a <b> & \u0007c' }));
    expect(out).toContain('<text>a &#60;b&#62; &#38; c</text>');
    expect(out).toContain('server="A &#38; B"');
  });
  it('turns Discord Markdown into HTML without touching code or links', () => {
    expect(discordToHtml('**b** *i* __u__ ~~s~~')).toBe('<strong>b</strong> <em>i</em> <u>u</u> <s>s</s>');
    expect(discordToHtml('`**x**`')).toBe('<code>**x**</code>');
    expect(discordToHtml('```ts\nlet a_b_c;\n```')).toBe('<pre>let a_b_c;</pre>');
    expect(discordToHtml('see https://e.example/a_b_c.')).toBe('see <a href="https://e.example/a_b_c" rel="noopener noreferrer">https://e.example/a_b_c</a>.');
    expect(discordToHtml('[`x`](https://e.example/)')).toContain('<code>x</code></a>');
  });
  it('names the file after the channel and date', () => {
    expect(exportFilename({ ...meta, channel: '💬 general/chat' }, 'md')).toBe('general-chat-2026-11-06.md');
    expect(exportFilename({ ...meta, channel: '🎉' }, 'txt')).toBe('channel-2026-11-06.txt');
  });
});

it('registers /exportmessages with only channel and format required', () => {
  const data = moderationModule.commands!.find((c) => c.data.name === 'exportmessages')!.data as { options: Array<{ name: string; required?: boolean }> };
  expect(data.options.map((o) => [o.name, Boolean(o.required)])).toEqual([['channel', true], ['format', true], ['from', false], ['to', false]]);
});
