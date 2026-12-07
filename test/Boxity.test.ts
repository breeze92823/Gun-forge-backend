import assert from "node:assert";

import { verifyIdentity } from "../src/boxity/auth.js";
import { verifyAdToken } from "../src/boxity/ads.js";
import { checkBadges, forgetBadges, joinBadges } from "../src/boxity/badges.js";
import { flushReports, noteProgress } from "../src/boxity/report.js";

// The server-to-Boxity calls against a stubbed fetch: nothing leaves the machine.
describe("boxity", () => {
  const realFetch = globalThis.fetch;
  let calls: { url: string; body: any; auth: string }[] = [];
  let answer: (url: string) => { status: number; body: unknown };

  beforeEach(() => {
    calls = [];
    answer = () => ({ status: 200, body: {} });
    globalThis.fetch = (async (url: string, init: any) => {
      calls.push({ url: String(url), body: JSON.parse(init.body), auth: init.headers.authorization ?? "" });
      const { status, body } = answer(String(url));
      return new Response(JSON.stringify(body), { status });
    }) as typeof fetch;
    process.env.BLOXITY_API_URL = "https://api.test";
    process.env.BLOXITY_GAME_ID = "gf";
    process.env.BLOXITY_REPORT_TOKEN = "report-token";
  });

  after(() => {
    globalThis.fetch = realFetch;
    delete process.env.BLOXITY_API_URL;
    delete process.env.BLOXITY_GAME_ID;
    delete process.env.BLOXITY_REPORT_TOKEN;
  });

  it("takes an account id only from Boxity's answer", async () => {
    answer = () => ({ status: 200, body: { valid: true, user: { _id: "abc" } } });
    assert.strictEqual(await verifyIdentity("jwt"), "abc");
    assert.strictEqual(calls[0].auth, "Bearer jwt");
    assert.strictEqual(await verifyIdentity(""), "", "no token is a guest");
    answer = () => ({ status: 401, body: {} });
    assert.strictEqual(await verifyIdentity("bad"), "", "a refused token is a guest");
    answer = () => ({ status: 503, body: {} });
    assert.strictEqual(await verifyIdentity("jwt"), null, "unreachable: neither guest nor account");
  });

  it("grants an ad reward only for a valid token", async () => {
    answer = () => ({ status: 200, body: { valid: true } });
    assert.strictEqual(await verifyAdToken("t"), true);
    assert.strictEqual(await verifyAdToken(""), false);
    answer = () => ({ status: 200, body: { valid: false, reason: "unknown" } });
    assert.strictEqual(await verifyAdToken("t"), false);
  });

  it("reports stats and scores as legion_ accounts, leaving out values over a ceiling", async () => {
    noteProgress("abc", { stage: 7, damage: 500, cash: 5e20, forges: 0 });
    await flushReports();
    const stats = calls.find((c) => c.url.endsWith("/v1/games/gf/stats"))!;
    assert.strictEqual(stats.body.players[0].userId, "legion_abc");
    assert.strictEqual(stats.body.players[0].values.cash, undefined);
    const board = calls.find((c) => c.url.endsWith("/v1/leaderboards/hosted/gf/report"))!;
    assert.deepStrictEqual(board.body.scores.map((s: any) => s.board).sort(), ["damage", "stage"]);
  });

  it("awards each reached ribbon once", async () => {
    answer = (url) => ({ status: 200, body: url.endsWith("/owned") ? { owned: { legion_abc: ["welcome"] } } : {} });
    await joinBadges("abc", { forges: 1, stage: 6 });
    const award = () => calls.filter((c) => c.url.endsWith("/award"));
    assert.deepStrictEqual(award()[0].body.awards.map((a: any) => a.key), ["first_gun", "first_boss"]);
    await checkBadges("abc", { forges: 1, stage: 6 });
    assert.strictEqual(award().length, 1);
    forgetBadges("abc");
  });
});
