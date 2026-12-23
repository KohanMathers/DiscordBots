# Fork record

This file records how this bot differs from the MemberMessenger base, so fixes to the base can be re-applied here mechanically.

## Making a fork

1. Copy the whole `MemberMessenger/` folder to the new bot's folder (skip `node_modules/`, `data/`, `.env`).
2. Edit `package.json`: `name`, `description`, `version`.
3. Edit `src/variant.ts`: name, description, colours, presence, links, which built-in `modules` ship, and any `messages` overrides.
4. Swap or edit the packs in `content/fun/` (or remove `fun` from `variant.modules`).
5. Fork-only features: add `src/fork/<feature>/index.ts` exporting a `Module`, list it in `src/fork/index.ts`. Give its migrations names starting `9xxx_` so they never clash with base ones.
6. `pnpm install && pnpm test`, then fill in the sections below.

## Base version this fork tracks

- MemberMessenger base: 3.1.0 (see CHANGELOG.md)

## Changes from the base

| Area        | Change                                                                                                                                                                                                                                                                                      |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| variant.ts  | —                                                                                                                                                                                                                                                                                           |
| content/    | `reactionroles.yaml` (reaction role panels)                                                                                                                                                                                                                                                 |
| src/fork/   | `colour` module — `/colour` self-assigns a colour role from `content/fun/role-map.yaml`                                                                                                                                                                                                     |
| src/fork/   | `jag` module — replies to "But it's okay" with the Jag GIF                                                                                                                                                                                                                                  |
| src/fork/   | `whitelist` module — `/whitelist <username>` checks Mojang, whitelists over RCON, posts to `WHITELIST_CHANNEL_ID` (env: `WHITELIST_*`)                                                                                                                                                      |
| src/fork/   | `pluginhelp` module — `/pluginhelp` ephemeral, button-driven plugin help, written in Carto under `content/pluginhelp/` (`@kohanmathers/carto`)                                                                                                                                              |
| src/fork/   | `reactionroles` module — `/reactionroles setup\|list\|remove` posts one message per panel from `content/reactionroles.yaml` (`## Title` + `- emoji = @role`), react to toggle the role, optional `exclusive` pick-one panels. Table `reaction_role_panel` (migration `9001_reaction_roles`) |
| base hooks  | `Module.needsReactions` and `ModuleEvents.reactionAdd\|reactionRemove` (`src/modules/types.ts`); `src/main.ts` adds the Guild Message Reactions intent, Message/Reaction/User partials and the two listeners when a module needs them                                                       |
| other files | `.env.example` (`WHITELIST_*`), `test/fork.test.ts`, `test/pluginhelp.test.ts`, `test/reactionroles.test.ts`, `pnpm-workspace.yaml` (lets pnpm install the fresh carto release)                                                                                                             |
