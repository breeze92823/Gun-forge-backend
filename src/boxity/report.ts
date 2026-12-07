import { boxity, hosted, post } from "./env.js";

// Leaderboard scores and profile stats, sent from the server's own copy of each account's save
// (never straight from a message), every REPORT_EVERY_MS and once on shutdown. Only runs on Boxity
// hosting. Board ids must match the client's platform/leaderboards.js.
const REPORT_EVERY_MS = 60_000;
const BATCH = 200;

const BOARDS = [
  { id: "damage", label: "Damage", format: "compact" },
  { id: "stage", label: "Highest Stage", format: "number" },
  { id: "forges", label: "Guns Forged", format: "compact" },
  { id: "rebirths", label: "Rebirths", format: "number" },
];
// `max`: Boxity rejects a stat above its ceiling, so such a value is left out.
const STATS = [
  { key: "stage", label: "Highest Stage", type: "number", max: 1e9 },
  { key: "damage", label: "Damage", type: "number", max: 1e9 },
  { key: "forges", label: "Guns Forged", type: "number", max: 1e9 },
  { key: "rebirths", label: "Rebirths", type: "number", max: 1e9 },
  { key: "cash", label: "Cash", type: "currency", max: 1e12 },
  { key: "playtime", label: "Time Played", type: "seconds", max: 31_536_000_000 },
];

type Values = Record<string, number>;
const dirty = new Map<string, Values>(); // account id -> latest values, until sent

// Remembers an account's values from its save (loaded or just stored).
export function noteProgress(userId: string, save: Record<string, unknown> | null | undefined): void {
  if (!hosted() || !userId || !save) return;
  const values: Values = { ...dirty.get(userId) };
  for (const { key } of STATS) {
    const v = save[key];
    if (typeof v === "number" && Number.isFinite(v) && v >= 0) values[key] = v;
  }
  dirty.set(userId, values);
}

export async function flushReports(): Promise<void> {
  if (!hosted() || !dirty.size) return;
  const entries = [...dirty].map(([id, values]) => ({ userId: `legion_${id}`, values }));
  dirty.clear();
  const base = `/v1/games/${boxity.gameId()}`;
  const token = boxity.reportToken();
  const definitions = STATS.map(({ key, label, type }, sortOrder) => ({ key, label, type, sortOrder }));
  for (let i = 0; i < entries.length; i += BATCH) {
    const players = entries.slice(i, i + BATCH).map((p) => ({
      userId: p.userId,
      values: Object.fromEntries(STATS.filter((s) => p.values[s.key] !== undefined && p.values[s.key] <= s.max).map((s) => [s.key, p.values[s.key]])),
    }));
    const res = await post(`${base}/stats`, { definitions, players }, token);
    console.info("[boxity] stats", res.status, JSON.stringify(res.body));
  }
  // The starting values (stage 1, nothing forged) are not scores.
  const scores = entries.flatMap((p) =>
    BOARDS.filter((b) => (p.values[b.id] ?? 0) > (b.id === "stage" ? 1 : 0)).map((b) => ({ board: b.id, userId: p.userId, score: Math.floor(p.values[b.id]) })),
  );
  for (let i = 0; i < scores.length; i += BATCH) {
    const res = await post(`/v1/leaderboards/hosted/${boxity.gameId()}/report`, { boards: BOARDS, scores: scores.slice(i, i + BATCH) }, token);
    if (res.status !== 200) console.warn("[boxity] leaderboard report", res.status, JSON.stringify(res.body));
  }
}

export function installReporter(): void {
  if (!hosted()) return;
  setInterval(() => void flushReports(), REPORT_EVERY_MS).unref();
  process.once("SIGTERM", () => void flushReports());
}
