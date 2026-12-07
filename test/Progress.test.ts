import assert from "assert";
import type { ColyseusTestServer } from "@colyseus/testing";

import type appConfig from "../src/app.config.js";
import { WorldState } from "../src/rooms/schema/WorldState.js";
import { __setPlayersForTest } from "../src/db.js";
import { REPLACED_CODE } from "../src/constants.js";
import { __resetLeaderboardForTest, topBoards } from "../src/leaderboard.js";
import { fakePlayers, sleep } from "./fakePlayers.js";
import { testServer } from "./server.js";

describe("progress", () => {
  let colyseus: ColyseusTestServer<typeof appConfig>;
  before(async () => (colyseus = await testServer()));
  beforeEach(async () => await colyseus.cleanup());
  afterEach(() => __setPlayersForTest(null));

  it("sends a saved player their progress and saves what they send back", async () => {
    const fake = fakePlayers([{ _id: "u1", cash: 5000, guns: ["candy"], gun: "candy", playtime: 900, forges: 7, version: 1, updatedAt: new Date() }]);
    __setPlayersForTest(fake);
    const room = await colyseus.createRoom<WorldState>("world", {});
    const c = await colyseus.connectTo(room, { userId: "u1", username: "Ann" });
    let got: any = null;
    c.onMessage("progress", (m: any) => (got = m));
    fake.release();
    await sleep(150);
    assert.strictEqual(got?.cash, 5000);
    assert.deepStrictEqual(got?.guns, ["candy"]);
    assert.deepStrictEqual([got?.playtime, got?.forges], [900, 7]);

    c.send("saveProgress", { cash: 7000, damage: 30, playtime: 60, forges: 8, hack: 1 });
    await sleep(150);
    const doc = fake.docs.get("u1")! as any;
    assert.strictEqual(doc.cash, 7000);
    assert.strictEqual(doc.damage, 30);
    assert.strictEqual(doc.playtime, 900, "playtime never goes down");
    assert.strictEqual(doc.forges, 8);
    assert.strictEqual(doc.username, "Ann");
    assert.ok(!("hack" in doc));
  });

  it("closes an account's older session with the code that stops it rejoining", async () => {
    const fake = fakePlayers();
    __setPlayersForTest(fake);
    const room = await colyseus.createRoom<WorldState>("world", {});
    const first = await colyseus.connectTo(room, { userId: "dup" });
    let code = 0;
    first.onLeave((c: number) => (code = c));
    fake.release();
    await sleep(150);
    const second = await colyseus.connectTo(room, { userId: "dup" });
    await sleep(200);
    assert.strictEqual(code, REPLACED_CODE);
    assert.deepStrictEqual([...room.state.players.keys()], [second.sessionId]);
  });

  it("creates a new account's save and never saves a weak guest id", async () => {
    const fake = fakePlayers();
    __setPlayersForTest(fake);
    const room = await colyseus.createRoom<WorldState>("world", {});
    const c = await colyseus.connectTo(room, { userId: "new1" });
    let none = false;
    c.onMessage("noProgress", () => (none = true));
    fake.release();
    await sleep(150);
    assert.ok(none);
    c.send("saveProgress", { cash: 10 });
    await sleep(150);
    assert.strictEqual(fake.docs.get("new1")?.cash, 10);

    const guest = await colyseus.connectTo(room, { userId: "guest-abc" });
    guest.onMessage("noProgress", () => {});
    await sleep(150);
    guest.send("saveProgress", { cash: 99 });
    await sleep(150);
    assert.strictEqual(fake.docs.size, 1, "a guessable guest id is never written");
    assert.strictEqual(room.state.players.get(guest.sessionId)?.signedIn, false);
  });

  it("loads the new identity when a guest signs in mid-session", async () => {
    const fake = fakePlayers([{ _id: "u2", cash: 42, version: 1, updatedAt: new Date() }]);
    __setPlayersForTest(fake);
    const room = await colyseus.createRoom<WorldState>("world", {});
    const c = await colyseus.connectTo(room, { userId: "guest-x" });
    let got: any = null;
    c.onMessage("noProgress", () => {});
    c.onMessage("progress", (m: any) => (got = m));
    fake.release();
    await sleep(150);
    c.send("identify", { userId: "u2", username: "Bea" });
    await sleep(150);
    assert.strictEqual(got?.cash, 42);
    assert.strictEqual(room.state.players.get(c.sessionId)?.signedIn, true);
  });

  it("saves a guest under its secret id without showing it to others or ranking it", async () => {
    const id = `guest-${"a1".repeat(16)}`;
    const fake = fakePlayers();
    __setPlayersForTest(fake);
    __resetLeaderboardForTest();
    const room = await colyseus.createRoom<WorldState>("world", {});
    const c = await colyseus.connectTo(room, { userId: id });
    let answer: any = null;
    c.onMessage("noProgress", (m: any) => (answer = m));
    fake.release();
    await sleep(150);
    assert.strictEqual(answer?.persist, true);
    c.send("saveProgress", { cash: 99, damage: 40 });
    await sleep(150);
    assert.strictEqual(fake.docs.get(id)?.cash, 99);
    const p = room.state.players.get(c.sessionId)!;
    assert.deepStrictEqual([p.signedIn, p.uid], [false, ""]);
    assert.deepStrictEqual((await topBoards(Date.now() + 1e9)).damage, []);
    await c.leave();

    // The emptied room closed itself: join a new one, as the client's matchmaking would.
    // (A fresh gate, so the load can't answer before the handler is registered.)
    const stored = fakePlayers([...fake.docs.values()]);
    __setPlayersForTest(stored);
    const again = await colyseus.connectTo(await colyseus.createRoom<WorldState>("world", {}), { userId: id });
    let got: any = null;
    again.onMessage("progress", (m: any) => (got = m));
    stored.release();
    await sleep(150);
    assert.strictEqual(got?.cash, 99, "the guest's progress comes back from the server");
  });

  it("moves a guest save into a new account, once, and never over a stored one", async () => {
    const id = `guest-${"b2".repeat(16)}`;
    const fake = fakePlayers([
      { _id: id, cash: 77, version: 1, updatedAt: new Date() },
      { _id: "old", cash: 5, version: 1, updatedAt: new Date() },
    ]);
    __setPlayersForTest(fake);
    const room = await colyseus.createRoom<WorldState>("world", {});
    const c = await colyseus.connectTo(room, { userId: "old", guestId: id });
    const got: number[] = [];
    c.onMessage("progress", (m: any) => got.push(m.cash));
    c.onMessage("noProgress", () => got.push(-1));
    fake.release();
    await sleep(150);
    assert.ok(fake.docs.has(id), "an account with a save leaves the guest save alone");
    c.send("identify", { userId: "fresh", guestId: id });
    await sleep(150);
    c.send("identify", { userId: "second", guestId: id });
    await sleep(150);
    assert.deepStrictEqual(got, [5, 77, -1]);
    assert.strictEqual(fake.docs.get("fresh")?.cash, 77);
    assert.ok(!fake.docs.has(id));
  });

  it("keeps saving off when the save could not be read", async () => {
    const fake = fakePlayers([{ _id: "u3", cash: 1e9, version: 1, updatedAt: new Date() }]);
    (fake as any).findOne = async () => {
      await fake.gate;
      throw new Error("down");
    };
    __setPlayersForTest(fake);
    const room = await colyseus.createRoom<WorldState>("world", {});
    const c = await colyseus.connectTo(room, { userId: "u3" });
    let failed = false;
    c.onMessage("serverError", () => (failed = true));
    fake.release();
    await sleep(150);
    assert.ok(failed);
    c.send("saveProgress", { cash: 0 });
    await sleep(150);
    assert.strictEqual(fake.docs.get("u3")!.cash, 1e9, "the unread save is never overwritten");
  });

  it("saves Gun Forge progress; the stage and the tutorial never go back", async () => {
    const fake = fakePlayers([{ _id: "g1", cash: 50, stage: 3, tutorial: 2, version: 1, updatedAt: new Date() }]);
    __setPlayersForTest(fake);
    const room = await colyseus.createRoom<WorldState>("world", {});
    const c = await colyseus.connectTo(room, { userId: "g1", username: "Gil" });
    let got: any = null;
    c.onMessage("progress", (m: any) => (got = m));
    fake.release();
    await sleep(150);
    assert.strictEqual(got?.stage, 3);
    assert.strictEqual(got?.tutorial, 2);

    c.send("saveProgress", { cash: 80, ores: ["stone"], stage: 1, tutorial: 1 });
    await sleep(150);
    let doc = fake.docs.get("g1")! as any;
    assert.strictEqual(doc.cash, 80);
    assert.deepStrictEqual(doc.ores, ["stone"]);
    assert.strictEqual(doc.stage, 3, "a stale save never re-locks a stage");
    assert.strictEqual(doc.tutorial, 2, "a stale save never restarts the tutorial");

    c.send("saveProgress", { stage: 4, tutorial: 5 });
    await sleep(150);
    doc = fake.docs.get("g1")! as any;
    assert.strictEqual(doc.stage, 4);
    assert.strictEqual(doc.tutorial, 5);
  });

  it("tells the client whether its saves are stored", async () => {
    const fake = fakePlayers();
    __setPlayersForTest(fake);
    const room = await colyseus.createRoom<WorldState>("world", {});
    const account = await colyseus.connectTo(room, { userId: "fresh1" });
    let a: any = null;
    account.onMessage("noProgress", (m: any) => (a = m));
    fake.release();
    await sleep(150);
    assert.strictEqual(a?.persist, true, "a new account is saved");
    // Signing out mid-session: the guest identity's answer says nothing is stored.
    a = null;
    account.send("identify", { userId: "guest-zz" });
    await sleep(150);
    assert.strictEqual(a?.persist, false, "a guessable guest id is not stored");

    __setPlayersForTest(null);
    a = null;
    account.send("identify", { userId: "u9" });
    await sleep(150);
    const o = a;
    assert.strictEqual(o?.persist, false, "no database: nothing is stored");
  });
});
