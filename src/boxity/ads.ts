import { boxity, post } from "./env.js";

// A rewarded ad's token, checked with Boxity before a reward is granted. Each token works once,
// for this game, within 5 minutes of the ad.
export async function verifyAdToken(rewardToken: unknown): Promise<boolean> {
  if (typeof rewardToken !== "string" || !rewardToken || rewardToken.length > 4096) return false;
  const { status, body } = await post("/v1/ads/reward/verify", { gameSlug: boxity.gameSlug(), rewardToken });
  return status === 200 && body?.valid === true;
}
