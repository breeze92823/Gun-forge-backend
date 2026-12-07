import { ADVENT_DAYS, ADVENT_GIFTS } from "./constants.js";
import type { PlayerDoc } from "./db.js";

// Advent Calendar (client meta/advent.js) on the SERVER's clock: door d opens on December d (UTC).
// A door from an earlier December day is frozen: opening it needs `thaw` (the client paid Cash for
// it first and refunds on a refusal). A present (ADVENT_GIFTS day) opens once every door 1..day is
// open. Nothing opens outside December; a new year starts a fresh calendar. Like the Daily Reward,
// these doc fields are written by the server only, and the client grants the reward on ok.
export interface AdventState {
  year: number;
  opened: number[]; // door days opened this year
  gifts: number[]; // present days opened this year
}

const DAY_MS = 86_400_000;
// The calendar's day: 1..31 during December (UTC), else 0.
export function adventToday(now = Date.now()): number {
  const d = new Date(now);
  return d.getUTCMonth() === 11 ? d.getUTCDate() : 0;
}

const days = (raw: unknown, ok: (n: number) => boolean) =>
  Array.isArray(raw) ? [...new Set(raw.filter((i): i is number => Number.isInteger(i) && ok(i)))].sort((a, b) => a - b) : [];

export function readAdvent(doc: Partial<PlayerDoc> | null, now = Date.now()): AdventState {
  const year = new Date(now).getUTCFullYear();
  if (!doc || doc.adventYear !== year) return { year, opened: [], gifts: [] };
  return {
    year,
    opened: days(doc.adventOpened, (i) => i >= 1 && i <= ADVENT_DAYS),
    gifts: days(doc.adventGifts, (i) => ADVENT_GIFTS.includes(i)),
  };
}

// A new year while online: start over. True when the state changed.
export function rollAdvent(s: AdventState, now = Date.now()): boolean {
  const year = new Date(now).getUTCFullYear();
  if (s.year === year) return false;
  Object.assign(s, { year, opened: [], gifts: [] });
  return true;
}

export type AdventRefusal = "season" | "bad" | "opened" | "locked" | "frozen";
// Opens door `day`. Returns null when opened, else why not.
export function openDoor(s: AdventState, day: unknown, thaw: boolean, now = Date.now()): AdventRefusal | null {
  const today = adventToday(now);
  if (!today) return "season";
  if (!Number.isInteger(day) || (day as number) < 1 || (day as number) > ADVENT_DAYS) return "bad";
  const d = day as number;
  if (s.opened.includes(d)) return "opened";
  if (d > today) return "locked";
  if (d < today && !thaw) return "frozen";
  s.opened.push(d);
  s.opened.sort((a, b) => a - b);
  return null;
}

// Opens the present of `day` once doors 1..day are all open.
export function openGift(s: AdventState, day: unknown): AdventRefusal | null {
  if (!Number.isInteger(day) || !ADVENT_GIFTS.includes(day as number)) return "bad";
  const d = day as number;
  if (s.gifts.includes(d)) return "opened";
  for (let i = 1; i <= d; i++) if (!s.opened.includes(i)) return "locked";
  s.gifts.push(d);
  s.gifts.sort((a, b) => a - b);
  return null;
}

export function adventView(s: AdventState, now = Date.now()) {
  return { year: s.year, today: adventToday(now), opened: [...s.opened], gifts: [...s.gifts], nextAt: (Math.floor(now / DAY_MS) + 1) * DAY_MS, serverTime: now };
}
export const adventFields = (s: AdventState) => ({ adventYear: s.year, adventOpened: [...s.opened], adventGifts: [...s.gifts] });
