import assert from "assert";
import type { ColyseusTestServer } from "@colyseus/testing";

import type appConfig from "../src/app.config.js";
import { WorldState } from "../src/rooms/schema/WorldState.js";
import { __setPlayersForTest, type PlayerDoc } from "../src/db.js";
import { SPIN_CAP, SPIN_EVERY_MS, SPIN_PITY, SPIN_START, SPIN_WEDGES } from "../src/constants.js";
import { accrue, rollWedge, spinOnce, spinStateFrom } from "../src/spin.js";
import { testServer } from "./server.js";
import { fakePlayers, sleep } from "./fakePlayers.js";

describe("spin wheel", () => {
  let colyseus: ColyseusTestServer<typeof appConfig>;
  before(async () => (colyseus = await testServer()));
  beforeEach(async () => await colyseus.cleanup());
  afterEach(() => __setPlayersForTest(null));

  it("accrues one free spin per interval up to the cap", () => {
    const s = { spins: 0, nextAt: 1000, pity: 0 };
    accrue(s, 999);
    assert.strictEqual(s.spins, 0);
    accrue(s, 1000 + SPIN_EVERY_MS);
    assert.strictEqual(s.spins, 2);
    assert.strictEqual(s.nextAt, 1000 + 2 * SPIN_EVERY_MS);
    accrue(s, 1e15);
    assert.strictEqual(s.spins, SPIN_CAP);
    assert.strictEqual(s.nextAt, 1e15 + SPIN_EVERY_MS, "the clock waits while capped");
  });

  it("starts new players with SPIN_START spins and caps a bogus saved clock", () => {
    assert.strictEqual(spinStateFrom(null, 0).spins, SPIN_START);
    const s = spinStateFrom({ spins: 0, spinAt: 1e18 }, 5000);
    assert.strictEqual(s.nextAt, 5000 + SPIN_EVERY_MS);
  });

  it("rolls wedges by weight", () => {
    assert.strictEqual(rollWedge(0).id, SPIN_WEDGES[0].id);
    assert.strictEqual(rollWedge(0.9999999).id, "power");
    assert.strictEqual(rollWedge(0.2).id, "cash");
  });

  it("guarantees the exclusive after SPIN_PITY misses and pays the free spin itself", () => {
    const s = { spins: 1000, nextAt: 0, pity: 0 };
    for (let i = 0; i < SPIN_PITY - 1; i++) assert.notStrictEqual(spinOnce(s, 0, 0.2).id, "exclusive");
    assert.strictEqual(s.pity, SPIN_PITY - 1);
    assert.strictEqual(spinOnce(s, 0, 0.2).id, "exclusive", "pity");
    assert.strictEqual(s.pity, 0);
    const before = s.spins;
    assert.strictEqual(spinOnce(s, 0, 0.9).id, "spin");
    assert.strictEqual(s.spins, before, "used one, won one back");
  });

  it("spends a spin, rolls the prize on the server and saves the count", async () => {
    const fake = fakePlayers([{ _id: "s1", trophies: 5, spins: 2, spinAt: Date.now() + 60_000, version: 1, updatedAt: new Date() }]);
    __setPlayersForTest(fake);
    const room = await colyseus.createRoom<WorldState>("world", {});
    const c = await colyseus.connectTo(room, { userId: "s1" });
    const got: any[] = [];
    let state: any = null;
    c.onMessage("progress", () => {});
    c.onMessage("spins", (m: any) => (state = m));
    c.onMessage("spinResult", (m: any) => got.push(m));
    c.onMessage("daily", () => {});
    fake.release();
    await sleep(150);
    assert.strictEqual(state?.spins, 2);

    // Spin until none are left (a "spin" prize gives one back).
    for (let i = 0; i < 40 && !got.some((g) => !g.ok); i++) {
      c.send("spin");
      await sleep(40);
    }
    assert.ok(got[0].ok);
    assert.ok(SPIN_WEDGES.some((w) => w.id === got[0].id));
    const last = got[got.length - 1];
    assert.deepStrictEqual([last.ok, last.reason], [false, "none"]);
    assert.strictEqual(got.filter((g) => g.ok).length, 2 + got.filter((g) => g.id === "spin").length);
    assert.strictEqual(fake.docs.get("s1")?.spins, 0);
    assert.strictEqual(fake.docs.get("s1")?.spinPity, got.filter((g) => g.ok).length);

    // Bought spins: only the allowed amounts.
    const bought: any[] = [];
    c.onMessage("buySpinsResult", (m: any) => bought.push(m));
    c.send("buySpins", { n: 3 });
    c.send("buySpins", { n: 7 });
    await sleep(150);
    assert.deepStrictEqual(bought.map((b) => `${b.n}:${b.ok}`).sort(), ["3:true", "7:false"]);
    assert.strictEqual(fake.docs.get("s1")?.spins, 3);
    c.send("buySpins", { n: -3 });
    await sleep(100);
    assert.strictEqual(fake.docs.get("s1")?.spins, 3);
    assert.strictEqual(fake.docs.get("s1")?.trophies, 5, "the rest of the save is untouched");

    // A client save can't hand itself spins.
    c.send("saveProgress", { spins: 99, spinAt: 0 });
    await sleep(150);
    assert.strictEqual(fake.docs.get("s1")?.spins, 3);
  });

  it("lets a guest spin without saving anything", async () => {
    const fake = fakePlayers();
    __setPlayersForTest(fake);
    const room = await colyseus.createRoom<WorldState>("world", {});
    const c = await colyseus.connectTo(room, { userId: "guest-q" });
    let res: any = null;
    c.onMessage("noProgress", () => {});
    c.onMessage("spins", () => {});
    c.onMessage("spinResult", (m: any) => (res = m));
    c.onMessage("daily", () => {});
    fake.release();
    await sleep(150);
    c.send("spin");
    await sleep(150);
    assert.ok(res?.ok);
    assert.ok(res.spins === SPIN_START - 1 || res.id === "spin");
    assert.strictEqual(fake.docs.size, 0);
  });
});
