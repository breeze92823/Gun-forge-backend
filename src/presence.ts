import { AVATAR_MAX_LEN, ID_PATTERN, POSE_BOUNDS, PRESENCE_PETS_MAX } from "./constants.js";
import type { PlayerState } from "./rooms/schema/WorldState.js";

// Presence: what the other clients need to draw a player (client multiplayer/). Relayed through the
// roster as sent, only bounded here -- like the rest of the game it is client-authoritative and
// purely cosmetic.

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const isId = (v: unknown): v is string => typeof v === "string" && ID_PATTERN.test(v);
// The held gun: a catalog id, or a forged gun's look "f:type:rarity:ore:seed".
const GUN_LOOK = /^[A-Za-z0-9_:-]{1,48}$/;

// `pose` { x, y, z, yaw, speed }: feet position, heading (rad) and ground speed (m/s).
export function applyPose(p: PlayerState, msg: unknown): void {
  if (!msg || typeof msg !== "object") return;
  const m = msg as Record<string, unknown>;
  const { xyz, speed } = POSE_BOUNDS;
  if (finite(m.x)) p.x = clamp(m.x, -xyz, xyz);
  if (finite(m.y)) p.y = clamp(m.y, -xyz, xyz);
  if (finite(m.z)) p.z = clamp(m.z, -xyz, xyz);
  if (finite(m.yaw)) p.yaw = Math.atan2(Math.sin(m.yaw), Math.cos(m.yaw));
  if (finite(m.speed)) p.speed = clamp(m.speed, 0, speed);
}

// A playing Boxity emote: catalogue id, plus a counter so the same one can play again.
const EMOTE = /^([A-Za-z0-9]{1,40}(:\d{1,4})?)?$/;

// `loadout` { area, gun, title, aura, helmet, chest, pets: [kind] }: where the player is (clients
// only draw players in the hub) and the equipped look ("" = none). Pets travel joined by commas,
// capped at PRESENCE_PETS_MAX.
export function applyLoadout(p: PlayerState, msg: unknown): void {
  if (!msg || typeof msg !== "object") return;
  const m = msg as Record<string, unknown>;
  for (const key of ["area", "title", "aura", "helmet", "chest"] as const) {
    const v = m[key];
    if (v === "" || isId(v)) p[key] = v as string;
  }
  if (m.gun === "" || (typeof m.gun === "string" && GUN_LOOK.test(m.gun))) p.gun = m.gun;
  if (typeof m.emote === "string" && EMOTE.test(m.emote)) p.emote = m.emote;
  if (Array.isArray(m.pets)) p.pets = m.pets.filter(isId).slice(0, PRESENCE_PETS_MAX).join(",");
}

// `setAvatar` { avatar }: the Bloxity look as an opaque JSON string ("" = default), length-capped.
export function applyAvatar(p: PlayerState, msg: unknown): void {
  const a = (msg as { avatar?: unknown })?.avatar;
  if (typeof a === "string" && a.length <= AVATAR_MAX_LEN) p.avatar = a;
}
