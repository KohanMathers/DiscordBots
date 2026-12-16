import { describe, expect, it } from 'vitest';
import { emojiKey, emojiRouteParam, findRole, loadPanels, parsePanels, renderPanel, slug } from '../src/fork/reactionroles/panels.ts';
import { G, services } from './helpers.ts';

const ROLE_A = '1582664567648026809';
const ROLE_B = '1582664567648026810';
const doc = (panels: unknown) => ({ kind: 'reaction-roles', panels });

describe('reaction role panels', () => {
  it('loads the shipped config', () => expect(loadPanels().length).toBeGreaterThan(0));

  it('fills in defaults and derives the key from the title', () => {
    const [p] = parsePanels(doc([{ title: 'Age Group!', roles: [{ emoji: '👶', id: ROLE_A }] }]));
    expect(p).toEqual({ key: 'age-group', title: 'Age Group!', exclusive: false, roles: [{ emoji: '👶', id: ROLE_A }] });
  });

  it('renders a heading and one role mention per line', () => {
    const [p] = parsePanels(doc([{ title: 'Age', exclusive: true, roles: [{ emoji: '👶', id: ROLE_A }, { emoji: '<:old:123456789012345678>', id: ROLE_B }] }]));
    expect(renderPanel(p!)).toBe(`## Age\n- 👶 = <@&${ROLE_A}>\n- <:old:123456789012345678> = <@&${ROLE_B}>\n-# Pick one. Choosing another swaps it.`);
  });

  it('rejects bad config with a readable reason', () => {
    expect(() => parsePanels(doc([{ title: 'X', roles: [{ emoji: '👶', id: 1582664567648026809 }] }]))).toThrow(/panels\.0\.roles\.0\.id/);
    expect(() => parsePanels(doc([{ title: 'X', roles: [{ emoji: '👶', id: ROLE_A }, { emoji: '👶', id: ROLE_B }] }]))).toThrow(/same emoji/);
    expect(() => parsePanels(doc([{ title: 'X', roles: [{ emoji: '👶', id: ROLE_A }, { emoji: '🧓', id: ROLE_A }] }]))).toThrow(/same role/);
    expect(() => parsePanels(doc([{ title: 'Age', roles: [{ emoji: '👶', id: ROLE_A }] }, { title: 'age', roles: [{ emoji: '🧓', id: ROLE_B }] }]))).toThrow(/key "age"/);
    expect(() => parsePanels(doc([{ title: 'X', roles: [] }]))).toThrow();
    expect(() => parsePanels({ panels: [] })).toThrow(/kind/);
  });

  it('matches reactions to roles, unicode and custom, ignoring variation selectors', () => {
    const roles = [{ emoji: '❤️', id: ROLE_A }, { emoji: '<a:party:123456789012345678>', id: ROLE_B }];
    expect(findRole(roles, { id: null, name: '❤' })?.id).toBe(ROLE_A);
    expect(findRole(roles, { id: null, name: '❤️' })?.id).toBe(ROLE_A);
    expect(findRole(roles, { id: '123456789012345678', name: 'party' })?.id).toBe(ROLE_B);
    expect(findRole(roles, { id: null, name: '👶' })).toBeUndefined();
    expect(emojiKey('<:x:123456789012345678>')).toBe('123456789012345678');
  });

  it('encodes emojis for the reactions endpoint', () => {
    expect(emojiRouteParam('👶')).toBe(encodeURIComponent('👶'));
    expect(emojiRouteParam('<a:party:123456789012345678>')).toBe('party:123456789012345678');
  });

  it('slugs titles', () => expect(slug('  Pronouns / Pings ')).toBe('pronouns-pings'));

  it('migration creates the panel table', async () => {
    const svc = await services();
    const db = svc.db.kysely as any;
    await db.insertInto('reaction_role_panel').values({ guild_id: G, key: 'age', channel_id: '1', message_id: '2', exclusive: 1, roles_json: '[]', posted_by: '3', posted_at: 'now' }).execute();
    expect(await db.selectFrom('reaction_role_panel').select('key').where('message_id', '=', '2').execute()).toEqual([{ key: 'age' }]);
  });
});
