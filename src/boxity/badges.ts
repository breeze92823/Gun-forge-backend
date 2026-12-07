import { boxity, hosted, post } from "./env.js";

// Game Ribbons: declared when the server starts, awarded from the account's saved progress. Boxity
// draws the popup. Keys are permanent: never rename or reuse one. Only runs on Boxity hosting.
type Save = Record<string, unknown>;
const n = (s: Save, key: string) => (typeof s[key] === "number" ? (s[key] as number) : 0);

export const BADGES = [
  { key: "welcome", name: "Welcome to the Forge", description: "Join the game.", icon: "👋", rarity: "common", earned: () => true },
  { key: "first_gun", name: "First Gun", description: "Forge your first gun.", icon: "🔨", rarity: "common", earned: (s: Save) => n(s, "forges") >= 1 },
  { key: "first_boss", name: "Boss Slayer", description: "Defeat the Stage 5 boss.", icon: "👑", rarity: "uncommon", earned: (s: Save) => n(s, "stage") >= 6 },
  { key: "stage_10", name: "Deep Delver", description: "Clear Stage 10.", icon: "⚔️", rarity: "rare", earned: (s: Save) => n(s, "stage") >= 11 },
  { key: "stage_20", name: "Dungeon Veteran", description: "Clear Stage 20.", icon: "🛡️", rarity: "epic", earned: (s: Save) => n(s, "stage") >= 21 },
  { key: "final_stage", name: "End of the Line", description: "Reach Stage 30.", icon: "🏆", rarity: "legendary", earned: (s: Save) => n(s, "stage") >= 30 },
  { key: "master_smith", name: "Master Smith", description: "Forge 100 guns.", icon: "⚒️", rarity: "epic", earned: (s: Save) => n(s, "forges") >= 100 },
  { key: "reborn", name: "Reborn", description: "Rebirth for the first time.", icon: "✨", rarity: "rare", earned: (s: Save) => n(s, "rebirths") >= 1 },
] as const;

const base = () => `/v1/game-badges/hosted/${boxity.gameId()}`;
const withSlug = (body: object) => ({ ...(process.env.BLOXITY_GAME_SLUG && { gameSlug: process.env.BLOXITY_GAME_SLUG }), ...body });
const owned = new Map<string, Set<string>>(); // account id -> badge keys it has
let off = false // the dev channel is refused (403) on production: stop asking

async function call(path: string, body: object) {
  if (off || !hosted()) return null;
  const res = await post(`${base()}/${path}`, withSlug(body), boxity.reportToken());
  if (res.status === 403) {
    off = true;
    console.warn("[badges] refused (403): ribbons are off for this server");
  }
  return res.status >= 200 && res.status < 300 ? res.body : null;
}

export async function declareBadges(): Promise<void> {
  if (!hosted()) return;
  const badges = BADGES.map(({ key, name, description, icon, rarity }) => ({ key, name, description, icon, rarity }));
  if (!(await call("declare", { badges })) && !off) setTimeout(() => void declareBadges(), 30_000).unref();
}

// On load: asks what the account has (this also counts it as a player), then awards what it reached.
export async function joinBadges(userId: string, save: Save | null): Promise<void> {
  const res = await call("owned", { userIds: [`legion_${userId}`] });
  if (!res) return;
  owned.set(userId, new Set<string>(res.owned?.[`legion_${userId}`] ?? res.owned?.[userId] ?? []));
  await checkBadges(userId, save ?? {});
}

export async function checkBadges(userId: string, save: Save): Promise<void> {
  const have = owned.get(userId);
  if (!have) return;
  const keys = BADGES.filter((b) => !have.has(b.key) && b.earned(save)).map((b) => b.key);
  if (!keys.length) return;
  for (const k of keys) have.add(k); // sent once
  const res = await call("award", { awards: keys.map((key) => ({ userId: `legion_${userId}`, key })) });
  if (!res) for (const k of keys) have.delete(k); // retried with the next save
}

export const forgetBadges = (userId: string) => owned.delete(userId);
