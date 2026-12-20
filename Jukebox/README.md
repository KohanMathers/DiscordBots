# Jukebox

A free, full-featured music bot for Discord. Join a voice channel, run `/play` with a song name or a link, and it plays. Nothing is locked behind a paywall: filters, volume, 24/7, autoplay, lyrics and saved playlists all work for everyone.

Playback runs on [Lavalink](https://lavalink.dev), so the bot needs a Lavalink server next to it. The config for that server is in [`lavalink/`](lavalink/).

## What it plays

| Source                               | Links                     | Search                                                     |
| ------------------------------------ | ------------------------- | ---------------------------------------------------------- |
| YouTube / YouTube Music              | videos, playlists, mixes  | yes (YouTube Music is the default)                         |
| Spotify                              | tracks, albums, playlists | yes (needs Spotify keys from a Premium account, see below) |
| Apple Music                          | tracks, albums, playlists | yes (needs a media API token, see below)                   |
| SoundCloud                           | tracks, sets              | broken in Lavalink 4.3.0, see below                        |
| Bandcamp, Twitch, Vimeo, direct MP3s | yes                       | no                                                         |

Spotify and Apple Music only provide metadata, so each song is matched on YouTube (by ISRC when possible) and played from there. That's how every Lavalink bot handles them.

## Commands

**Music**

| Command                          | What it does                                                     |
| -------------------------------- | ---------------------------------------------------------------- |
| `/play query [source] [shuffle]` | Play or queue a song, playlist, album or link. Autocompletes     |
| `/playnext query`                | Same, but puts it at the front of the queue                      |
| `/search query [source]`         | Shows 10 results and lets you pick one or more                   |
| `/pause`, `/resume`              | Pause or resume                                                  |
| `/skip [to]`                     | Skip. If you're not a DJ, it becomes a vote (half the listeners) |
| `/previous`                      | Go back a song                                                   |
| `/stop`                          | Stop and clear the queue                                         |
| `/seek time`                     | `1:30`, `90`, `2m10s`, or `+30` / `-15` to jump relative         |
| `/replay`                        | Restart the song                                                 |
| `/volume [level]`                | 0-150%                                                           |
| `/loop [off/track/queue]`        | Repeat the song or the queue                                     |
| `/autoplay`                      | Keep playing related songs when the queue runs out               |
| `/lyrics [query]`                | Lyrics for the current song (or any song), with pages            |
| `/grab`                          | DMs you the current song                                         |
| `/join`, `/leave`                | Move the bot in or out of voice                                  |
| `/247`                           | Stay in the channel 24/7, and rejoin it after restarts           |

**Queue**: `/queue [page]`, `/nowplaying`, `/shuffle`, `/remove position [to]`, `/move from to`, `/clear [user]`, `/dedupe`

**Effects**: `/filter` (bass boost, nightcore, vaporwave, 8D, karaoke, tremolo, vibrato, lo-fi, EQ presets, mono, earrape) and `/speed speed [pitch]`

**Playlists** (saved per user, usable in any server): `/playlist play | list | show | create | add | savequeue | remove | rename | delete`. Press ❤️ on a now playing message to add the song to your **Liked Songs**.

**Settings** (Manage Server): `/settings view | djrole | volume | announce`

**Info**: `/help`, `/ping`, `/stats`

### Now playing controls

Every song posts a now playing message with buttons: previous, pause/resume, skip, stop, loop, shuffle, volume down/up, queue, and ❤️. The old message is deleted when the next song starts, so the channel stays tidy. Turn it off with `/settings announce false`.

### Who can control what

- With no DJ role set (the default), anyone in the voice channel can use every control.
- With `/settings djrole`, controls need that role or Manage Server. Anyone can still `/play`, vote to `/skip`, and skip, seek or remove songs they queued themselves. Someone alone with the bot counts as a DJ.
- You have to be in the bot's voice channel to control it.

### Behaviour

- Leaves after `IDLE_TIMEOUT` (3 min) with nothing playing, or `ALONE_TIMEOUT` (2 min) after everyone leaves. In 24/7 mode it stays, pauses when everyone leaves, and resumes when someone comes back.
- Queues survive restarts. They're saved every 30 seconds and on shutdown, then restored (same channel, same position, same volume, loop and filter) if the bot comes back within 30 minutes.
- Disconnecting the bot by hand counts as "go away": the player is destroyed and 24/7 is switched off.

## Setup

### 1. Discord application

1. Create an application at https://discord.com/developers/applications and add a bot. Copy the token.
2. No privileged intents are needed.
3. Invite it with the scopes `bot` and `applications.commands`, and these permissions: View Channels, Send Messages, Embed Links, Connect, Speak. Add Mute Members if you want it to speak in stage channels.

### 2. Lavalink

Lavalink needs Java 17 or newer and about 512 MB to 1 GB of RAM. Pick one:

- **Docker**: `cd lavalink && docker compose up -d`. To set a password and Spotify keys, put `LAVALINK_PASSWORD`, `SPOTIFY_CLIENT_ID` and `SPOTIFY_CLIENT_SECRET` in a `lavalink/.env` file.
- **Pterodactyl**: make a server from a Lavalink egg (the parkervcp eggs repo has one), upload `lavalink/application.yml` over its default, upload `lavalink/plugins/lavasrc-plugin-7000dd7.jar` into the server's `plugins/` folder (create it if it isn't there), and set the password.
- **By hand**: download `Lavalink.jar` from https://github.com/lavalink-devs/Lavalink/releases, put `lavalink/application.yml` and the `lavalink/plugins/` folder next to it, and run `java -jar Lavalink.jar`.

The YouTube and lyrics plugins download themselves on first start. LavaSrc (Spotify and Apple Music) is the exception: we run a patched build from `lavalink/plugins/`, because the official 4.8.3 release loads every Spotify playlist with 0 songs (Spotify renamed the fields it reads).

Then:

- Change the password in `application.yml` (or `LAVALINK_SERVER_PASSWORD`), and set the same value as `LAVALINK_PASSWORD` for the bot.
- **Spotify**: create an app at https://developer.spotify.com/dashboard and put its client ID and secret under `plugins.lavasrc.spotify`. **The Spotify account that owns the app must have Premium.** Otherwise every request fails with "Active premium subscription required for the owner of the app" in the Lavalink log. If you've just upgraded, it can take a few hours to start working. Without working keys, Spotify links won't load (the keyless fallback no longer works either). Everything else still works. Spotify **artist** links don't work: Spotify blocks that endpoint for development-mode apps.
- **Apple Music**: needs a media API token, which you can get for free without an Apple developer account. The easy way is the included script (Node 18 or newer, no install needed):
  ```bash
  node lavalink/apple-music-token.mjs
  ```
  It downloads music.apple.com, tries every token in the page against Apple's API and prints the one that works, with its expiry date. Put it in `application.yml` under `plugins.lavasrc.applemusic` as `mediaAPIToken: "ey…"` (or set `PLUGINS_LAVASRC_APPLEMUSIC_MEDIAAPITOKEN`), then restart Lavalink. Tokens last about 70 days: when Apple Music links stop loading, run the script again.

  To do it by hand instead:
  1. Open https://music.apple.com in Chrome, Edge or Firefox, press F12 to open DevTools, then reload the page so all its scripts load.
  2. Open the **Debugger** tab (Firefox) or **Sources** tab (Chrome/Edge), click once inside it so it has focus, then press **Ctrl+Shift+F** (Cmd+Option+F on a Mac) to search every loaded file. If DevTools isn't focused, Firefox opens its own window for that shortcut instead. In Firefox you can also click the **Search** tab at the top of the Debugger's left sidebar.
  3. Turn on regex search (the `.*` button next to the search box) and search for `"(ey[\w-]+)\.([\w-]+)\.([\w-]+)"`. The matches are in an `index-….js` file.
  4. The page has several tokens and only one works with the API: the one whose middle part decodes to issuer `AMPWebPlay`. If a token gives 401 errors in the Lavalink log, try the next match. This is why the script is easier.
- **SoundCloud**: as of Lavalink 4.3.0, SoundCloud search and links fail with "Did not detect any supported formats". The bug is in Lavalink, not the bot. It should come back once Lavalink ships a fix, so update Lavalink when a new release comes out.

#### YouTube sign-in and cipher (required)

Every song plays from YouTube, including Spotify and Apple Music links, which only provide song details. YouTube now blocks most anonymous playback, so `application.yml` comes set up with two things that are both needed:

1. **OAuth sign-in (`oauth`).** On the first start, the Lavalink log shows a **google.com/device** link and a code. Open the link, enter the code and sign in with a **burner Google account**, never your main one: Google can restrict accounts used this way. A little later the log prints `Token retrieved successfully` with a refresh token in brackets. Paste that into `oauth.tv.refreshToken`, set `skipInitialization: true`, and restart. **Treat the token like a password:** anyone who has it can use that account. Cut it out of logs before sharing them. If it leaks, remove the YouTube TV access under the Google account's **Security -> Your connections to third-party apps & services** and sign in again.
2. **Remote cipher (`remoteCipher`).** youtube-plugin 1.18.2 can't decode the signature scrambling in YouTube's current player ("Must find sig function" in the log), so [yt-cipher](https://github.com/kikkia/yt-cipher) does it instead. The config uses yt-cipher's free public instance (`https://cipher.kikkia.dev/`), which is rate-limited (fine up to about 1,000 people listening at once) but has no uptime guarantee. To host your own, run the Docker image `ghcr.io/kikkia/yt-cipher:master` (port 8001) with `API_TOKEN=<a password>` and `OVERRIDE_PLAYER_VARIANT=IAS`, then set `remoteCipher.url` to it and `remoteCipher.password` to the token.

If YouTube playback breaks again later (every client failing in the log):

- Update `youtube-plugin` in `application.yml` to the newest release (https://github.com/lavalink-devs/youtube-source/releases). If you self-host yt-cipher, pull its newest image too.
- Look at what each client says in the `AllClientsFailedException` block. "Requires login" or "not a bot" points at the sign-in (the token may have expired, so sign in again). "Sig function" or "n function" points at the cipher.

### 3. The bot

Needs Node 24 or newer (it runs the TypeScript directly, with no build step) and pnpm.

```sh
pnpm install
cp .env.example .env    # set DISCORD_TOKEN and the LAVALINK_* values
pnpm start
```

On Pterodactyl, use the pnpm Discord bot egg with **App Directory** set to `Jukebox`, and put the `.env` in that folder. The bot logs `connected to Discord` when it's up, then `connected to Lavalink`. If Lavalink is down, the bot keeps retrying every 10 seconds, and music commands say the music server is offline.

| Script           | What it does                                 |
| ---------------- | -------------------------------------------- |
| `pnpm start`     | Run the bot                                  |
| `pnpm dev`       | Run with restart on file change              |
| `pnpm test`      | Unit tests (no network, no Discord/Lavalink) |
| `pnpm typecheck` | `tsc` with no emit                           |

All settings are in [`.env.example`](.env.example).

## Layout

| Path                     | Contents                                                                                         |
| ------------------------ | ------------------------------------------------------------------------------------------------ |
| `src/main.ts`            | Startup, session saving, shutdown                                                                |
| `src/app`                | Config (zod) and logging (pino)                                                                  |
| `src/music/service.ts`   | Lavalink manager, players, idle/alone timers, now playing messages, restoring after restart      |
| `src/music/autoplay.ts`  | Related-song picking from YouTube mixes                                                          |
| `src/music/filters.ts`   | Effect presets                                                                                   |
| `src/music/format.ts`    | Durations, timestamps, progress bar                                                              |
| `src/discord/bot.ts`     | Client, command list, interaction and button routing                                             |
| `src/discord/actions.ts` | Player actions shared by commands and buttons (skip votes, pause, loop...)                       |
| `src/discord/guards.ts`  | Voice channel and DJ checks                                                                      |
| `src/discord/views.ts`   | Embeds and buttons                                                                               |
| `src/discord/commands/`  | Slash commands                                                                                   |
| `src/storage/store.ts`   | SQLite (Node's built-in `node:sqlite`, so nothing to compile): settings, playlists, saved queues |
| `lavalink/`              | Lavalink `application.yml` and `docker-compose.yml`                                              |
