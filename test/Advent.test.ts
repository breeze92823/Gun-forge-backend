import assert from "assert";
import type { ColyseusTestServer } from "@colyseus/testing";

import type appConfig from "../src/app.config.js";
import { WorldState } from "../src/rooms/schema/WorldState.js";
import { __setPlayersForTest } from "../src/db.js";
import { adventToday, openDoor, openGift, readAdvent, rollAdvent } from "../src/advent.js";
import { fakePlayers, sleep } from "./fakePlayers.js";
import { testServer } from "./server.js";

const dec = (d: number, y = 2026) => Date.UTC(y, 11, d, 12);

describe("advent calendar rules", () => {
  it("only runs in December", () => {
    assert.strictEqual(adventToday(Date.UTC(2026, 10, 30)), 0);
    assert.strictEqual(adventToday(dec(7)), 7);
    assert.strictEqual(openDoor(readAdvent(null, Date.UTC(2026, 0, 3)), 1, false, Date.UTC(2026, 0, 3)), "season");
  });

  it("opens today's door, freezes missed ones and locks future ones", () => {
    const s = readAdvent(null, dec(7));
    assert.strictEqual(openDoor(s, 7, false, dec(7)), null);
    assert.strictEqual(openDoor(s, 7, false, dec(7)), "opened");
    assert.strictEqual(openDoor(s, 8, true, dec(7)), "locked");
    assert.strictEqual(openDoor(s, 5, false, dec(7)), "frozen");
    assert.strictEqual(openDoor(s, 5, true, dec(7)), null, "a thaw opens a missed day");
    assert.strictEqual(openDoor(s, 26, true, dec(27)), "bad");
    assert.deepStrictEqual(s.opened, [5, 7]);
  });

  it("opens a present once every door up to it is open, and resets each year", () => {
    const s = readAdvent(null, dec(7));
    for (let d = 1; d < 7; d++) openDoor(s, d, true, dec(7));
    assert.strictEqual(openGift(s, 7), "locked");
    openDoor(s, 7, false, dec(7));
    assert.strictEqual(openGift(s, 6), "bad");
    assert.strictEqual(openGift(s, 7), null);
    assert.strictEqual(openGift(s, 7), "opened");
    assert.strictEqual(readAdvent({ adventYear: 2025, adventOpened: [1] }, dec(3)).opened.length, 0, "last year's calendar");
    assert.ok(rollAdvent(s, dec(2, 2027)));
    assert.deepStrictEqual([s.opened, s.gifts], [[], []]);
  });
});

describe("advent calendar room", () => {
  let colyseus: ColyseusTestServer<typeof appConfig>;
  before(async () => (colyseus = await testServer()));
  beforeEach(async () => await colyseus.cleanup());
  afterEach(() => __setPlayersForTest(null));

  it("sends the calendar on join and stores what opens", async () => {
    const fake = fakePlayers([{ _id: "a1", version: 1, updatedAt: new Date() }]);
    __setPlayersForTest(fake);
    const room = await colyseus.createRoom<WorldState>("world", {});
    const c = await colyseus.connectTo(room, { userId: "a1" });
    let view: any = null;
    const results: any[] = [];
    c.onMessage("progress", () => {});
    c.onMessage("advent", (m: any) => (view = m));
    c.onMessage("adventResult", (m: any) => results.push(m));
    fake.release();
    await sleep(150);
    assert.ok(view && Array.isArray(view.opened));
    const today = view.today;
    c.send("adventOpen", { day: Math.max(1, today) });
    await sleep(150);
    if (today >= 1 && today <= 25) {
      assert.ok(results[0].ok);
      assert.deepStrictEqual((fake.docs.get("a1") as any).adventOpened, [today]);
    } else assert.strictEqual(results[0].ok, false);
    c.send("saveProgress", { adventOpened: [1, 2, 3], adventYear: 1999 });
    await sleep(100);
    assert.notDeepStrictEqual((fake.docs.get("a1") as any).adventOpened, [1, 2, 3], "a save can't open doors");
  });
});
