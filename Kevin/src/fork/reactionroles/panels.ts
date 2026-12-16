import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { z } from 'zod';
import { variant } from '../../variant.ts';

const SNOWFLAKE = /^\d{17,20}$/;
const CUSTOM_EMOJI = /^<(a?):(\w+):(\d{17,20})>$/;
export const MAX_ROLES_PER_PANEL = 20;

const roleSchema = z.object({
  emoji: z.string().trim().min(1),
  id: z.string().regex(SNOWFLAKE, 'role id must be a Discord ID (17–20 digits, in quotes)'),
});

const panelSchema = z
  .object({
    key: z.string().regex(/^[a-z0-9-]{1,32}$/, 'key: lowercase letters, digits and dashes, up to 32').optional(),
    title: z.string().trim().min(1).max(200),
    description: z.string().trim().max(1500).optional(),
    exclusive: z.boolean().default(false),
    roles: z.array(roleSchema).min(1).max(MAX_ROLES_PER_PANEL),
  })
  .superRefine((p, c) => {
    const emojis = p.roles.map((r) => emojiKey(r.emoji));
    if (new Set(emojis).size !== emojis.length) c.addIssue({ code: 'custom', message: `"${p.title}": the same emoji is used twice` });
    const ids = p.roles.map((r) => r.id);
    if (new Set(ids).size !== ids.length) c.addIssue({ code: 'custom', message: `"${p.title}": the same role is listed twice` });
  });

const fileSchema = z.object({
  kind: z.literal('reaction-roles'),
  panels: z.array(panelSchema).min(1).max(25),
});

export type PanelRole = z.infer<typeof roleSchema>;
export interface Panel {
  key: string;
  title: string;
  description?: string;
  exclusive: boolean;
  roles: PanelRole[];
}

export const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32) || 'panel';

export function parsePanels(doc: unknown): Panel[] {
  const r = fileSchema.safeParse(doc);
  if (!r.success) throw new Error(`reactionroles.yaml: ${r.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ')}`);
  const panels = r.data.panels.map((p) => ({ ...p, key: p.key ?? slug(p.title) }));
  const keys = panels.map((p) => p.key);
  const dupe = keys.find((k, n) => keys.indexOf(k) !== n);
  if (dupe) throw new Error(`reactionroles.yaml: two panels share the key "${dupe}". Give one of them a different title or an explicit key`);
  return panels;
}

export const PANELS_PATH = new URL(`../../../${variant.contentDir}/reactionroles.yaml`, import.meta.url);

export function loadPanels(path: URL | string = PANELS_PATH): Panel[] {
  return parsePanels(parse(readFileSync(path, 'utf8')));
}

const stripVariation = (s: string) => s.replace(/\uFE0F/g, '');

export function emojiKey(emoji: string): string {
  const custom = CUSTOM_EMOJI.exec(emoji.trim());
  if (custom) return custom[3]!;
  return SNOWFLAKE.test(emoji.trim()) ? emoji.trim() : stripVariation(emoji.trim());
}

export const reactionKey = (e: { id: string | null; name: string | null }) => e.id ?? stripVariation(e.name ?? '');

export function emojiRouteParam(emoji: string): string {
  const custom = CUSTOM_EMOJI.exec(emoji.trim());
  return custom ? `${custom[2]}:${custom[3]}` : encodeURIComponent(emoji.trim());
}

export function renderPanel(p: Panel): string {
  const lines = [`## ${p.title}`];
  if (p.description) lines.push(p.description);
  lines.push(...p.roles.map((r) => `- ${r.emoji} = <@&${r.id}>`));
  if (p.exclusive) lines.push('-# Pick one. Choosing another swaps it.');
  return lines.join('\n');
}

export function findRole(roles: PanelRole[], emoji: { id: string | null; name: string | null }): PanelRole | undefined {
  const key = reactionKey(emoji);
  return roles.find((r) => emojiKey(r.emoji) === key);
}
