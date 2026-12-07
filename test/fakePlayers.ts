import type { Collection } from "mongodb";

import type { PlayerDoc } from "../src/db.js";

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Just what WorldRoom calls: findOne(), deleteOne() and updateOne() (upsert, $set, $max, $setOnInsert), plus the
// leaderboard's find({ f: { $gt }, _id: { $not } }).sort({ f: -1 }).limit(n).toArray() and countDocuments().
// Reads wait for release(), so a test registers its message handlers before the load answers.
type Filter = Record<string, { $gt?: number; $not?: RegExp }>;
const matches = (filter: Filter) => (d: any) =>
  Object.entries(filter).every(([f, c]) => (c.$not ? !c.$not.test(d[f]) : d[f] > c.$gt!));

export function fakePlayers(seed: PlayerDoc[] = []) {
  const docs = new Map<string, PlayerDoc>(seed.map((d) => [d._id, d]));
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const fake = {
    docs,
    gate,
    release,
    async findOne(filter: { _id: string }) {
      await gate;
      return docs.get(filter._id) ?? null;
    },
    async deleteOne(filter: { _id: string }) {
      return { deletedCount: docs.delete(filter._id) ? 1 : 0 };
    },
    find(filter: Filter) {
      let rows = [...docs.values()].filter(matches(filter));
      const cursor = {
        sort(by: Record<string, number>) {
          const [f, dir] = Object.entries(by)[0];
          rows = rows.sort((a: any, b: any) => dir * ((a[f] ?? 0) - (b[f] ?? 0)));
          return cursor;
        },
        limit(n: number) {
          rows = rows.slice(0, n);
          return cursor;
        },
        toArray: async () => rows,
      };
      return cursor;
    },
    async countDocuments(filter: Filter) {
      return [...docs.values()].filter(matches(filter)).length;
    },
    async updateOne(filter: { _id: string }, update: any, options: any) {
      const existing = docs.get(filter._id);
      if (!existing && !options?.upsert) return { modifiedCount: 0 };
      const next: any = { ...(existing ?? { _id: filter._id, ...(update.$setOnInsert ?? {}) }), ...(update.$set ?? {}) };
      for (const [k, v] of Object.entries(update.$max ?? {})) next[k] = Math.max(next[k] ?? -Infinity, v as number);
      docs.set(filter._id, next);
      return { modifiedCount: 1 };
    },
  };
  return fake as unknown as Collection<PlayerDoc> & { docs: Map<string, PlayerDoc>; gate: Promise<void>; release: () => void };
}
