/**
 * Letterboxd CSV import.
 *
 * Handles the standard Letterboxd `diary.csv` / `watched.csv` layout:
 *
 *   Date,Name,Year,Letterboxd URI,Rating,Rewatch,Tags,Watched Date
 *   30-08-2026,Ponniyin Selvan: Part I,2022,https://boxd.it/g5UlIX,3.5,,,05-10-2022
 *
 * Only the Name, Year and Rating columns are used for the movie entry; the
 * Date / Watched Date columns are used for the diary timestamp. Titles keep
 * their full form for display ("Ponniyin Selvan: Part I") while TMDB lookups
 * use progressively sanitised variants ("Ponniyin Selvan").
 */

import { DEMO_MODE, tmdb } from "./tmdb";

export type LetterboxdMovie = {
  name: string;
  year: string;
  rating?: number | undefined;
  watchedDate: string;
  rewatch: boolean;
  tmdbId?: number | undefined;
  poster?: string | null;
  status?: "pending" | "searching" | "found" | "not_found";
};

const NAME_HEADERS = ["name", "title", "film", "movie", "filmname"];
const YEAR_HEADERS = ["year", "releaseyear", "filmyear"];
const RATING_HEADERS = ["rating", "yourrating", "stars"];
const REWATCH_HEADERS = ["rewatch", "rewatched"];

const normalizeHeader = (value: string) =>
  value
    .replace(/^\uFEFF/, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

const pad2 = (n: number) => String(n).padStart(2, "0");
const today = () => new Date().toISOString().slice(0, 10);

/** Count a delimiter outside quoted sections (so commas inside titles don't win). */
function countOutsideQuotes(line: string, delimiter: string): number {
  let count = 0;
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') i++;
      else inQuotes = !inQuotes;
    } else if (ch === delimiter && !inQuotes) {
      count++;
    }
  }
  return count;
}

function detectDelimiter(headerLine: string): string {
  let best = ",";
  let bestCount = 0;
  for (const candidate of [",", "\t", ";", "|"]) {
    const count = countOutsideQuotes(headerLine, candidate);
    if (count > bestCount) {
      best = candidate;
      bestCount = count;
    }
  }
  return best;
}

/** Split one CSV record into trimmed cells, honouring "" escapes. */
function splitCsvRow(line: string, delimiter: string): string[] {
  const cells: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      cells.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  cells.push(current);

  return cells.map((cell) => cell.trim());
}

/** Split the file into records, letting quoted cells contain newlines. */
function splitRecords(text: string): string[] {
  const records: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      if (inQuotes && text[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
        current += ch;
      }
    } else if ((ch === "\n" || ch === "\r") && !inQuotes) {
      if (current.trim()) records.push(current);
      current = "";
      if (ch === "\r" && text[i + 1] === "\n") i++;
    } else {
      current += ch;
    }
  }
  if (current.trim()) records.push(current);

  return records;
}

/**
 * Convert any Letterboxd-friendly date into ISO `YYYY-MM-DD`.
 * Accepts `05-10-2022`, `2022-10-05`, `5/10/2022`, `2022/10/05`.
 * Day-first is assumed when ambiguous, matching Letterboxd's CSV exports.
 */
function parseDiaryDate(value: string | null | undefined): string | null {
  if (!value) return null;
  const match = String(value).trim().match(/^(\d{1,4})[-/.](\d{1,2})[-/.](\d{1,4})$/);
  if (!match) return null;

  const [, first, second, third] = match as unknown as [string, string, string, string];
  let year: number;
  let month: number;
  let day: number;

  if (first.length === 4) {
    year = Number(first);
    month = Number(second);
    day = Number(third);
  } else if (third.length === 4) {
    year = Number(third);
    if (Number(first) > 12) {
      day = Number(first);
      month = Number(second);
    } else if (Number(second) > 12) {
      month = Number(first);
      day = Number(second);
    } else {
      day = Number(first);
      month = Number(second);
    }
  } else {
    return null;
  }

  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) return null;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;

  return `${year}-${pad2(month)}-${pad2(day)}`;
}

export function normalizeDiaryDate(value: string | null | undefined): string {
  return parseDiaryDate(value) ?? today();
}

/** Clamp a stored rating to the app's 1–10 scale. */
export function clampLetterboxdRating(value: unknown): number | undefined {
  const n = typeof value === "number" ? value : parseFloat(String(value ?? "").replace(",", "."));
  if (!Number.isFinite(n) || n <= 0) return undefined;
  return Math.min(10, Math.max(1, Math.round(n * 10) / 10));
}

/**
 * Parse Letterboxd CSV text into clean movie records.
 * Never returns raw CSV lines — every record is a structured object.
 */
export function parseLetterboxdCsv(text: string): LetterboxdMovie[] {
  if (!text || !text.trim()) return [];

  const records = splitRecords(text.replace(/^\uFEFF/, "").trim());
  if (!records.length) return [];

  const delimiter = detectDelimiter(records[0]);
  const headerCells = splitCsvRow(records[0], delimiter);
  const headers = headerCells.map(normalizeHeader);

  const find = (aliases: string[]) => headers.findIndex((h) => aliases.includes(h));

  let nameIdx = find(NAME_HEADERS);
  let yearIdx = find(YEAR_HEADERS);
  let ratingIdx = find(RATING_HEADERS);
  let rewatchIdx = find(REWATCH_HEADERS);
  const watchedDateIdx = headers.indexOf("watcheddate");
  const dateIdx = headers.indexOf("date");
  let startRow = 1;

  if (nameIdx === -1) {
    // Headerless export — fall back to the documented Letterboxd column order.
    const firstCells = splitCsvRow(records[0], delimiter);
    const firstLooksLikeDate = /^\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}$/.test((firstCells[0] ?? "").trim());

    if (firstLooksLikeDate && firstCells.length >= 4) {
      nameIdx = 1;
      yearIdx = 2;
      ratingIdx = 4;
      rewatchIdx = 5;
      startRow = 0;
    } else if (firstCells.length >= 2) {
      nameIdx = 0;
      yearIdx = firstCells.length >= 2 ? 1 : -1;
      ratingIdx = firstCells.length >= 3 ? 2 : -1;
      rewatchIdx = -1;
      startRow = 0;
    } else {
      return [];
    }
  }

  // When there's no explicit "Watched Date" column, fall back to "Date".
  const watchedIdx = watchedDateIdx !== -1 ? watchedDateIdx : dateIdx;

  type Draft = {
    name: string;
    yearRaw: string;
    ratingRaw: string;
    watchedRaw: string;
    dateRaw: string;
    rewatch: boolean;
  };

  const drafts: Draft[] = [];

  for (let i = startRow; i < records.length; i++) {
    let cells = splitCsvRow(records[i], delimiter);

    // Delimiter guard: if a record produced a single cell but contains commas,
    // the delimiter guess was wrong — re-split as comma-separated.
    if (cells.length === 1 && records[i].includes(",")) {
      cells = splitCsvRow(records[i], ",");
    }

    let name = (cells[nameIdx] ?? "").replace(/\s+/g, " ").trim();
    if (!name) continue;
    if (NAME_HEADERS.includes(normalizeHeader(name))) continue;
    if (name.includes("https://boxd.it") || name.includes("letterboxd.com")) continue;

    // Strip a trailing "(2022)" from the title — captured as a year fallback.
    const parenYear = name.match(/\s*\(((?:18|19|20)\d{2})\)\s*$/);
    if (parenYear) name = name.replace(/\s*\((?:18|19|20)\d{2}\)\s*$/, "").trim();

    drafts.push({
      name,
      yearRaw:
        (yearIdx !== -1 ? (cells[yearIdx] ?? "").trim() : "") ||
        (parenYear ? parenYear[1]! : ""),
      ratingRaw: ratingIdx !== -1 ? (cells[ratingIdx] ?? "") : "",
      watchedRaw: watchedIdx !== -1 ? (cells[watchedIdx] ?? "") : "",
      dateRaw: dateIdx !== -1 ? (cells[dateIdx] ?? "") : "",
      rewatch: rewatchIdx !== -1
        ? ["yes", "true", "1", "rewatch", "y"].includes(
            (cells[rewatchIdx] ?? "").trim().toLowerCase(),
          )
        : false,
    });
  }

  if (!drafts.length) return [];

  // Decide the rating scale from the whole file: Letterboxd uses 0.5–5 stars.
  const numericRatings = drafts
    .map((d) => parseFloat(d.ratingRaw.replace(",", ".")))
    .filter((n) => Number.isFinite(n) && n > 0);
  const maxRating = numericRatings.length ? Math.max(...numericRatings) : 0;
  const scale = maxRating > 5 ? 10 : 5;

  const movies: LetterboxdMovie[] = [];

  for (const draft of drafts) {
    const yearMatch = draft.yearRaw.match(/(?:18|19|20)\d{2}/);
    const year = yearMatch ? yearMatch[0] : "—";

    const rawRating = parseFloat(draft.ratingRaw.replace(",", "."));
    let rating: number | undefined;
    if (Number.isFinite(rawRating) && rawRating > 0) {
      rating = clampLetterboxdRating(scale === 5 ? rawRating * 2 : rawRating);
    }

    // Prefer the explicit "Watched Date"; only fall back to "Date" if empty.
    const watchedDate =
      parseDiaryDate(draft.watchedRaw) ?? parseDiaryDate(draft.dateRaw) ?? today();

    movies.push({
      name: draft.name,
      year,
      rating,
      watchedDate,
      rewatch: draft.rewatch,
      poster: null,
      status: "pending",
    });
  }

  return movies;
}

/** Strip subtitle/en-dash noise so TMDB matches the base film title. */
export function sanitizeMovieTitle(raw: string): string {
  let title = (raw ?? "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "");

  title = title.replace(/\s*\((?:18|19|20)\d{2}\)\s*$/g, " ");
  // Drop everything after a subtitle separator: "Salaar: Part 1 - Ceasefire" → "Salaar"
  title = title.replace(/\s*[:\uFF1A]\s+.*$/, " ");
  title = title.replace(/\s+[\u2013\u2014-]\s+.*$/, " ");
  title = title.replace(/\b(?:part|chapter)\s+(?:[ivxlcdm]+|\d+)\b/gi, " ");
  title = title.replace(/[‘’'`]/g, "");
  title = title.replace(/[&+]/g, " ");
  title = title.replace(/[^\p{L}\p{N}\s]/gu, " ");
  title = title.replace(/\s+/g, " ").trim();

  return title;
}

/** Normalise any stored poster value into a predictable TMDB w500 URL. */
export function normalizePoster(value: string | null | undefined): string | null {
  if (!value || typeof value !== "string") return null;
  const raw = value.trim();
  if (!raw) return null;

  if (/^https?:\/\//i.test(raw)) return raw;

  // Tolerate legacy values such as "w500/abc.jpg" or "/abc.jpg".
  const cleaned = raw.replace(/^\/+/, "").replace(/^w\d+\//, "");
  return `https://image.tmdb.org/t/p/w500/${cleaned}`;
}

type TmdbSearchResult = {
  id: number;
  title?: string;
  original_title?: string;
  release_date?: string;
  poster_path?: string | null;
  popularity?: number;
};

type TmdbSearchResponse = { results?: TmdbSearchResult[] };

function pickBestMatch(
  results: TmdbSearchResult[],
  year: string | undefined,
): TmdbSearchResult | null {
  if (!results.length) return null;

  const withPoster = results.filter((r) => Boolean(r.poster_path));
  const pool = withPoster.length ? withPoster : results;

  if (year) {
    const exact = pool.find((r) => (r.release_date ?? "").slice(0, 4) === year);
    if (exact) return exact;

    const numericYear = Number(year);
    const near = pool.find((r) => {
      const releaseYear = Number((r.release_date ?? "").slice(0, 4));
      return Number.isFinite(releaseYear) && Math.abs(releaseYear - numericYear) <= 1;
    });
    if (near) return near;
  }

  return pool[0] ?? null;
}

/**
 * Find a film on TMDB using the full title + year first, then progressively
 * sanitised titles (subtitle stripped) and finally no-year searches.
 */
export async function searchTmdbMovie(
  name: string,
  year?: string,
): Promise<{ id: number; poster: string | null; title?: string; year?: string } | null> {
  const rawTitle = (name ?? "").trim();
  if (!rawTitle) return null;

  // Without a live TMDB key the bundled demo catalogue has no real posters/ids,
  // so importing would only create bogus links — skip enrichment entirely.
  if (DEMO_MODE) return null;

  const cleanYear = /^(?:18|19|20)\d{2}$/.test((year ?? "").trim()) ? year!.trim() : undefined;
  const simplified = sanitizeMovieTitle(rawTitle);

  const queries = [rawTitle, simplified].filter(
    (query, index, all) => Boolean(query) && all.indexOf(query) === index,
  );

  const attempts: Array<{ query: string; year?: string }> = [];
  if (cleanYear) {
    for (const query of queries) attempts.push({ query, year: cleanYear });
  }
  for (const query of queries) attempts.push({ query });

  let idOnlyMatch: { id: number; poster: string | null; title?: string; year?: string } | null = null;

  for (const attempt of attempts) {
    let response: TmdbSearchResponse | null = null;

    try {
      response = await tmdb<TmdbSearchResponse>("/search/movie", {
        query: attempt.query,
        year: attempt.year,
        include_adult: "false",
        language: "en-US",
      });
    } catch {
      continue;
    }

    const results = (response?.results ?? []).filter(
      (result): result is TmdbSearchResult => Boolean(result) && typeof result.id === "number",
    );
    if (!results.length) continue;

    const best = pickBestMatch(results, attempt.year ?? cleanYear);
    if (!best) continue;

    const match = {
      id: best.id,
      poster: best.poster_path ? `https://image.tmdb.org/t/p/w500${best.poster_path}` : null,
      title: best.title || best.original_title,
      year: (best.release_date ?? "").slice(0, 4) || undefined,
    };

    if (match.poster) return match;
    if (!idOnlyMatch) idOnlyMatch = match;
  }

  // No poster anywhere — still return the id so the film links to the right page
  // and the grid can show the dark-gold fallback instead of a broken image.
  return idOnlyMatch;
}
