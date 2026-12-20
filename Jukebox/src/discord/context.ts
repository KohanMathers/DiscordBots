import type { Client } from 'discord.js';
import type { Logger } from 'pino';
import type { Config } from '../app/config.ts';
import type { MusicService } from '../music/service.ts';
import type { Store } from '../storage/store.ts';

export interface BotContext {
  client: Client;
  config: Config;
  store: Store;
  music: MusicService;
  log: Logger;
  version: string;
  startedAt: Date;
}
