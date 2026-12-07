import { schema, t, type SchemaType } from "@colyseus/schema";

// The live roster: who is in the room. Durable progress lives in Mongo (src/db.ts).
// To sync something new about a player, add a field here and accept it in a WorldRoom message.
export const PlayerState = schema(
  {
    username: t.string().default(""), // client-reported Bloxity displayName/username, not validated
    signedIn: t.boolean().default(false), // has a Bloxity id: only signed-in players are saved
    uid: t.string().default(""), // the signed-in account id, so clients put chat bubbles on the right head
    // Presence (presence.ts, `pose` / `loadout` / `setAvatar`): what the others draw in the hub.
    x: t.float32().default(0), // feet position, m
    y: t.float32().default(0),
    z: t.float32().default(0),
    yaw: t.float32().default(0), // heading, rad
    speed: t.float32().default(0), // ground speed, m/s (walk animation)
    area: t.string().default(""), // "hub" or "dungeon"; "" = not reported yet
    gun: t.string().default(""), // held gun: catalog id, or "f:type:rarity:ore:seed"
    title: t.string().default(""), // client TITLES / AURAS / ARMOR ids, "" = none
    aura: t.string().default(""),
    helmet: t.string().default(""),
    chest: t.string().default(""),
    pets: t.string().default(""), // equipped pet kinds "kind,kind" (client PETS.list)
    emote: t.string().default(""), // playing Boxity emote "id:n", "" = none
    avatar: t.string().default(""), // Bloxity look JSON { equipped, proportions, skin }, "" = default
  },
  "PlayerState",
);
export type PlayerState = SchemaType<typeof PlayerState>;

export const WorldState = schema(
  {
    players: t.map(PlayerState), // keyed by sessionId
  },
  "WorldState",
);
export type WorldState = SchemaType<typeof WorldState>;
