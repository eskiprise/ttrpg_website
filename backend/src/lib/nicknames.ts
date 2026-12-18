import { createHmac } from "node:crypto";
import { getBotToken } from "./telegramAuth.js";

const ADJECTIVES = [
  "Silent", "Wandering", "Crimson", "Shadow", "Lucky", "Grim", "Mystic", "Rowdy",
  "Ancient", "Clever", "Reckless", "Nimble", "Stormy", "Feral", "Cunning", "Bold",
  "Brave", "Wily", "Gentle", "Fierce", "Jolly", "Sly", "Noble", "Wicked",
  "Radiant", "Dusty", "Frosty", "Golden", "Silver", "Iron", "Hollow", "Hidden",
  "Humble", "Eager", "Fearless", "Gallant", "Haunted", "Mighty", "Merry", "Murky",
  "Patient", "Proud", "Restless", "Rusty", "Sacred", "Savage", "Scarlet", "Sleepy",
  "Stubborn", "Sunny", "Swift", "Thorny", "Tiny", "Twilight", "Verdant", "Vivid",
  "Weary", "Whispering", "Wild", "Wise", "Zealous", "Amber", "Azure", "Cursed",
];

const NOUNS = [
  "Raven", "Goblin", "Paladin", "Wizard", "Rogue", "Dragon", "Wanderer", "Ranger",
  "Golem", "Sentinel", "Nomad", "Cleric", "Bard", "Warlock", "Druid", "Knight",
  "Alchemist", "Archer", "Badger", "Basilisk", "Blacksmith", "Boar", "Brigand", "Captain",
  "Centaur", "Chimera", "Cultist", "Dwarf", "Elf", "Falcon", "Fox", "Gargoyle",
  "Gnome", "Griffin", "Hermit", "Hydra", "Imp", "Jester", "Kobold", "Lich",
  "Lynx", "Mage", "Merchant", "Minotaur", "Monk", "Oracle", "Owl", "Pirate",
  "Pixie", "Raccoon", "Sage", "Satyr", "Scout", "Seer", "Sphinx", "Sorcerer",
  "Squire", "Stag", "Templar", "Troll", "Unicorn", "Vagabond", "Viking", "Wolf",
];

/** How many different nicknames there are: adjectives × nouns. */
export const NICKNAME_COUNT = ADJECTIVES.length * NOUNS.length;

export type Nicknamer = (userId: string | number) => string;

/**
 * A nickname function for one secret key. The nickname is an HMAC of the user id, so it
 * is stable (the same person reads the same everywhere) but can't be worked out from the
 * id alone — which matters because some ids are public: a game master's id is in the URL
 * of their page, and a game master who also plays at someone else's table would
 * otherwise be recognisable behind their "anonymous" nickname.
 */
export function createNicknamer(key: Buffer | string): Nicknamer {
  return (userId) => {
    const digest = createHmac("sha256", key).update(String(userId)).digest();
    const n = digest.readUInt32BE(0);
    const adjective = ADJECTIVES[n % ADJECTIVES.length];
    const noun = NOUNS[Math.floor(n / ADJECTIVES.length) % NOUNS.length];
    return `${adjective} ${noun}`;
  };
}

/** Derived from the bot token, like the session key and with its own label, so no new secret has to be kept. */
const KEY_LABEL = "ttrpg-club-nickname-v1";

let cached: Nicknamer | undefined;

/** The club's nickname function. Async only because the bot token comes from SSM (once per Lambda start). */
export async function getNicknamer(): Promise<Nicknamer> {
  cached ??= createNicknamer(createHmac("sha256", await getBotToken()).update(KEY_LABEL).digest());
  return cached;
}
