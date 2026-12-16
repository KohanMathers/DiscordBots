import { readFileSync, statSync } from 'node:fs';
import { load, type ChoiceOption, type Host, type Output, type Program, type Session, type Value } from '@kohanmathers/carto/runtime';
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  type EmbedBuilder,
  StringSelectMenuBuilder,
  type MessageActionRowComponentBuilder,
} from 'discord.js';
import { embed } from '../../discord/replies.ts';

const UI = 'help.ui.';

export interface Screen {
  map: string;
  node: string;
  payload: Record<string, Value>;
  beats: Array<{ type: string; value: Record<string, Value> }>;
  options: ChoiceOption[];
  ended: boolean;
}

let cached: { path: string; mtimeMs: number; program: Program } | undefined;

export function loadProgram(path: string): Program | undefined {
  let mtimeMs: number;
  try {
    mtimeMs = statSync(path).mtimeMs;
  } catch {
    return undefined;
  }
  if (cached?.path !== path || cached.mtimeMs !== mtimeMs) cached = { path, mtimeMs, program: load(readFileSync(path, 'utf8')) };
  return cached.program;
}

export function startSession(program: Program, host: Host): Session {
  const root = program.ir.entries[0];
  if (!root) throw new Error('pluginhelp IR has no build entry');
  return program.start(root, { host });
}

export function pump(session: Session): Screen {
  const screen: Screen = { map: '', node: '', payload: {}, beats: [], options: [], ended: false };
  for (let guard = 0; guard < 1000; guard++) {
    const out: Output | undefined = session.pending()[0];
    if (!out) return { ...screen, ended: true };
    if (out.kind === 'node') {
      Object.assign(screen, { map: out.map, node: out.node, payload: out.payload, beats: [] });
      session.step();
    } else if (out.kind === 'beat') {
      screen.beats.push({ type: out.type, value: out.value });
      session.step();
    } else {
      if (out.kind === 'choices') screen.options = out.options;
      return screen;
    }
  }
  throw new Error('pluginhelp: page produced more than 1000 outputs without stopping');
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export interface RenderedPage {
  embeds: EmbedBuilder[];
  components: ActionRowBuilder<MessageActionRowComponentBuilder>[];
}

export function render(program: Program, screen: Screen, id: (action: string, arg?: string) => string): RenderedPage {
  const text = (v: Value | undefined): string => {
    if (v === null || v === undefined) return '';
    if (typeof v === 'object' && !Array.isArray(v) && '$text' in v) return program.render(v);
    return typeof v === 'string' ? v : program.display(v);
  };

  const p = screen.payload;
  const e = embed().setTitle(clip(text(p.title) || 'Plugin help', 256));
  const color = typeof p.color === 'string' && /^#?[0-9a-f]{6}$/i.test(p.color) ? parseInt(p.color.replace('#', ''), 16) : undefined;
  if (color !== undefined) e.setColor(color);
  if (typeof p.thumbnail === 'string') e.setThumbnail(p.thumbnail);

  const description: string[] = [];
  if (p.description) description.push(text(p.description));
  const fields: Array<{ name: string; value: string; inline: boolean }> = [];
  const links: Array<{ label: string; url: string }> = [];

  for (const { type, value: v } of screen.beats) {
    switch (type.startsWith(UI) ? type.slice(UI.length) : type) {
      case 'Para':
        description.push(text(v.text));
        break;
      case 'Tip':
        description.push(`💡 ${text(v.text)}`);
        break;
      case 'Warning':
        description.push(`⚠️ ${text(v.text)}`);
        break;
      case 'Section':
        fields.push({ name: text(v.heading), value: text(v.text), inline: v.inline === true });
        break;
      case 'Command': {
        const aliases = Array.isArray(v.aliases) && v.aliases.length ? ` · ${v.aliases.join(' · ')}` : '';
        const perm = typeof v.permission === 'string' ? `\n-# Permission: \`${v.permission}\`` : '';
        fields.push({ name: `\`${text(v.usage)}\`${aliases}`, value: `${text(v.text)}${perm}`, inline: false });
        break;
      }
      case 'Link':
        if (typeof v.url === 'string' && /^https?:\/\//.test(v.url)) links.push({ label: text(v.label), url: v.url });
        break;
      case 'Image':
        if (typeof v.url === 'string') e.setImage(v.url);
        break;
      default:
        description.push(text(v.text) || `*(unknown block ${type})*`);
    }
  }

  if (description.length) e.setDescription(clip(description.join('\n\n'), 4096));
  const shown = fields.slice(0, 25).map((f) => ({ name: clip(f.name || '​', 256), value: clip(f.value || '​', 1024), inline: f.inline }));
  if (shown.length) e.addFields(shown);
  if (fields.length > 25) e.setFooter({ text: `…and ${fields.length - 25} more not shown` });

  const rows: ActionRowBuilder<MessageActionRowComponentBuilder>[] = [];
  const linkRows = links.length ? 1 : 0;
  const optionRowBudget = 5 - 1 - linkRows;
  const opts = screen.options;
  const label = (o: ChoiceOption) => clip(text(o.payload?.label ?? o.label), 80);
  const emoji = (o: ChoiceOption) => (typeof o.payload?.emoji === 'string' ? o.payload.emoji : undefined);

  if (opts.length > optionRowBudget * 5) {
    const enabled = opts.filter((o) => o.enabled).slice(0, 25);
    const menu = new StringSelectMenuBuilder().setCustomId(id('s')).setPlaceholder('Choose…');
    for (const o of enabled) {
      const desc = text(o.payload?.description);
      menu.addOptions({ label: label(o), value: String(o.index), ...(desc ? { description: clip(desc, 100) } : {}), ...(emoji(o) ? { emoji: emoji(o)! } : {}) });
    }
    if (enabled.length) rows.push(new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(menu));
  } else {
    for (let r = 0; r * 5 < opts.length; r++) {
      const row = new ActionRowBuilder<MessageActionRowComponentBuilder>();
      for (const o of opts.slice(r * 5, r * 5 + 5)) {
        const style = o.tags.includes('primary') ? ButtonStyle.Primary : o.tags.includes('success') ? ButtonStyle.Success : o.tags.includes('danger') ? ButtonStyle.Danger : ButtonStyle.Secondary;
        const b = new ButtonBuilder().setCustomId(id('o', String(o.index))).setLabel(label(o) || '…').setStyle(style).setDisabled(!o.enabled);
        if (emoji(o)) b.setEmoji(emoji(o)!);
        row.addComponents(b);
      }
      rows.push(row);
    }
  }

  if (links.length) {
    rows.push(
      new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
        links.slice(0, 5).map((l) => new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel(clip(l.label || 'Link', 80)).setURL(l.url)),
      ),
    );
  }

  const nav = new ActionRowBuilder<MessageActionRowComponentBuilder>();
  if (screen.map !== program.ir.entries[0]) {
    nav.addComponents(
      new ButtonBuilder().setCustomId(id('e', 'back')).setLabel('Back').setEmoji('◀️').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(id('e', 'home')).setLabel('Home').setEmoji('🏠').setStyle(ButtonStyle.Secondary),
    );
  }
  nav.addComponents(new ButtonBuilder().setCustomId(id('x')).setLabel('Close').setStyle(ButtonStyle.Secondary));
  rows.push(nav);

  return { embeds: [e], components: rows };
}
