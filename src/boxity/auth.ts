import { GUEST_ID_PREFIX } from "../constants.js";
import { boxity, post } from "./env.js";

// Who a session really is. In production only the platform's answer counts: the client's userId is
// never used as an account id. Local dev and tests (NODE_ENV other than "production") have no
// Boxity tokens, so they take the claimed id.
export const mustVerify = () => process.env.NODE_ENV === "production";

// The account id, "" for a guest (no token, or a refused one), null when the platform could not be
// asked (then nothing is loaded or saved, so a stored save is never overwritten).
export async function verifyIdentity(token: unknown): Promise<string | null> {
  if (typeof token !== "string" || !token || token.length > 4096) return "";
  const { status, body } = await post("/v1/auth/game-token/verify", { gameSlug: boxity.gameSlug() }, token);
  if (status === 0 || status >= 500) return null;
  const id = status < 300 && body?.valid !== false ? body?.user?._id : "";
  return typeof id === "string" && !id.startsWith(GUEST_ID_PREFIX) ? id : "";
}
