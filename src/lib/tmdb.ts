/**
 * TMDB HTTP client (browser).
 *
 * Configure REACT_APP_TMDB_API_KEY in .env — either a v3 API key or a v4
 * read-access token (the token form is detected automatically).
 *
 * Failures are surfaced as errors. CineVerse never substitutes invented
 * demo films: if a request fails, the route shows its "Projection fault"
 * error screen instead of silently rendering fiction.
 */

const BASE = "https://api.themoviedb.org/3";

const API_KEY = (process.env.REACT_APP_TMDB_API_KEY ?? "").trim();
export const DEMO_MODE = API_KEY === "";

/** Error thrown for every TMDB failure (network, HTTP, or bad payload). */
export class TmdbError extends Error {
  readonly status: number | undefined;

  constructor(message: string, status?: number) {
    super(message);
    this.name = "TmdbError";
    this.status = status;
  }
}

export async function tmdb<T>(
  path: string,
  params: Record<string, string | number | undefined> = {},
): Promise<T> {
  if (DEMO_MODE) {
    throw new TmdbError(
      "Live film data is unavailable: REACT_APP_TMDB_API_KEY is not configured.",
    );
  }

  const bearer = API_KEY.startsWith("ey");
  const url = new URL(BASE + path);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== "") url.searchParams.set(k, String(v));
  }
  if (!bearer) url.searchParams.set("api_key", API_KEY);

  let res: Response;
  try {
    res = await fetch(url.toString(), {
      headers: {
        accept: "application/json",
        ...(bearer ? { authorization: `Bearer ${API_KEY}` } : {}),
      },
    });
  } catch (error) {
    throw new TmdbError(
      `Live film data could not be reached (${(error as Error).message}). Check your connection and try again.`,
    );
  }

  if (!res.ok) {
    throw new TmdbError(
      res.status === 404
        ? `TMDB has no record for ${path}.`
        : `TMDB request failed (${res.status}) for ${path}.`,
      res.status,
    );
  }

  try {
    return (await res.json()) as T;
  } catch {
    throw new TmdbError(`TMDB returned an unreadable response for ${path}.`, res.status);
  }
}
