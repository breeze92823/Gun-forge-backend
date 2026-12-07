import assert from "assert";

import { CURRENCY_MAX, FORGED_MAX, FORGED_MULT_MAX, LEVEL_MAX, ORES_MAX, RARITY_MAX, TUTORIAL_DONE } from "../src/constants.js";
import { sanitizeProgress } from "../src/sanitize.js";

describe("sanitizeProgress", () => {
  it("rejects non-objects and bounds numbers", () => {
    assert.strictEqual(sanitizeProgress(null), null);
    assert.strictEqual(sanitizeProgress([1]), null);
    const out = sanitizeProgress({ trophies: 1e40, gems: -5, energy: NaN, rebirths: 3.7, autoRebirth: "yes", hack: "x" })!;
    assert.strictEqual(out.trophies, CURRENCY_MAX);
    assert.strictEqual(out.gems, 0);
    assert.strictEqual(out.energy, undefined);
    assert.strictEqual(out.rebirths, 3);
    assert.strictEqual(out.autoRebirth, undefined);
    assert.ok(!("hack" in out));
  });

  it("keeps well-formed catalog ids and only equips an owned one", () => {
    const out = sanitizeProgress({ boats: ["raft", "canoe", "canoe", "Bad Id!", 7], boat: "canoe", engines: ["basic", "ladder-3"], engine: "ladder-9" })!;
    assert.deepStrictEqual(out.boats, ["raft", "canoe"]);
    assert.strictEqual(out.boat, "canoe");
    assert.deepStrictEqual(out.engines, ["basic", "ladder-3"]);
    assert.strictEqual(out.engine, undefined);
    assert.strictEqual(sanitizeProgress({ partner: "" })!.partner, "");
    assert.strictEqual(sanitizeProgress({ trail: "waterRipple" })!.trail, "waterRipple");
  });

  it("keeps well-formed pets and caps the equipped ones at the slots", () => {
    const out = sanitizeProgress({
      petSlots: 2,
      pets: [
        { kind: "dog", tier: 0, equipped: true, locked: false },
        { kind: "cat", tier: 1.5, equipped: true },
        { kind: "Bad Id!", tier: 0 },
        { kind: "fox", tier: 2, equipped: true, locked: true },
        { kind: "bear", tier: 0, equipped: true },
        "x",
      ],
    })!;
    assert.deepStrictEqual(sanitizeProgress({ eggsSeen: ["dog", "dog", "Bad Id!", "dragon"] })!.eggsSeen, ["dog", "dragon"]);
    const worlds = sanitizeProgress({ world: "city", worldsUnlocked: ["city", "city", "Bad Id!"] })!;
    assert.deepStrictEqual([worlds.world, worlds.worldsUnlocked], ["city", ["city"]]);
    assert.strictEqual(sanitizeProgress({ world: "Bad World!" })!.world, undefined);
    assert.deepStrictEqual(out.pets, [
      { kind: "dog", tier: 0, equipped: true, locked: false },
      { kind: "fox", tier: 2, equipped: true, locked: true },
      { kind: "bear", tier: 0, equipped: false, locked: false },
    ]);
  });

  it("bounds the Online Gifts state", () => {
    const out = sanitizeProgress({ giftTime: -4, giftsClaimed: [0, 0, 3, 99, "1"], potions: { golden: 2.9, "bad id": 1, doubleWin: "x" } })!;
    assert.strictEqual(out.giftTime, 0);
    assert.deepStrictEqual(out.giftsClaimed, [0, 3]);
    assert.deepStrictEqual(out.potions, { golden: 2 });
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
});
