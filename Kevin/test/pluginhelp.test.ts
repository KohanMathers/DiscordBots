import { PermissionFlagsBits, PermissionsBitField } from 'discord.js';
import { describe, expect, it } from 'vitest';
import { IR_PATH, makeHost } from '../src/fork/pluginhelp/index.ts';
import { loadProgram, pump, render, startSession } from '../src/fork/pluginhelp/render.ts';

const program = loadProgram(IR_PATH)!;
const id = (action: string, arg?: string) => ['ph', 'n', 1, action, arg].filter((s) => s !== undefined).join(':');
const start = (perms: bigint[] = []) => startSession(program, makeHost({ perms: new PermissionsBitField(perms) }));
const ids = (page: ReturnType<typeof render>) => page.components.map((r) => r.toJSON().components.map((c) => ('custom_id' in c ? c.custom_id : 'url' in c ? c.url : '')));

describe('pluginhelp', () => {
  it('loads the compiled example', () => expect(program.ir.entries).toEqual(['help.menu.pluginhelp']));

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
