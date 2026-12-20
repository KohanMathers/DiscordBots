import { readFileSync } from 'node:fs';
import { Events } from 'discord.js';
import { loadConfig } from './app/config.ts';
import { createLogger } from './app/logger.ts';
import { attachHandlers, buildCommands, createClient, syncCommands } from './discord/bot.ts';
import type { BotContext } from './discord/context.ts';
import { MusicService } from './music/service.ts';
import { Store } from './storage/store.ts';

const SESSION_SAVE_INTERVAL_MS = 30_000;

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };

async function main() {
  const config = loadConfig();
  const log = createLogger(config.LOG_LEVEL, config.LOG_FORMAT);
  log.info({ version }, 'starting Jukebox');

  const store = new Store(config.DATABASE_PATH);
  const client = createClient();
  const music = new MusicService({ client, config, store, log: log.child({ component: 'music' }) });

  const ctx: BotContext = { client, config, store, music, log, version, startedAt: new Date() };
  const commands = buildCommands();
  attachHandlers(ctx, commands);

  const saver = setInterval(() => {
    try {
      music.saveSessions();
    } catch (err) {
      log.warn({ err }, 'could not save sessions');
    }
  }, SESSION_SAVE_INTERVAL_MS);
  saver.unref();

  client.once(Events.ClientReady, async (ready) => {
    log.info({ user: ready.user.tag, guilds: ready.guilds.cache.size }, 'connected to Discord');
    try {
      await syncCommands(ready, commands, store, log);
    } catch (err) {
      log.error({ err }, 'command sync failed');
    }
    log.info({ host: config.LAVALINK_HOST, port: config.LAVALINK_PORT }, 'connecting to Lavalink');
    await music.start();
  });

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    log.info({ signal }, 'shutting down');
    clearInterval(saver);
    try {
      const saved = music.saveSessions();
      log.info({ sessions: saved }, 'saved sessions for next start');
      await Promise.allSettled([...music.lavalink.players.values()].map((p) => p.destroy('shutdown', true)));
    } catch (err) {
      log.warn({ err }, 'could not save sessions');
    }
    await client.destroy();
    store.close();
    log.info('bye');
    log.flush();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  await client.login(config.DISCORD_TOKEN);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
