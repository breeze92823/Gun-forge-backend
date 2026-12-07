import { listen } from "@colyseus/tools";

import app from "./app.config.js";
import { connectDb } from "./db.js";
import { declareBadges } from "./boxity/badges.js";
import { installReporter } from "./boxity/report.js";
import { installRoomReporter } from "./legion-room-reporter.js";

// Player-progress persistence (src/db.ts) connects before the room accepts
// players; connectDb() itself never throws or hangs (degrades to "no persistence").
await connectDb();

// Listens on PORT (or 2567).
await listen(app);

// Boxity hosting only (each is a no-op without its injected variables).
installRoomReporter();
installReporter();
void declareBadges();
