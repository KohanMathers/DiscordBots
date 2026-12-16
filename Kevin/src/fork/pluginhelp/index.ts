import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import type { Host, Program, Session } from '@kohanmathers/carto/runtime';
import { type MessageComponentInteraction, PermissionFlagsBits, type PermissionsBitField, SlashCommandBuilder } from 'discord.js';
import { UserError } from '../../core/errors.ts';
import { respond } from '../../discord/replies.ts';
import type { CommandSpec, ComponentSpec, Module } from '../../modules/types.ts';
import { variant } from '../../variant.ts';
import { loadProgram, pump, render, startSession, type Screen } from './render.ts';

export const IR_PATH = fileURLToPath(new URL(`../../../${variant.contentDir}/pluginhelp/build/pluginhelp.carto.json`, import.meta.url));

const TTL_MS = 15 * 60_000;
const MAX_SESSIONS = 5_000;

interface Flow {
  userId: string;
  program: Program;
  session: Session;
  seq: number;
  perms: Readonly<PermissionsBitField> | null;
  expires: number;
}

const flows = new Map<string, Flow>();

function sweep(now = Date.now()) {
  for (const [k, f] of flows) if (f.expires < now) flows.delete(k);
  while (flows.size >= MAX_SESSIONS) flows.delete(flows.keys().next().value!);
}

export function makeHost(flow: Pick<Flow, 'perms'>): Host {
  return {
    query(name, args) {
      if (name === 'help.ui.has_permission') {
        const flag = PermissionFlagsBits[String(args[0]) as keyof typeof PermissionFlagsBits];
        return flag !== undefined && !!flow.perms?.has(flag);
      }
      throw new Error(`pluginhelp: unknown query ${name}`);
    },
    action(name) {
      throw new Error(`pluginhelp: unknown action ${name}`);
    },
  };
}

function page(nonce: string, flow: Flow, screen: Screen) {
  flow.seq++;
  return render(flow.program, screen, (action, arg) => ['ph', nonce, flow.seq, action, arg].filter((s) => s !== undefined).join(':'));
}

const pluginhelp: CommandSpec = {
  replyMode: 'ephemeral',
  cooldownS: 3,
  data: new SlashCommandBuilder().setName('pluginhelp').setDescription('Learn about the server’s plugins and their commands').toJSON(),
  async execute(i) {
    const program = loadProgram(IR_PATH);
    if (!program) throw new UserError('Plugin help hasn’t been set up yet');
    sweep();
    const nonce = randomBytes(6).toString('hex');
    const flow = { userId: i.user.id, program, seq: 0, perms: i.memberPermissions, expires: Date.now() + TTL_MS } as Flow;
    flow.session = startSession(program, makeHost(flow));
    const screen = pump(flow.session);
    flows.set(nonce, flow);
    await respond(i, page(nonce, flow, screen), { ephemeral: true });
  },
};

const navigate: ComponentSpec = {
  prefix: 'ph',
  async handle(raw, _ctx, [nonce = '', seq = '', action = '', arg = '']) {
    const i = raw as MessageComponentInteraction;
    const flow = flows.get(nonce);
    if (!flow || flow.expires < Date.now() || flow.userId !== i.user.id) {
      flows.delete(nonce);
      return void (await i.update({ content: 'This help has expired. Run `/pluginhelp` again.', embeds: [], components: [] }));
    }
    if (action === 'x') {
      flows.delete(nonce);
      return void (await i.update({ content: 'Closed.', embeds: [], components: [] }));
    }
    if (Number(seq) !== flow.seq) return void (await i.deferUpdate());

    flow.perms = i.memberPermissions;
    try {
      if (action === 'o') flow.session.choose(Number(arg));
      else if (action === 's' && i.isStringSelectMenu()) flow.session.choose(Number(i.values[0]));
      else if (action === 'e' && (arg === 'back' || arg === 'home')) flow.session.send(`help.ui.${arg}`);
      const screen = pump(flow.session);
      if (screen.ended) {
        flows.delete(nonce);
        return void (await i.update({ content: 'Closed.', embeds: [], components: [] }));
      }
      await i.update({ content: '', ...page(nonce, flow, screen), allowedMentions: { parse: [] } });
    } catch (err) {
      flows.delete(nonce);
      throw err;
    }
  },
};

export const pluginhelpModule: Module = {
  id: 'pluginhelp',
  name: 'Plugin help',
  description: 'Browse help for the server’s plugins with /pluginhelp',
  commands: [pluginhelp],
  components: [navigate],
};
