import { MongoClient, type Collection } from "mongodb";

import { LEADERBOARD_STATS } from "./constants.js";

// Bloxity Legion hosting injects MONGODB_URI per game+channel -- an isolated database with
// scoped credentials. A local `npm start` normally has no Mongo reachable, so a missing or
// unreachable URI must degrade to "no persistence" rather than crash the room.

// The persisted client state (what `saveProgress` carries, see sanitize.ts). The client keeps
// nothing in the browser: this document is the player's only save.
export interface PlayerDoc {
  _id: string; // Bloxity user id -- see WorldRoom.ts (guests are never saved)
  username?: string; // display name as of the last save
  trophies?: number; // Wins (the HUD's trophy counter, the shop currency)
  gems?: number;
  energy?: number; // lightning (rebirth.js), the race speed
  rebirths?: number;
  autoRebirth?: boolean;
  bestDistance?: number; // personal best race, studs (only ever goes up)
  playtime?: number; // s with the game visible
  boats?: string[]; // owned boat ids (client BOATS.list)
  boat?: string; // the equipped boat (an owned one)
  engines?: string[]; // owned engine ids (client engine.js ENGINES)
  engine?: string; // the equipped engine, "" = none
  partners?: string[]; // owned partner ids (client PARTNER.partners)
  partner?: string; // the equipped partner, "" = none
  trails?: string[]; // owned trail ids (client TRAILS.list)
  trail?: string; // the equipped trail, "" = none
  pets?: SavedPet[]; // owned pets (client pets.js), at most PETS_MAX
  petSlots?: number; // pets equipped at once
  petStorage?: number; // pets owned at most
  eggsSeen?: string[]; // pet kinds ever hatched (client eggs.js: the NEW! tag)
  world?: string; // the world the player was in (client worlds.js WORLDS), "" = the start world
  worldsUnlocked?: string[]; // worlds whose portal requirement was met once (they stay open)
  giftTime?: number; // Online Gifts clock, s online this round
  giftsClaimed?: number[]; // GIFTS.list indexes claimed this round
  potions?: Record<string, number>; // potion id -> count (gifts.js)
  lastSeen?: number; // epoch ms of the last activity
  // --- Gun Forge (client state.js snapshot()) ---
  cash?: number; // the one currency (earned by playing; nothing is ever bought with a premium currency)
  damage?: number; // base damage per shot
  level?: number;
  xp?: number; // xp into the current level
  tokens?: number; // rebirth tokens
  ores?: string[]; // backpack: ore ids collected in the dungeon (client ORES), at most ORES_MAX
  upgrades?: number[]; // purchases per bottom-bar damage upgrade (client ECONOMY.upgrades order)
  lanes?: number[]; // unlocked training lane indexes (client HUB.lanes.list)
  freeGun?: boolean; // the FREE pedestal gun was claimed
  guns?: string[]; // gun ids bought with Cash
  gun?: string; // the equipped gun: "starter", the free gun, an owned one or a forged id
  forged?: ForgedGun[]; // guns made at the Forge (client forge/data.js)
  boosts?: Record<string, number>; // Upgrade stall levels (client BOOSTS): bag, luck, train, speed
  lastSpin?: number; // epoch ms of the last free spin (hub wheel)
  stage?: number; // highest dungeon stage unlocked (>= 1), only ever goes up
  tutorial?: number; // tutorial steps completed, 0..TUTORIAL_DONE, only ever goes up
  // Spin wheel (spin.ts): written only by the server's `spin` handler, never by saveProgress.
  spins?: number; // spins ready to use
  spinAt?: number; // epoch ms the next free spin arrives
  spinPity?: number; // spins since the last exclusive (SPIN_PITY guarantees one)
  // Advent Calendar (advent.ts): written by the server only.
  adventYear?: number;
  adventOpened?: number[]; // door days opened this year
  adventGifts?: number[]; // present days opened this year
  // --- Gun Forge meta (client meta/: items, gear, pets, Index, rebirth) ---
  items?: Record<string, number>; // ITEMS id -> count
  buffs?: Record<string, number>; // potion id -> epoch ms it runs out
  armor?: string[];
  helmet?: string;
  chest?: string;
  showHelmet?: boolean;
  showChest?: boolean;
  auras?: string[];
  aura?: string;
  companions?: GunPet[]; // pets (the older `pets` field has another shape)
  title?: string;
  seen?: string[]; // Index keys discovered
  idxClaimed?: string[]; // Index keys whose XP was banked
  idxLevel?: number;
  monClaimed?: number;
  kills?: Record<string, number>; // dungeon stage -> kills
  trainGun?: string;
  gun2?: string;
  autoOwned?: boolean;
  spinDeal?: number; // UTC day the wheel's daily deal was used
  adventLocal?: { year: number; opened: number[]; gifts: number[] }; // only for browser saves; ignored here
  // Daily Reward (daily.ts): written by the server only, never by saveProgress.
  dailyDay?: number; // days unlocked this cycle
  dailyLast?: number; // UTC day index of the last unlock
  dailyClaimed?: number[]; // claimed day indexes this cycle
  version: number;
  updatedAt: Date;
}

// One forged gun (client forge/data.js): id "f-xxxxxx", type, rarity tier, main ore, name, damage
// multiplier, stars, sell value (Cash), model seed, locked.
export interface ForgedGun {
  id: string;
  t: string;
  r: number;
  o: string;
  n: string;
  m: number;
  q: number;
  v: number;
  s: number;
  l: boolean;
}

// A Gun Forge pet: id "p-xxxxxx", kind (client PETS.list id), equipped, locked.
export interface GunPet {
  id: string;
  k: string;
  e: boolean;
  l: boolean;
}

// One owned pet: its kind (client PETS.kinds key) and craft tier (index into PETS.tiers).
export interface SavedPet {
  kind: string;
  tier: number;
  equipped: boolean;
  locked: boolean;
}

let client: MongoClient | null = null;
let players: Collection<PlayerDoc> | null = null;

export async function connectDb(): Promise<void> {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    console.warn("[db] MONGODB_URI not set -- player progress will not persist");
    return;
  }
  try {
    client = new MongoClient(uri);
    await client.connect();
    // No dbName passed to .db() -- the injected URI already points at this game+channel's database.
    players = client.db().collection<PlayerDoc>("players");
    console.log("[db] connected to MongoDB");
    // The leaderboards sort and count by these (leaderboard.ts).
    for (const stat of LEADERBOARD_STATS) {
      players.createIndex({ [stat]: -1 }).catch((err) => console.warn(`[db] index on ${stat} failed`, err));
    }
  } catch (err) {
    console.warn("[db] connect failed -- player progress will not persist:", err);
    client = null;
    players = null;
  }
}

// Null whenever Mongo is unset/unreachable -- every caller must treat that as "skip persistence".
export function getPlayers(): Collection<PlayerDoc> | null {
  return players;
}

// Test-only seam: exercise the save/load logic against an in-memory fake collection.
export function __setPlayersForTest(fake: Collection<PlayerDoc> | null): void {
  players = fake;
}
