// Keep in step with the client's src/config.js by hand.
export const ROOM_MAX_CLIENTS = 20;

// Longest accepted strings.
export const NAME_MAX = 64;
// Presence (presence.ts): the Bloxity avatar JSON relayed for the others to draw, the most pets
// drawn per player (client PETS.slots + 1), and the pose bounds (|x|, |y|, |z| in m: the Forge set
// and the Dungeon sit 4000 m from the hub; speed in m/s).
export const AVATAR_MAX_LEN = 3000;
export const PRESENCE_PETS_MAX = 4;
export const POSE_BOUNDS = { xyz: 10_000, speed: 100 };

// Colyseus drops the whole connection for a WebSocket message above this (default 4 KB).
export const MAX_PAYLOAD_BYTES = 128 * 1024;

// Close code for a session whose account joined again elsewhere (client NET.replacedCode): that
// client must not rejoin, or the two would keep throwing each other out.
export const REPLACED_CODE = 4100;

// How long a dropped connection (WiFi blip, backgrounded tab) may reconnect with the same session.
export const RECONNECT_SECONDS = 20;

// Upper bounds for saved values, so a forged payload cannot store a bogus number. Generous
// ceilings, not game rules.
export const CURRENCY_MAX = 1e33; // Cash, tokens
export const REBIRTHS_MAX = 1e9;
export const PLAY_SECONDS_MAX = 31_536_000; // ~1 year
export const FORGES_MAX = 1e9; // guns ever forged
// Owned catalog ids (guns, armor, auras), with slack; pets owned (client PETS.max is lower).
export const OWNED_MAX = 256;
export const PETS_MAX = 1000;

// Daily Reward (client DAILY.days): days in one calendar cycle.
export const DAILY_DAYS = 28; // client DAILY.days.length

// Spin wheel (client SPIN in config.js; spin.ts): one free spin every SPIN_EVERY_MS, stored up
// to SPIN_CAP; a new player starts with SPIN_START. SPINS_MAX bounds a saved count.
export const SPIN_EVERY_MS = 15 * 60 * 1000;
export const SPIN_CAP = 5;
export const SPIN_START = 1;
export const SPINS_MAX = 1e6;
// Gun Forge's Lucky Wheel (client WHEEL in config.js): the wedges' ids and odds (weights in %).
// The client decides what each prize is, the server only which one is won. "spin" is granted here
// (+1 spin); "exclusive" is guaranteed once SPIN_PITY spins in a row missed it.
export const SPIN_WEDGES = [
  { id: "exclusive", weight: 0.5 },
  { id: "cash", weight: 40.5 },
  { id: "luck", weight: 14 },
  { id: "ore", weight: 10 },
  { id: "potions", weight: 3 },
  { id: "damagePot", weight: 17 },
  { id: "spin", weight: 10 },
  { id: "power", weight: 5 },
] as const;
export const SPIN_PITY = 100; // client WHEEL.pity
// Spins the client may buy at once (it pays Cash first; a refused buy is refunded).
export const SPIN_BUY = [1, 3, 10];

// Leaderboards (leaderboard.ts; client hub/attractions.js boards): the saved doc fields ranked
// (Power = damage, Forged, Playtime, Cash), rows per board and how often the lists are re-read and
// re-sent.
export const LEADERBOARD_STATS = ["damage", "forges", "playtime", "cash"] as const;
export type LeaderboardStat = (typeof LEADERBOARD_STATS)[number];
export const LEADERBOARD_SIZE = 10;
export const LEADERBOARD_EVERY_MS = 60 * 1000;

// Ids from the client's catalogs (guns, ores, armor, auras, titles, items, pet kinds): slugs, so
// nothing odd is stored.
export const ID_PATTERN = /^[A-Za-z0-9_-]{1,32}$/;

// The client's per-browser fallback id for players who are not signed in to Bloxity.
// A guest is saved under that id, so it is also the key to the save: only a long random one is
// stored, and it is never shown to other players.
export const GUEST_ID_PREFIX = "guest-";
export const GUEST_KEY_PATTERN = /^guest-[0-9a-f]{32}$/;

// --- Gun Forge (client src/config.js: ECONOMY, HUB.lanes, DUNGEON, TUTORIAL) ----------------
// Saved stats: Cash uses CURRENCY_MAX; damage, level and xp get their own ceilings.
export const STAT_MAX = 1e30; // damage, xp
export const LEVEL_MAX = 1e6;
// Bottom-bar damage upgrades (client ECONOMY.upgrades, 4 today): purchases per upgrade.
export const UPGRADES_MAX = 16;
export const UPGRADE_BUYS_MAX = 1e7;
// Training lanes (client HUB.lanes.list, 13 today): saved as the unlocked lane indexes.
export const LANES_MAX = 64;
// Backpack (client ECONOMY.backpackSize, 4 today): ore ids collected in the dungeon.
export const ORES_MAX = 64;
// Guns made at the Forge (client FORGE.maxGuns is lower), rarity tiers, stars, multiplier cap.
export const FORGED_MAX = 64;
// Upgrade stall boosts (client BOOSTS): id -> max level.
export const BOOST_MAX: Record<string, number> = { bag: 40, luck: 25, train: 25, speed: 10 };
export const RARITY_MAX = 6;
export const FORGED_MULT_MAX = 1000;
// Dungeon (client DUNGEON): the highest stage unlocked, starting at 1. Only ever goes up ($max).
export const STAGE_MAX = 100_000;
// New-player tutorial (client TUTORIAL.steps): steps completed, 0 = brand new,
// TUTORIAL_DONE = finished (the guide arrows are gone for good). Only ever goes up ($max).
export const TUTORIAL_DONE = 9; // client TUTORIAL.steps.length (gate kill collect leave forge craft equip upgrade train)

// Advent Calendar (advent.ts; client ADVENT): doors 1..ADVENT_DAYS open on their December day
// (UTC, server clock); missed doors need a (client-paid) thaw; the presents open once every door up
// to their day is open. Progress resets each year.
export const ADVENT_DAYS = 25;
export const ADVENT_GIFTS = [7, 14, 21, 25];
// Gun Forge meta fields (client meta/): bounds for items, gear, pets and the Index.
export const ITEM_COUNT_MAX = 9999;
export const META_IDS_MAX = 512; // Index keys seen / claimed
export const KILLS_MAX = 1e12;
// Workshop + Enchant (client WORKSHOP, ENCHANT): gun upgrade level, perks per gun, perk value, rolls.
export const GUN_LEVEL_MAX = 100;
export const PERKS_MAX = 4;
export const PERK_VALUE_MAX = 10;
export const ENCHANT_ROLLS_MAX = 1e6;
// Quests (client QUESTS): counter ceiling, claimed entries, weekly steps.
export const QUEST_COUNT_MAX = 1e9;
export const QUEST_CLAIMS_MAX = 16;
export const QUEST_STEPS_MAX = 64;
