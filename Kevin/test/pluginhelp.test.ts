import { copyFileSync, cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileProject } from '@kohanmathers/carto/compiler';
import { load, type Program } from '@kohanmathers/carto/runtime';
import { PermissionFlagsBits, PermissionsBitField } from 'discord.js';
import { describe, expect, it } from 'vitest';
import { IR_PATH, makeHost } from '../src/fork/pluginhelp/index.ts';
import { loadProgram, pump, render, startSession } from '../src/fork/pluginhelp/render.ts';

const path = (p: string) => fileURLToPath(new URL(p, import.meta.url));

function compileFixture(): Program {
  const dir = mkdtempSync(join(tmpdir(), 'pluginhelp-'));
  try {
    cpSync(path('fixtures/pluginhelp'), dir, { recursive: true });
    copyFileSync(path('../content/pluginhelp/src/help/ui.carto'), join(dir, 'src/help/ui.carto'));
    const out = compileProject(dir);
    if (!out.ok || !out.ir) throw new Error(`fixture doesn't compile: ${JSON.stringify(out.diagnostics)}`);
    return load(out.ir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const program = compileFixture();
const id = (action: string, arg?: string) => ['ph', 'n', 1, action, arg].filter((s) => s !== undefined).join(':');
const start = (perms: bigint[] = []) => startSession(program, makeHost({ perms: new PermissionsBitField(perms) }));
const ids = (page: ReturnType<typeof render>) => page.components.map((r) => r.toJSON().components.map((c) => ('custom_id' in c ? c.custom_id : 'url' in c ? c.url : '')));

describe('pluginhelp', () => {
  it('menu: one button per plugin, Close only', () => {
    const page = render(program, pump(start()), id);
    expect(page.embeds[0]!.data.title).toBe('Plugin help');
    expect(page.embeds[0]!.data.description).toContain('💡');
    expect(ids(page)).toEqual([['ph:n:1:o:0', 'ph:n:1:o:1'], ['ph:n:1:x']]);
  });

  it('plugin page: options, fields, Back/Home/Close; staff option needs the permission', () => {
    const s = start();
    pump(s);
    s.choose(0);
    const page = render(program, pump(s), id);
    expect(page.embeds[0]!.data.color).toBe(0x3ba55d);
    expect(page.embeds[0]!.data.fields?.map((f) => f.inline)).toEqual([true, true]);
    expect(ids(page)).toEqual([['ph:n:1:o:0', 'ph:n:1:o:1'], ['ph:n:1:e:back', 'ph:n:1:e:home', 'ph:n:1:x']]);

    const staff = start([PermissionFlagsBits.ManageMessages]);
    pump(staff);
    staff.choose(0);
    expect(pump(staff).options).toHaveLength(3);
  });

  it('commands render as fields with permission; back and home navigate', () => {
    const s = start();
    pump(s);
    s.choose(0);
    pump(s);
    s.choose(0);
    const screen = pump(s);
    const fields = render(program, screen, id).embeds[0]!.data.fields!;
    expect(fields[1]).toMatchObject({ name: '`/home [name]` · /h', value: expect.stringContaining('`homes.use`') });

    s.send('help.ui.back');
    expect(pump(s).node).toBe('overview');
    s.send('help.ui.home');
    expect(pump(s).map).toBe('help.menu.pluginhelp');
  });

  it('link beats become link buttons', () => {
    const s = start();
    pump(s);
    s.choose(0);
    pump(s);
    s.choose(1);
    expect(ids(render(program, pump(s), id))).toEqual([['https://example.com/store'], ['ph:n:1:e:back', 'ph:n:1:e:home', 'ph:n:1:x']]);
  });

  it('too many options fall back to a drop-down', () => {
    const screen = pump(start());
    const many = Array.from({ length: 21 }, (_, n) => ({ ...screen.options[0]!, index: n }));
    const page = render(program, { ...screen, options: many }, id);
    expect(page.components[0]!.toJSON().components[0]).toMatchObject({ custom_id: 'ph:n:1:s' });
  });
});

describe('the real plugin help', () => {
  const real = loadProgram(IR_PATH)!;

  it.each([
    ['a member', []],
    ['staff', [PermissionFlagsBits.Administrator]],
  ])('every page opens for %s', (_, perms: bigint[]) => {
    const seen = new Set<string>();
    const queue: number[][] = [[]];
    while (queue.length) {
      const choices = queue.shift()!;
      const s = startSession(real, makeHost({ perms: new PermissionsBitField(perms) }));
      let screen = pump(s);
      for (const c of choices) {
        s.choose(c);
        screen = pump(s);
      }
      const where = `${screen.map}.${screen.node}`;
      if (seen.has(where)) continue;
      seen.add(where);

      expect(screen.ended, where).toBe(false);
      const page = render(real, screen, id);
      const embed = page.embeds[0]!.toJSON();
      page.components.forEach((row) => row.toJSON());
      expect(embed.description ?? '', where).not.toContain('unknown block');
      expect(embed.footer, `${where} has more than 25 fields`).toBeUndefined();
      const size = [embed.title, embed.description, ...(embed.fields ?? []).flatMap((f) => [f.name, f.value])].join('').length;
      expect(size, `${where} is over Discord's embed limit`).toBeLessThanOrEqual(6000);
      expect(page.components.length, where).toBeLessThanOrEqual(5);
      for (const o of screen.options) if (o.enabled) queue.push([...choices, o.index]);
    }
    const nodes = Object.entries(real.ir.maps).flatMap(([map, m]) => Object.keys((m as { nodes: object }).nodes).map((n) => `${map}.${n}`));
    if (perms.length) expect([...seen].sort()).toEqual(nodes.sort());
    else expect(seen.size).toBeGreaterThan(1);
  });
});
