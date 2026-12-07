import assert from "assert";

import { CURRENCY_MAX, FORGED_MAX, FORGED_MULT_MAX, LEVEL_MAX, ORES_MAX, RARITY_MAX, TUTORIAL_DONE } from "../src/constants.js";
import { sanitizeProgress } from "../src/sanitize.js";

describe("sanitizeProgress", () => {
  it("rejects non-objects and bounds numbers", () => {
    assert.strictEqual(sanitizeProgress(null), null);
    assert.strictEqual(sanitizeProgress([1]), null);
    const out = sanitizeProgress({ cash: 1e40, tokens: -5, xp: NaN, rebirths: 3.7, autoRebirth: "yes", playtime: -4, forges: 2.9, hack: "x" })!;
    assert.strictEqual(out.cash, CURRENCY_MAX);
    assert.strictEqual(out.tokens, 0);
    assert.strictEqual(out.xp, undefined);
    assert.strictEqual(out.rebirths, 3);
    assert.strictEqual(out.autoRebirth, undefined);
    assert.deepStrictEqual([out.playtime, out.forges], [0, 2]);
    assert.ok(!("hack" in out));
  });

  it("bounds Gun Forge's own fields", () => {
    const out = sanitizeProgress({
      cash: 1e40, damage: -3, level: 1e9, xp: 12.5, tokens: 4,
      ores: ["stone", "stone", "Bad Id!", 3, ...Array(100).fill("iron")],
      upgrades: [2, -1, "x", 3.9], lanes: [0, 1, 1, 99, -2, 2.5, 4],
      freeGun: true, guns: ["candy", "candy", "no way"], gun: "candy",
      stage: 0, tutorial: 99,
    })!;
    assert.strictEqual(out.cash, CURRENCY_MAX);
    assert.strictEqual(out.damage, 0);
    assert.strictEqual(out.level, LEVEL_MAX);
    assert.strictEqual(out.xp, 12.5);
    assert.strictEqual(out.ores!.length, ORES_MAX);
    assert.deepStrictEqual(out.ores!.slice(0, 3), ["stone", "stone", "iron"], "repeats are kept, junk is dropped");
    assert.deepStrictEqual(out.upgrades, [2, 0, 0, 3]);
    assert.deepStrictEqual(out.lanes, [0, 1, 4]);
    assert.strictEqual(out.freeGun, true);
    assert.deepStrictEqual(out.guns, ["candy"]);
    assert.strictEqual(out.gun, "candy");
    assert.strictEqual(out.stage, 1, "stages start at 1");
    assert.strictEqual(out.tutorial, TUTORIAL_DONE);
  });

  it("bounds forged guns", () => {
    const good = { id: "f-abc123", t: "rifle", r: 3, o: "frost", n: "Rime Carbine", m: 4.2, q: 4, v: 900, s: 12345, l: true };
    const out = sanitizeProgress({
      gun: "f-abc123",
      forged: [
        good,
        { ...good }, // duplicate id
        { ...good, id: "candy" }, // not a forged id
        { id: "f-zzz999", t: "Bad Type!", r: 99, o: 5, n: "<b>Evil</b>" + "x".repeat(80), m: 1e9, q: -2, v: -5, s: 1.5, l: "yes" },
        "junk",
        ...Array.from({ length: 100 }, (_, i) => ({ ...good, id: `f-n${i}` })),
      ],
    })!;
    assert.strictEqual(out.gun, "f-abc123");
    assert.strictEqual(out.forged!.length, FORGED_MAX);
    assert.deepStrictEqual(out.forged![0], good);
    const bad = out.forged![1];
    assert.strictEqual(bad.id, "f-zzz999");
    assert.strictEqual(bad.t, "pistol");
    assert.strictEqual(bad.r, RARITY_MAX);
    assert.strictEqual(bad.o, "stone");
    assert.ok(bad.n.length <= 40 && !bad.n.includes("<"), "names are trimmed and stripped");
    assert.strictEqual(bad.m, FORGED_MULT_MAX);
    assert.strictEqual(bad.q, 0);
    assert.strictEqual(bad.v, 0);
    assert.strictEqual(bad.l, false);
    assert.deepStrictEqual(sanitizeProgress({ forged: "nope" })!.forged, []);
  });

  it("bounds Upgrade stall boosts", () => {
    const out = sanitizeProgress({ boosts: { bag: 99, luck: 3.7, train: -4, speed: "x", hack: 5 } })!;
    assert.deepStrictEqual(out.boosts, { bag: 40, luck: 3, train: 0, speed: 0 });
  });
});

describe("sanitize gun forge meta", () => {
  it("bounds items, gear, pets and the Index", () => {
    const out = sanitizeProgress({
      items: { dmg: 3.7, "bad key!": 4, luck: -2 },
      buffs: { dmg: Date.now() + 1000, cash: 1e20 },
      armor: ["tideCrest", "tideCrest", "<x>"],
      helmet: "aquaScales",
      chest: "tideCrest",
      auras: ["snowfall"],
      aura: "snowfall",
      companions: [{ id: "p-a", k: "pup", e: true }, { id: "p-a", k: "fox" }, { id: 5, k: "x" }],
      seen: ["w-rifle-3", "o-stone"],
      kills: { "1": 4, "2": -1 },
      idxLevel: 2.9,
      trainGun: "f-abc",
      spinDeal: -1,
      adventOpened: [1, 2],
    })!;
    assert.deepStrictEqual(out.items, { dmg: 3 });
    assert.ok(out.buffs!.cash! < 1e15);
    assert.deepStrictEqual(out.armor, ["tideCrest"]);
    assert.strictEqual(out.helmet, "", "not owned");
    assert.strictEqual(out.chest, "tideCrest");
    assert.strictEqual(out.aura, "snowfall");
    assert.deepStrictEqual(out.companions, [{ id: "p-a", k: "pup", e: true, l: false }]);
    assert.deepStrictEqual(out.kills, { "1": 4 });
    assert.strictEqual(out.idxLevel, 2);
    assert.strictEqual(out.trainGun, "f-abc");
    assert.strictEqual((out as any).adventOpened, undefined, "server-only");
  });

  it("keeps Workshop levels, Enchant perks and quest counters, bounded", () => {
    const out = sanitizeProgress({
      forged: [
        { id: "f-aaaaaa", t: "rifle", r: 4, o: "gold", n: "Gun", m: 6, q: 4, v: 100, s: 1, l: false, u: 250, ec: 3.7,
          e: [{ k: "dmg", v: 0.12, t: 2 }, { k: "Bad Id!", v: 1, t: 0 }, { k: "crit", v: 99, t: 20 }] },
        { id: "f-bbbbbb", t: "rifle", r: 1, o: "iron", n: "Plain", m: 2, q: 3, v: 10, s: 2, l: false, u: 0, e: [] },
      ],
      quests: { d: "d20431", dn: { kill: 12, forge: -3 }, dc: [0, 2, 2, 9, 40], w: "nope!", wn: { train: 1e12 }, ws: 999 },
    })!;
    const [a, b] = out.forged!;
    assert.strictEqual(a.u, 100);
    assert.strictEqual(a.ec, 3);
    assert.deepStrictEqual(a.e, [{ k: "dmg", v: 0.12, t: 2 }, { k: "crit", v: 10, t: 9 }]);
    assert.ok(!("u" in b) && !("e" in b) && !("ec" in b), "unused extras are left out");
    assert.deepStrictEqual(out.quests, { d: "d20431", dn: { kill: 12 }, dc: [0, 2, 9], w: "", wn: { train: 1e9 }, ws: 64 });
  });
});
