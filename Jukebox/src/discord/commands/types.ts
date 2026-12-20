import type { AutocompleteInteraction, ChatInputCommandInteraction, RESTPostAPIChatInputApplicationCommandsJSONBody } from 'discord.js';
import type { BotContext } from '../context.ts';

export type Category = 'Music' | 'Queue' | 'Effects' | 'Playlists' | 'Settings' | 'Info';

export interface Command {
  data: RESTPostAPIChatInputApplicationCommandsJSONBody;
  category: Category;
  execute(i: ChatInputCommandInteraction<'cached'>, ctx: BotContext): Promise<void>;
  autocomplete?(i: AutocompleteInteraction<'cached'>, ctx: BotContext): Promise<void>;
}
