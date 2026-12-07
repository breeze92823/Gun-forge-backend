// Where the platform lives and who this deploy is. Boxity hosting injects these; nothing here works
// out the environment by itself, and prod is only the fallback when nothing was told.
export const boxity = {
  apiUrl: () => (process.env.BLOXITY_API_URL || "https://api.bloxity.io").replace(/\/$/, ""),
  gameSlug: () => process.env.BLOXITY_GAME_SLUG || "gun-forge", // client GAME_SLUG
  gameId: () => process.env.BLOXITY_GAME_ID || "",
  reportToken: () => process.env.BLOXITY_REPORT_TOKEN || "",
};

// True on Boxity hosting, where the server-to-platform calls (reports, badges) may run.
export const hosted = () => !!(boxity.gameId() && boxity.reportToken());

// POST JSON with a timeout. Never throws: { status: 0 } when the platform could not be reached.
export async function post(path: string, body: unknown, token?: string): Promise<{ status: number; body: any }> {
  try {
    const res = await fetch(`${boxity.apiUrl()}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(token && { authorization: `Bearer ${token}` }) },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    return { status: res.status, body: await res.json().catch((): null => null) };
  } catch (err) {
    console.warn(`[boxity] ${path} failed`, (err as Error)?.message ?? err);
    return { status: 0, body: null };
  }
}
