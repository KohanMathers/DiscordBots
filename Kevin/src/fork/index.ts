import type { Module } from '../modules/types.ts';
import { colourModule } from './colour/index.ts';
import { jagModule } from './jag/index.ts';
import { pluginhelpModule } from './pluginhelp/index.ts';
import { reactionRolesModule } from './reactionroles/index.ts';
import { whitelistModule } from './whitelist/index.ts';

export const forkModules: Module[] = [colourModule, jagModule, whitelistModule, pluginhelpModule, reactionRolesModule];
