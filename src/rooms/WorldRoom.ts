import { Room, Client, CloseCode } from "colyseus";
import { WorldState, PlayerState } from "./schema/WorldState.js";
import { GUEST_ID_PREFIX, GUEST_KEY_PATTERN, SPIN_BUY, SPINS_MAX, LEADERBOARD_EVERY_MS, NAME_MAX, RECONNECT_SECONDS, REPLACED_CODE, ROOM_MAX_CLIENTS } from "../constants.js";
import { getPlayers, type PlayerDoc } from "../db.js";
import { sanitizeProgress } from "../sanitize.js";
import { accrue, spinOnce, spinStateFrom, type SpinState } from "../spin.js";
import { adventFields, adventView, openDoor, openGift, readAdvent, rollAdvent, type AdventState } from "../advent.js";
import { claimDaily, dailyFields, dailyView, readDaily, rollDaily, skipDaily, type DailyState } from "../daily.js";
import { applyAvatar, applyLoadout, applyPose } from "../presence.js";
import { ranksOf, topBoards } from "../leaderboard.js";
import { mustVerify, verifyIdentity } from "../boxity/auth.js";
import { verifyAdToken } from "../boxity/ads.js";
import { checkBadges, forgetBadges, joinBadges } from "../boxity/badges.js";
import { noteProgress } from "../boxity/report.js";

const isGuest = (userId: string) => userId.startsWith(GUEST_ID_PREFIX);
const guestKey = (raw: unknown): string => (typeof raw === "string" && GUEST_KEY_PATTERN.test(raw) ? raw : "");

function sanitizeName(raw: unknown): string {
  return typeof raw === "string" ? raw.slice(0, NAME_MAX) : "";
}

/**
 * Room every client joins via `client.joinOrCreate("world", { userId, username })`. Loads and
 * saves each player's progress, guests included (MongoDB, see db.ts: the only place it is saved), and relays what the others draw in
 * the hub (presence.ts). The game is client-authoritative: no gameplay rules live here, saves are
 * only bounded (sanitize.ts). Full rooms spill into a fresh one automatically (maxClients).
 */
export class WorldRoom extends Room<{ state: WorldState }> {
  state = new WorldState();
  maxClients = ROOM_MAX_CLIENTS;

  // sessionId -> save key (Bloxity id, or a guest's secret id). Deliberately NOT part of WorldState:
  // it only gates this room's own Mongo reads/writes.
  userIds = new Map<string, string>();

  // sessionIds that already got a progress/noProgress answer for their current identity.
  private identified = new Set<string>();
  // sessionIds whose current identity's save has been read: only these may write. A save sent
  // before the load answered would overwrite the stored progress with a fresh player's defaults.
  private loaded = new Set<string>();
  // sessionId -> the guest id this browser played as: a new account takes over that save.
  private guestSaves = new Map<string, string>();
  // sessionId -> Spin wheel state (spin.ts), set once the session's save has been read. Kept for
  // unsaved sessions too (it then lasts the connection).
  private spinStates = new Map<string, SpinState>();
  // sessionId -> Daily Reward state (daily.ts), read with the save. Unsaved sessions keep theirs
  // here only (like the rest of their progress, it lasts the session).
  private dailies = new Map<string, DailyState>();
  // sessionId -> Advent Calendar state (advent.ts), read with the save.
  private advents = new Map<string, AdventState>();

  // sessionId -> number of the latest identity check, so a slow answer never undoes a newer one.
  private checks = new Map<string, number>();

  messages = {
    // Debounced push of the client's whole progress. Upserts, so a first save creates the document.
    saveProgress: async (client: Client, msg: unknown) => {
      const p = this.state.players.get(client.sessionId);
      const patch = sanitizeProgress(msg);
      if (!p || !patch || !this.loaded.has(client.sessionId)) return;

      const userId = this.userIds.get(client.sessionId);
      if (!userId) return;
      const players = getPlayers();
      if (!players) return; // Mongo unset/unreachable -- degrade silently
      // The dungeon stage, the tutorial, playtime and guns forged only ever go up ($max), so a stale
      // or replayed save can't lower them (nor bring a finished tutorial's arrows back).
      const { stage, tutorial, playtime, forges, ...rest } = patch;
      const max = {
        ...(stage !== undefined && { stage }),
        ...(tutorial !== undefined && { tutorial }),
        ...(playtime !== undefined && { playtime }),
        ...(forges !== undefined && { forges }),
      };
      try {
        await players.updateOne(
          { _id: userId },
          {
            // Display name comes from this connection's own PlayerState, not `msg`.
            $set: { ...rest, username: p.username || "Player", updatedAt: new Date() },
            ...(Object.keys(max).length > 0 && { $max: max }),
            $setOnInsert: { version: 1 },
          },
          { upsert: true },
        );
        if (!isGuest(userId)) {
          noteProgress(userId, patch);
          void checkBadges(userId, patch);
        }
      } catch (err) {
        console.warn("[WorldRoom] saveProgress failed", err);
      }
    },
    // A rewarded ad's reward: { id: "spin" | "revive", token }. Granted only for a token Boxity
    // confirms; answers `adRewardResult` { ok, id }. A spin is added here, a revive is the client's.
    adReward: async (client: Client, msg: { id?: unknown; token?: unknown }) => {
      const id = msg?.id === "spin" || msg?.id === "revive" ? msg.id : "";
      const ok = !!id && (await verifyAdToken(msg.token));
      const s = this.spinStates.get(client.sessionId);
      if (ok && id === "spin" && s) {
        s.spins = Math.min(SPINS_MAX, s.spins + 1);
        const now = Date.now();
        accrue(s, now);
        await this.saveSpins(client.sessionId, s);
        client.send("spins", this.spinView(s, now));
      }
      client.send("adRewardResult", { ok, id });
    },
    // Claims Daily Reward day `msg.day` (0-based). The server decides: answers `dailyResult`
    // { ok, day, ...state }; the client only grants the reward on ok.
    claimDaily: async (client: Client, msg: { day?: unknown }) => {
      const s = this.dailies.get(client.sessionId);
      const day = msg?.day;
      if (!s || !this.loaded.has(client.sessionId)) return client.send("dailyResult", { ok: false, day, reason: "loading" });
      if (rollDaily(s)) void this.saveDaily(client.sessionId, s); // midnight passed while online
      if (!claimDaily(s, day)) return client.send("dailyResult", { ok: false, day, reason: "locked", ...dailyView(s) });
      if (!(await this.saveDaily(client.sessionId, s))) {
        s.claimed = s.claimed.filter((i) => i !== day); // not stored: not claimed
        return client.send("dailyResult", { ok: false, day, reason: "save", ...dailyView(s) });
      }
      client.send("dailyResult", { ok: true, day, ...dailyView(s) });
    },
    // Skips 1 or 7 Daily Reward days (the client already paid in Cash). Answers `daily` on success,
    // `skipDailyResult` { ok: false, ...state } when refused (the client refunds the Cash).
    skipDaily: async (client: Client, msg: { days?: unknown }) => {
      const s = this.dailies.get(client.sessionId);
      const days = msg?.days === 1 || msg?.days === 7 ? msg.days : 0;
      if (!s || !this.loaded.has(client.sessionId) || !days) return client.send("skipDailyResult", { ok: false, ...(s ? dailyView(s) : {}) });
      const before = s.day;
      if (!skipDaily(s, days)) return client.send("skipDailyResult", { ok: false, ...dailyView(s) });
      if (!(await this.saveDaily(client.sessionId, s))) {
        s.day = before;
        return client.send("skipDailyResult", { ok: false, ...dailyView(s) });
      }
      client.send("daily", dailyView(s));
    },
    // The client's countdown reached the next UTC day: unlock it (server clock) and answer `daily`.
    dailyRefresh: (client: Client) => {
      const s = this.dailies.get(client.sessionId);
      if (!s || !this.loaded.has(client.sessionId)) return;
      if (rollDaily(s)) void this.saveDaily(client.sessionId, s);
      client.send("daily", dailyView(s));
    },
    // Spin wheel: uses one spin and rolls the prize here, so the client can't choose it. Answers
    // `spinResult` { ok, id (SPIN_WEDGES id), spins, nextAt, serverTime } or { ok: false, reason }.
    spin: async (client: Client) => {
      const s = this.spinStates.get(client.sessionId);
      if (!s) return client.send("spinResult", { ok: false, reason: "loading" });
      const now = Date.now();
      accrue(s, now);
      if (s.spins < 1) return client.send("spinResult", { ok: false, reason: "none", ...this.spinView(s, now) });
      const wedge = spinOnce(s, now);
      client.send("spinResult", { ok: true, id: wedge.id, ...this.spinView(s, now) });
      await this.saveSpins(client.sessionId, s);
    },
    // Lucky Wheel spins bought with Cash (the client paid first): { n } of SPIN_BUY. Answers `spins`,
    // or `buySpinsResult` { ok: false } so the client refunds.
    buySpins: async (client: Client, msg: { n?: unknown }) => {
      const s = this.spinStates.get(client.sessionId);
      const n = typeof msg?.n === "number" && SPIN_BUY.includes(msg.n) ? msg.n : 0;
      if (!s || !n) return client.send("buySpinsResult", { ok: false, n: msg?.n });
      s.spins = Math.min(SPINS_MAX, s.spins + n);
      const now = Date.now();
      accrue(s, now);
      await this.saveSpins(client.sessionId, s);
      client.send("buySpinsResult", { ok: true, n, ...this.spinView(s, now) });
    },
    // Advent Calendar: opens door `day` ({ day, thaw } -- thaw: a missed day, paid for by the client)
    // or the present of `day` ({ day, gift: true }). Answers `adventResult` { ok, day, gift, reason?, ...view }.
    adventOpen: async (client: Client, msg: { day?: unknown; thaw?: unknown; gift?: unknown }) => {
      const s = this.advents.get(client.sessionId);
      const day = msg?.day;
      const gift = msg?.gift === true;
      if (!s || !this.loaded.has(client.sessionId)) return client.send("adventResult", { ok: false, day, gift, reason: "loading" });
      rollAdvent(s);
      const before = { opened: [...s.opened], gifts: [...s.gifts] };
      const why = gift ? openGift(s, day) : openDoor(s, day, msg?.thaw === true);
      if (why) return client.send("adventResult", { ok: false, day, gift, reason: why, ...adventView(s) });
      if (!(await this.saveAdvent(client.sessionId, s))) {
        Object.assign(s, before); // not stored: not opened
        return client.send("adventResult", { ok: false, day, gift, reason: "save", ...adventView(s) });
      }
      client.send("adventResult", { ok: true, day, gift, ...adventView(s) });
    },
    adventRefresh: (client: Client) => {
      const s = this.advents.get(client.sessionId);
      if (!s || !this.loaded.has(client.sessionId)) return;
      if (rollAdvent(s)) void this.saveAdvent(client.sessionId, s);
      client.send("advent", adventView(s));
    },
    // Presence (presence.ts): the sender's pose ~10x/s, its equipped gear and its Bloxity look,
    // relayed through the roster so everyone draws them in the hub (client multiplayer/).
    pose: (client: Client, msg: unknown) => {
      const p = this.state.players.get(client.sessionId);
      if (p) applyPose(p, msg);
    },
    loadout: (client: Client, msg: unknown) => {
      const p = this.state.players.get(client.sessionId);
      if (p) applyLoadout(p, msg);
    },
    setAvatar: (client: Client, msg: unknown) => {
      const p = this.state.players.get(client.sessionId);
      if (p) applyAvatar(p, msg);
    },
    // Re-states identity after a login/logout that happens AFTER join (a guest who signs in
    // mid-session). The server answers with progress/noProgress for the new identity.
    identify: (client: Client, msg: { username?: string; userId?: string; token?: unknown; guestId?: unknown }) => {
      const p = this.state.players.get(client.sessionId);
      if (!p) return;
      if (typeof msg?.username === "string") p.username = sanitizeName(msg.username);
      if (typeof msg?.userId !== "string") return;
      this.guestSaves.set(client.sessionId, guestKey(msg.guestId));
      this.identifyAs(client, p, msg.userId, msg.token);
    },
  };

  // Leaderboards (leaderboard.ts): everyone gets the top lists + their own ranks every
  // LEADERBOARD_EVERY_MS, and once right after their save loads.
  onCreate() {
    this.clock.setInterval(() => {
      for (const c of this.clients) void this.sendLeaderboard(c);
    }, LEADERBOARD_EVERY_MS);
  }

  // `leaderboard` { boards: { damage|forges|playtime|cash: [{ name, value }] }, ranks: { stat: n | null } }.
  private async sendLeaderboard(client: Client) {
    const userId = this.userIds.get(client.sessionId) ?? "";
    const [boards, ranks] = await Promise.all([topBoards(), ranksOf(isGuest(userId) ? "" : userId)]);
    if (!this.state.players.has(client.sessionId)) return;
    try {
      client.send("leaderboard", { boards, ranks });
    } catch {
      // Gone meanwhile.
    }
  }

  onJoin(client: Client, options?: { username?: string; userId?: string; token?: unknown; guestId?: unknown; pose?: unknown; loadout?: unknown; avatar?: string }) {
    const p = new PlayerState();
    p.username = sanitizeName(options?.username);
    // Presence from the join options, so the others draw the newcomer right away.
    applyPose(p, options?.pose);
    applyLoadout(p, options?.loadout);
    applyAvatar(p, options);
    this.state.players.set(client.sessionId, p);
    this.guestSaves.set(client.sessionId, guestKey(options?.guestId));
    this.identifyAs(client, p, typeof options?.userId === "string" ? options.userId : "", options?.token);
  }

  // Local dev and tests take the claimed id; production only the id Boxity confirms for the token,
  // or a guest's own secret id (which Boxity has no token for).
  private identifyAs(client: Client, p: PlayerState, claimed: string, token: unknown) {
    if (!mustVerify()) return this.setUserId(client, p, claimed);
    const sid = client.sessionId;
    const check = (this.checks.get(sid) ?? 0) + 1;
    this.checks.set(sid, check);
    if (guestKey(claimed)) {
      this.identified.delete(sid);
      return this.setUserId(client, p, claimed);
    }
    this.loaded.delete(sid); // no writes until the new identity is confirmed and read
    void verifyIdentity(token).then((userId) => {
      if (this.checks.get(sid) !== check || this.state.players.get(sid) !== p) return;
      if (userId === null) return client.send("serverError", {});
      this.identified.delete(sid); // always answer: the client is waiting for this identity
      this.setUserId(client, p, userId);
    });
  }

  // A deliberate `room.leave()` closes with CONSENTED -- drop the player at once. Anything
  // else (WiFi blip, backgrounded tab) gets RECONNECT_SECONDS to reconnect with the same session.
  async onLeave(client: Client, code?: number) {
    if (!this.state.players.has(client.sessionId)) return; // already dropped (replaced)
    if (code === CloseCode.CONSENTED) {
      void this.stampLastSeen(client.sessionId);
      this.forgetSession(client.sessionId);
      return;
    }
    try {
      await this.allowReconnection(client, RECONNECT_SECONDS);
    } catch {
      void this.stampLastSeen(client.sessionId);
      this.forgetSession(client.sessionId);
    }
  }

  // Server-clock "last seen" for a player who has really gone. Call before forgetSession.
  private async stampLastSeen(sessionId: string) {
    const userId = this.userIds.get(sessionId);
    const players = getPlayers();
    if (!userId || !players) return;
    try {
      await players.updateOne({ _id: userId }, { $set: { lastSeen: Date.now() } });
    } catch (err) {
      console.warn("[WorldRoom] stampLastSeen failed", err);
    }
  }

  // Drops a session's per-connection bookkeeping.
  private forgetSession(sessionId: string) {
    const userId = this.userIds.get(sessionId);
    if (userId && !isGuest(userId)) forgetBadges(userId);
    this.guestSaves.delete(sessionId);
    this.checks.delete(sessionId);
    this.state.players.delete(sessionId);
    this.userIds.delete(sessionId);
    this.identified.delete(sessionId);
    this.loaded.delete(sessionId);
    this.dailies.delete(sessionId);
    this.advents.delete(sessionId);
    this.spinStates.delete(sessionId);
  }

  private spinView(s: SpinState, now: number) {
    return { spins: s.spins, nextAt: s.nextAt, pity: s.pity, serverTime: now };
  }

  // The spin fields go straight to Mongo (saveProgress never carries them).
  private async saveSpins(sessionId: string, s: SpinState) {
    const userId = this.userIds.get(sessionId);
    const players = getPlayers();
    if (!userId || !players) return;
    try {
      await players.updateOne(
        { _id: userId },
        { $set: { spins: s.spins, spinAt: s.nextAt, spinPity: s.pity, updatedAt: new Date() }, $setOnInsert: { version: 1 } },
        { upsert: true },
      );
    } catch (err) {
      console.warn("[WorldRoom] saveSpins failed", err);
    }
  }

  // Stores a session's Daily Reward state. True when stored, or when there is nowhere to store it
  // (unsaved session / no database: it lives in `dailies` for the session).
  private async saveDaily(sessionId: string, s: DailyState): Promise<boolean> {
    const userId = this.userIds.get(sessionId);
    const players = getPlayers();
    if (!userId || !players) return true;
    try {
      await players.updateOne(
        { _id: userId },
        { $set: { ...dailyFields(s), updatedAt: new Date() }, $setOnInsert: { version: 1 } },
        { upsert: true },
      );
      return true;
    } catch (err) {
      console.warn("[WorldRoom] saveDaily failed", err);
      return false;
    }
  }

  // Stores a session's Advent state; true when stored or when there is nowhere to store it.
  private async saveAdvent(sessionId: string, s: AdventState): Promise<boolean> {
    const userId = this.userIds.get(sessionId);
    const players = getPlayers();
    if (!userId || !players) return true;
    try {
      await players.updateOne(
        { _id: userId },
        { $set: { ...adventFields(s), updatedAt: new Date() }, $setOnInsert: { version: 1 } },
        { upsert: true },
      );
      return true;
    } catch (err) {
      console.warn("[WorldRoom] saveAdvent failed", err);
      return false;
    }
  }

  // `raw` is the save key from identifyAs (an account id, verified in production, or a guest's
  // secret id). Answers with progress / noProgress / serverError.
  private setUserId(client: Client, p: PlayerState, raw: string) {
    let userId = raw.slice(0, 128);
    // A guest id too weak to be a secret gets no identity: nothing is loaded or saved for it.
    if (isGuest(userId)) userId = guestKey(userId);
    const prev = this.userIds.get(client.sessionId) || "";
    // No change (e.g. a username-only identify) -- but the very first call must still answer.
    if (userId === prev && this.identified.has(client.sessionId)) return;
    this.identified.add(client.sessionId);
    this.loaded.delete(client.sessionId); // no writes until the new identity's save is read
    this.spinStates.delete(client.sessionId); // nor spins
    p.signedIn = !!userId && !isGuest(userId);
    p.uid = p.signedIn ? userId : ""; // the roster is public: never a guest's secret id

    if (userId) {
      // Evict any OTHER live session already claiming this save, so one account never has
      // two racing Mongo writers (a crashed tab lingers up to RECONNECT_SECONDS via
      // allowReconnection in onLeave).
      for (const [sid, uid] of this.userIds) {
        if (sid === client.sessionId || uid !== userId) continue;
        this.forgetSession(sid);
        const stale = this.clients.find((c) => c.sessionId === sid);
        if (stale) {
          try {
            stale.leave(REPLACED_CODE);
          } catch {
            // Already gone -- nothing to clean up.
          }
        }
      }
      this.userIds.set(client.sessionId, userId);
    } else {
      // No identity: stop persisting for this connection. (The client flushes a final
      // saveProgress under the OLD id before sending `identify`.)
      this.userIds.delete(client.sessionId);
    }

    void this.loadProgress(client, userId, p);
  }

  // A player who signs in to an account with nothing saved keeps what they played as a guest: the
  // guest save moves to the account (once, so it can never fill a second one). Null when there is none.
  private async claimGuestSave(sessionId: string, userId: string): Promise<PlayerDoc | null> {
    const players = getPlayers();
    const guestId = this.guestSaves.get(sessionId);
    if (!players || !guestId || [...this.userIds.values()].includes(guestId)) return null;
    const guest = await players.findOne({ _id: guestId });
    if (!guest) return null;
    const { _id, ...save } = guest;
    await players.updateOne({ _id: userId }, { $setOnInsert: save }, { upsert: true });
    await players.deleteOne({ _id: guestId });
    return { _id: userId, ...save };
  }

  // Sends the saved doc to just this client so it can hydrate its state ("progress"), or
  // "noProgress" when there is nothing to load (new account, guest, or Mongo unset). A failed read
  // sends "serverError" and keeps saving off, so a save that could not be read is never overwritten.
  private async loadProgress(client: Client, userId: string, p: PlayerState) {
    const players = getPlayers();
    let doc: PlayerDoc | null = null;
    if (userId && players) {
      try {
        doc = await players.findOne({ _id: userId });
        if (!doc && !isGuest(userId)) doc = await this.claimGuestSave(client.sessionId, userId);
      } catch (err) {
        console.warn("[WorldRoom] loadProgress failed", err);
        client.send("serverError", {});
        return;
      }
    }
    // The player may have left, or switched identity again, while the read was in flight.
    if (this.state.players.get(client.sessionId) !== p || (this.userIds.get(client.sessionId) ?? "") !== userId) return;

    this.loaded.add(client.sessionId);
    if (userId && !isGuest(userId)) {
      const save = doc as unknown as Record<string, unknown> | null;
      noteProgress(userId, save);
      void joinBadges(userId, save);
    }
    const now = Date.now();
    const spin = spinStateFrom(doc, now);
    this.spinStates.set(client.sessionId, spin);
    // `persist`: whether this session's saves are stored (false without a database or an identity),
    // so the client can tell the player nothing is being saved.
    if (!doc) client.send("noProgress", { serverTime: now, persist: !!userId && !!players });
    else client.send("progress", { ...(sanitizeProgress(doc) ?? {}), serverTime: now });
    client.send("spins", this.spinView(spin, now));

    // Daily Reward: today's day unlocks on join (server clock), then the client gets the calendar.
    const daily = readDaily(doc);
    this.dailies.set(client.sessionId, daily);
    if (rollDaily(daily)) await this.saveDaily(client.sessionId, daily);
    if (this.dailies.get(client.sessionId) === daily) client.send("daily", dailyView(daily));
    const advent = readAdvent(doc);
    this.advents.set(client.sessionId, advent);
    client.send("advent", adventView(advent));
    void this.sendLeaderboard(client);
  }
}
