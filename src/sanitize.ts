import {
  CURRENCY_MAX, REBIRTHS_MAX, DISTANCE_MAX, PLAY_SECONDS_MAX, OWNED_MAX, PETS_MAX, PET_TIERS_MAX,
  PET_SLOTS_MAX, GIFTS_MAX, POTION_KINDS_MAX, POTION_COUNT_MAX, ID_PATTERN,
  STAT_MAX, LEVEL_MAX, UPGRADES_MAX, UPGRADE_BUYS_MAX, LANES_MAX, ORES_MAX, STAGE_MAX, TUTORIAL_DONE,
  FORGED_MAX, RARITY_MAX, FORGED_MULT_MAX, BOOST_MAX, ITEM_COUNT_MAX, META_IDS_MAX, KILLS_MAX,
} from "./constants.js";
import type { ForgedGun, GunPet, PlayerDoc, SavedPet } from "./db.js";

export function finite(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}
export function clampNum(v: number, max: number): number {
  return Math.min(max, Math.max(0, v));
}
export function clampInt(v: number, max: number, min = 0): number {
  return Math.min(max, Math.max(min, Math.floor(v)));
}
function isObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}
const isId = (v: unknown): v is string => typeof v === "string" && ID_PATTERN.test(v);

// Catalog ids (boats, engines, partners, trails): slug strings, no duplicates, bounded count.
export function sanitizeIds(raw: unknown, max = OWNED_MAX): string[] {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.filter(isId))].slice(0, max);
}

// Owned pets { kind, tier, equipped, locked }: slug kinds, integer tiers, at most PETS_MAX, and no
// more than `slots` of them equipped (the extra ones are unequipped, never dropped).
export function sanitizePets(raw: unknown, slots = PET_SLOTS_MAX): SavedPet[] {
  if (!Array.isArray(raw)) return [];
  const out: SavedPet[] = [];
  let equipped = 0;
  for (const p of raw) {
    if (out.length >= PETS_MAX) break;
    if (!isObject(p) || !isId(p.kind) || !Number.isInteger(p.tier) || (p.tier as number) < 0 || (p.tier as number) >= PET_TIERS_MAX) continue;
    const on = p.equipped === true && equipped < slots;
    if (on) equipped++;
    out.push({ kind: p.kind, tier: p.tier as number, equipped: on, locked: p.locked === true });
  }
  return out;
}

// Potion counts { id: n }: slug ids, whole non-negative counts, bounded kinds.
function sanitizePotions(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!isObject(raw)) return out;
  for (const [id, n] of Object.entries(raw)) {
    if (Object.keys(out).length >= POTION_KINDS_MAX) break;
    if (isId(id) && finite(n)) out[id] = clampInt(n, POTION_COUNT_MAX);
  }
  return out;
}

// One owned list + its equipped id. The equipped one must be owned ("" = none); when this save
// doesn't carry the list, trust the id's shape only.
function ownedPair(raw: Record<string, unknown>, out: Partial<PlayerDoc>, listKey: "boats" | "engines" | "partners" | "trails", idKey: "boat" | "engine" | "partner" | "trail") {
  if (raw[listKey] !== undefined) out[listKey] = sanitizeIds(raw[listKey]);
  const id = raw[idKey];
  const owned = out[listKey];
  if (id === "") out[idKey] = "";
  else if (isId(id) && (!owned || owned.includes(id))) out[idKey] = id;
}

// The game is client-authoritative -- no server-side gameplay validation. What IS enforced:
// shape and bounds, so a malformed payload can never corrupt this player's own Mongo document.
// A forged number can only ever affect the sender's own save.
export function sanitizeProgress(raw: unknown): Partial<PlayerDoc> | null {
  if (!isObject(raw)) return null;
  const out: Partial<PlayerDoc> = {};

  if (finite(raw.trophies)) out.trophies = clampNum(raw.trophies, CURRENCY_MAX);
  if (finite(raw.gems)) out.gems = clampNum(raw.gems, CURRENCY_MAX);
  if (finite(raw.energy)) out.energy = clampNum(raw.energy, CURRENCY_MAX);
  if (finite(raw.rebirths)) out.rebirths = clampInt(raw.rebirths, REBIRTHS_MAX);
  if (typeof raw.autoRebirth === "boolean") out.autoRebirth = raw.autoRebirth;
  if (finite(raw.bestDistance)) out.bestDistance = clampNum(raw.bestDistance, DISTANCE_MAX);
  if (finite(raw.playtime)) out.playtime = clampInt(raw.playtime, PLAY_SECONDS_MAX);
  if (finite(raw.lastSeen)) out.lastSeen = clampInt(raw.lastSeen, Date.now() + 10 * 60 * 1000);

  ownedPair(raw, out, "boats", "boat");
  ownedPair(raw, out, "engines", "engine");
  ownedPair(raw, out, "partners", "partner");
  ownedPair(raw, out, "trails", "trail");

  if (finite(raw.petSlots)) out.petSlots = clampInt(raw.petSlots, PET_SLOTS_MAX, 1);
  if (finite(raw.petStorage)) out.petStorage = clampInt(raw.petStorage, PETS_MAX, 1);
  if (raw.pets !== undefined) out.pets = sanitizePets(raw.pets, out.petSlots ?? PET_SLOTS_MAX);
  if (raw.eggsSeen !== undefined) out.eggsSeen = sanitizeIds(raw.eggsSeen);
  if (raw.world === "" || isId(raw.world)) out.world = raw.world as string;
  if (raw.worldsUnlocked !== undefined) out.worldsUnlocked = sanitizeIds(raw.worldsUnlocked);

  if (finite(raw.giftTime)) out.giftTime = clampInt(raw.giftTime, PLAY_SECONDS_MAX);
  if (raw.giftsClaimed !== undefined) {
    const claimed = Array.isArray(raw.giftsClaimed) ? raw.giftsClaimed.filter((i): i is number => Number.isInteger(i) && i >= 0 && i < GIFTS_MAX) : [];
    out.giftsClaimed = [...new Set(claimed)];
  }
  if (raw.potions !== undefined) out.potions = sanitizePotions(raw.potions);
  sanitizeGunForge(raw, out);
  return out;
}

// Forged guns: well-formed entries with unique ids, at most FORGED_MAX; numbers clamped, names trimmed.
export function sanitizeForged(raw: unknown): ForgedGun[] {
  if (!Array.isArray(raw)) return [];
  const out: ForgedGun[] = [];
  const seen = new Set<string>();
  for (const g of raw) {
    if (out.length >= FORGED_MAX) break;
    if (!isObject(g) || !isId(g.id) || !(g.id as string).startsWith("f-") || seen.has(g.id as string)) continue;
    seen.add(g.id as string);
    out.push({
      id: g.id as string,
      t: isId(g.t) ? g.t : "pistol",
      r: finite(g.r) ? clampInt(g.r, RARITY_MAX) : 0,
      o: isId(g.o) ? g.o : "stone",
      n: typeof g.n === "string" ? g.n.replace(/[^\p{L}\p{N} '-]/gu, "").slice(0, 40) : "Forged Gun",
      m: finite(g.m) ? Math.max(1, clampNum(g.m, FORGED_MULT_MAX)) : 1,
      q: finite(g.q) ? clampInt(g.q, 5) : 0,
      v: finite(g.v) ? clampNum(g.v, CURRENCY_MAX) : 0,
      s: finite(g.s) ? clampInt(g.s, 1e9) : 0,
      l: g.l === true,
    });
  }
  return out;
}

// Gun Forge's own fields (client state.js snapshot()).
function sanitizeGunForge(raw: Record<string, unknown>, out: Partial<PlayerDoc>) {
  if (finite(raw.cash)) out.cash = clampNum(raw.cash, CURRENCY_MAX);
  if (finite(raw.damage)) out.damage = clampNum(raw.damage, STAT_MAX);
  if (finite(raw.level)) out.level = clampInt(raw.level, LEVEL_MAX, 1);
  if (finite(raw.xp)) out.xp = clampNum(raw.xp, STAT_MAX);
  if (finite(raw.tokens)) out.tokens = clampNum(raw.tokens, CURRENCY_MAX);
  // Ores repeat (four Stones is a full backpack), so no de-duplication here.
  if (raw.ores !== undefined) out.ores = Array.isArray(raw.ores) ? raw.ores.filter(isId).slice(0, ORES_MAX) : [];
  if (raw.upgrades !== undefined) {
    out.upgrades = Array.isArray(raw.upgrades) ? raw.upgrades.slice(0, UPGRADES_MAX).map((n) => (finite(n) ? clampInt(n, UPGRADE_BUYS_MAX) : 0)) : [];
  }
  if (raw.lanes !== undefined) {
    const idx = Array.isArray(raw.lanes) ? raw.lanes.filter((i): i is number => Number.isInteger(i) && i >= 0 && i < LANES_MAX) : [];
    out.lanes = [...new Set(idx)].sort((a, b) => a - b);
  }
  if (typeof raw.freeGun === "boolean") out.freeGun = raw.freeGun;
  if (raw.guns !== undefined) out.guns = sanitizeIds(raw.guns);
  if (raw.forged !== undefined) out.forged = sanitizeForged(raw.forged);
  if (isObject(raw.boosts)) {
    const b = raw.boosts;
    out.boosts = Object.fromEntries(Object.entries(BOOST_MAX).map(([id, max]) => [id, finite(b[id]) ? clampInt(b[id] as number, max) : 0]));
  }
  if (isId(raw.gun)) out.gun = raw.gun; // the client falls back to its starter for an id it can't equip
  if (finite(raw.lastSpin)) out.lastSpin = clampInt(raw.lastSpin, Date.now() + 10 * 60 * 1000);
  if (finite(raw.stage)) out.stage = clampInt(raw.stage, STAGE_MAX, 1);
  if (finite(raw.tutorial)) out.tutorial = clampInt(raw.tutorial, TUTORIAL_DONE);
  sanitizeMeta(raw, out);
}

// { id: number } maps with slug keys: counts (whole numbers) or timestamps.
function numRecord(raw: unknown, max: number, int = true, maxKeys = 64): Record<string, number> {
  const out: Record<string, number> = {};
  if (!isObject(raw)) return out;
  for (const [k, n] of Object.entries(raw)) {
    if (Object.keys(out).length >= maxKeys) break;
    if (isId(k) && finite(n) && n > 0) out[k] = int ? clampInt(n, max) : clampNum(n, max);
  }
  return out;
}
export function sanitizeCompanions(raw: unknown): GunPet[] {
  if (!Array.isArray(raw)) return [];
  const out: GunPet[] = [];
  const seen = new Set<string>();
  for (const p of raw) {
    if (out.length >= PETS_MAX) break;
    if (!isObject(p) || !isId(p.id) || !isId(p.k) || seen.has(p.id as string)) continue;
    seen.add(p.id as string);
    out.push({ id: p.id as string, k: p.k as string, e: p.e === true, l: p.l === true });
  }
  return out;
}
// The equipped id of a slot: "" or an owned id (when this save carries the owned list).
function equippedIn(raw: unknown, owned: string[] | undefined): string | undefined {
  if (raw === "") return "";
  if (!isId(raw)) return undefined;
  return !owned || owned.includes(raw) ? raw : "";
}

// Gun Forge's meta systems (client src/meta/): items, gear, pets, Index, loadouts.
function sanitizeMeta(raw: Record<string, unknown>, out: Partial<PlayerDoc>) {
  if (raw.items !== undefined) out.items = numRecord(raw.items, ITEM_COUNT_MAX);
  if (raw.buffs !== undefined) out.buffs = numRecord(raw.buffs, Date.now() + 400 * 86_400_000, false);
  if (raw.armor !== undefined) out.armor = sanitizeIds(raw.armor);
  const helmet = equippedIn(raw.helmet, out.armor);
  if (helmet !== undefined) out.helmet = helmet;
  const chest = equippedIn(raw.chest, out.armor);
  if (chest !== undefined) out.chest = chest;
  if (typeof raw.showHelmet === "boolean") out.showHelmet = raw.showHelmet;
  if (typeof raw.showChest === "boolean") out.showChest = raw.showChest;
  if (raw.auras !== undefined) out.auras = sanitizeIds(raw.auras);
  const aura = equippedIn(raw.aura, out.auras);
  if (aura !== undefined) out.aura = aura;
  if (raw.companions !== undefined) out.companions = sanitizeCompanions(raw.companions);
  if (isId(raw.title)) out.title = raw.title;
  if (raw.seen !== undefined) out.seen = sanitizeIds(raw.seen, META_IDS_MAX);
  if (raw.idxClaimed !== undefined) out.idxClaimed = sanitizeIds(raw.idxClaimed, META_IDS_MAX);
  if (finite(raw.idxLevel)) out.idxLevel = clampInt(raw.idxLevel, 1000);
  if (finite(raw.monClaimed)) out.monClaimed = clampInt(raw.monClaimed, 1000);
  if (raw.kills !== undefined) out.kills = numRecord(raw.kills, KILLS_MAX, true, 1000);
  if (raw.trainGun === "" || isId(raw.trainGun)) out.trainGun = raw.trainGun as string;
  if (raw.gun2 === "" || isId(raw.gun2)) out.gun2 = raw.gun2 as string;
  if (typeof raw.autoOwned === "boolean") out.autoOwned = raw.autoOwned;
  if (finite(raw.spinDeal)) out.spinDeal = clampInt(raw.spinDeal, 1e7, -1);
}
