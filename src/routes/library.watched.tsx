import { createRoute } from "../lib/route";
import { Link } from "../lib/router";
import { useEffect, useMemo, useState } from "react";
import {
  Calendar,
  CheckCircle2,
  FileSpreadsheet,
  Film,
  Grid,
  Loader2,
  Plus,
  Repeat,
  Star,
  Trash2,
  Upload,
  X,
} from "lucide-react";

import { useLibrary, isCorruptedEntry } from "../lib/library";
import type { DiaryEntry } from "../lib/library";
import { searchMovies } from "../lib/tmdb.api";
import type { MovieCard } from "../lib/tmdb-map";
import {
  normalizePoster,
  parseLetterboxdCsv,
  searchTmdbMovie,
  type LetterboxdMovie,
} from "../lib/letterboxd";

export type ParsedLetterboxdMovie = LetterboxdMovie;

/**
 * Fallback poster placeholder with a sleek dark gold gradient and film icon.
 * Never renders as an empty or blank box.
 */
function MoviePosterFallback({
  title,
  year,
  className = "",
}: {
  title: string;
  year?: string;
  className?: string;
}) {
  return (
    <div
      className={`relative flex flex-col items-center justify-center p-2.5 text-center rounded-lg bg-gradient-to-br from-[#241c10] via-[#16130d] to-[#0d0c0a] border border-gold/25 shadow-inner select-none overflow-hidden ${className}`}
    >
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-gold/15 via-transparent to-transparent pointer-events-none" />
      <Film className="size-5 text-gold/80 mb-1.5 shrink-0 drop-shadow-[0_1px_4px_rgba(234,179,8,0.3)]" />
      <span className="font-display text-[0.68rem] font-semibold text-gold-soft line-clamp-2 leading-tight">
        {title}
      </span>
      {year && year !== "—" ? (
        <span className="mt-1 font-mono text-[0.58rem] text-muted-foreground">
          {year}
        </span>
      ) : null}
    </div>
  );
}

/**
 * Poster image with an automatic dark-gold fallback: if the TMDB file is
 * missing (null path or a 404), the gold placeholder renders instead of a
 * broken-image icon.
 */
function PosterArt({
  poster,
  title,
  year,
  className = "",
  imageClassName = "size-full object-cover",
}: {
  poster: string | null | undefined;
  title: string;
  year?: string;
  className?: string;
  imageClassName?: string;
}) {
  const src = normalizePoster(poster);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (!src || failed) {
    return <MoviePosterFallback title={title} year={year} className={className} />;
  }

  return (
    <img
      src={src}
      alt={`${title} poster`}
      loading="lazy"
      onError={() => setFailed(true)}
      className={imageClassName}
    />
  );
}


export const Route = createRoute({
  path: "/library/watched",
  component: WatchedJournalPage,
});

function WatchedJournalPage() {
  const { watched, diary, removeDiaryEntry, logToDiary, importLetterboxdCsv, clearCorruptedEntries } = useLibrary();
  const [viewMode, setViewMode] = useState<"grid" | "timeline">("grid");
  const [importOpen, setImportOpen] = useState(false);
  const [logOpen, setLogOpen] = useState(false);
  const [csvText, setCsvText] = useState("");
  const [debouncedCsvText, setDebouncedCsvText] = useState("");
  const [parsedMovies, setParsedMovies] = useState<ParsedLetterboxdMovie[]>([]);
  const [isEnriching, setIsEnriching] = useState(false);
  const [enrichProgress, setEnrichProgress] = useState<{ done: number; total: number }>({ done: 0, total: 0 });
  const [isImporting, setIsImporting] = useState(false);
  const [importProgress, setImportProgress] = useState<{ done: number; total: number }>({ done: 0, total: 0 });
  const [importStatus, setImportStatus] = useState<string | null>(null);

  // Auto-clean corrupted raw text entries from Supabase & local storage
  useEffect(() => {
    const hasCorrupt = diary.some((d) => isCorruptedEntry(d)) || watched.some((w) => isCorruptedEntry(w));
    if (hasCorrupt) {
      console.log("[CineVerse] Purging corrupted raw CSV rows from library & Supabase...");
      clearCorruptedEntries();
    }
  }, [diary, watched, clearCorruptedEntries]);

  // Clean sorted entries for the Library Grid — newest first.
  const sortedEntries = useMemo(() => {
    return [...diary]
      .filter((e) => !isCorruptedEntry(e))
      .sort((a, b) => {
        // Primary: watched date descending (newest at the top).
        const da = a.watchedDate || "";
        const db = b.watchedDate || "";
        if (da !== db) return db.localeCompare(da);
        // Tie-breaker: most recently logged first.
        return (b.loggedAt || 0) - (a.loggedAt || 0);
      });
  }, [diary]);

  // Group diary by Year-Month for Timeline View
  const groupedDiary = useMemo(() => {
    const groups: { month: string; entries: DiaryEntry[] }[] = [];
    const map = new Map<string, DiaryEntry[]>();

    for (const entry of sortedEntries) {
      const date = entry.watchedDate ? new Date(`${entry.watchedDate}T00:00:00`) : new Date();
      const key = date.toLocaleDateString("en-US", { month: "long", year: "numeric" });
      if (!map.has(key)) {
        map.set(key, []);
        groups.push({ month: key, entries: map.get(key)! });
      }
      map.get(key)!.push(entry);
    }
    return groups;
  }, [sortedEntries]);

  // Debounce raw CSV input so parsing/enrichment only runs once the user
  // pauses typing (1s) instead of firing a TMDB lookup on every keystroke.
  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedCsvText(csvText), 1000);
    return () => window.clearTimeout(timer);
  }, [csvText]);

  // Synchronously parse and asynchronously enrich CSV rows from TMDB
  useEffect(() => {
    if (!debouncedCsvText.trim()) {
      setParsedMovies([]);
      setIsEnriching(false);
      setEnrichProgress({ done: 0, total: 0 });
      return;
    }

    const parsed = parseLetterboxdCsv(debouncedCsvText);
    setParsedMovies(parsed);

    if (parsed.length === 0) {
      setIsEnriching(false);
      return;
    }

    let cancelled = false;
    setIsEnriching(true);
    setEnrichProgress({ done: 0, total: parsed.length });

    (async () => {
      const enriched = [...parsed];
      for (let i = 0; i < enriched.length; i++) {
        if (cancelled) return;
        const item = enriched[i];
        const match = await searchTmdbMovie(item.name, item.year);
        if (cancelled) return;
        if (match) {
          enriched[i] = {
            ...enriched[i],
            tmdbId: match.id,
            poster: match.poster,
            status: match.poster ? "found" : "not_found",
          };
        } else {
          enriched[i] = {
            ...enriched[i],
            status: "not_found",
          };
        }
        setParsedMovies([...enriched]);
        setEnrichProgress({ done: i + 1, total: enriched.length });
      }
      if (!cancelled) {
        setIsEnriching(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [debouncedCsvText]);

  const handleImportSubmit = async () => {
    let itemsToProcess = parsedMovies.length > 0 ? [...parsedMovies] : parseLetterboxdCsv(csvText);
    if (!itemsToProcess.length) return;

    setIsImporting(true);
    setImportProgress({ done: 0, total: itemsToProcess.length });

    // Ensure TMDB metadata is fetched for each movie before saving to Supabase
    const enrichedList: ParsedLetterboxdMovie[] = [];
    for (let i = 0; i < itemsToProcess.length; i++) {
      const item = itemsToProcess[i];
      setImportProgress({ done: i + 1, total: itemsToProcess.length });
      if (item.tmdbId && item.poster) {
        enrichedList.push(item);
      } else {
        const match = await searchTmdbMovie(item.name, item.year);
        enrichedList.push({
          ...item,
          tmdbId: match?.id,
          poster: match?.poster || null,
          status: match?.poster ? "found" : "not_found",
        });
      }
    }

    const count = importLetterboxdCsv(enrichedList);
    const matched = enrichedList.filter((item) => item.tmdbId).length;
    setImportStatus(
      matched
        ? `Imported ${count} ${count === 1 ? "film" : "films"} · ${matched} matched to TMDB posters`
        : `Imported ${count} ${count === 1 ? "film" : "films"} · posters unavailable, using artwork placeholders`,
    );
    setIsImporting(false);
    setTimeout(() => {
      setImportOpen(false);
      setCsvText("");
      setParsedMovies([]);
      setImportStatus(null);
    }, 1800);
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (event) => {
      const text = event.target?.result as string;
      if (text) setCsvText(text);
    };
    reader.readAsText(file);
  };

  return (
    <div>
      {/* Header & Controls */}
      <div className="mb-8 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="section-title">Personal Film Journal</h2>
          <p className="mt-1 font-sans text-xs text-muted-foreground">
            {sortedEntries.length} films logged · {watched.length} watched
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {/* View Mode Toggle */}
          <div className="flex rounded-full border border-border/70 bg-surface p-1 text-xs">
            <button
              onClick={() => setViewMode("grid")}
              className={`flex items-center gap-1.5 rounded-full px-3.5 py-1 font-sans transition-colors ${
                viewMode === "grid"
                  ? "bg-gold text-background font-medium shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Grid className="size-3.5" />
              <span>Library Grid ({sortedEntries.length})</span>
            </button>
            <button
              onClick={() => setViewMode("timeline")}
              className={`flex items-center gap-1.5 rounded-full px-3.5 py-1 font-sans transition-colors ${
                viewMode === "timeline"
                  ? "bg-gold text-background font-medium shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Calendar className="size-3.5" />
              <span>Diary Timeline</span>
            </button>
          </div>

          {/* Action: Log to Diary */}
          <button
            onClick={() => setLogOpen(true)}
            className="flex items-center gap-1.5 rounded-full bg-gold px-3.5 py-1.5 font-sans text-xs font-medium text-background transition-all hover:bg-gold-soft hover:-translate-y-0.5 shadow-sm"
          >
            <Plus className="size-3.5" />
            <span>Log a film</span>
          </button>

          {/* Action: Letterboxd Import */}
          <button
            onClick={() => setImportOpen(true)}
            className="flex items-center gap-1.5 rounded-full border border-border/70 bg-surface px-3.5 py-1.5 font-sans text-xs text-muted-foreground transition hover:border-gold/60 hover:text-foreground"
          >
            <FileSpreadsheet className="size-3.5 text-gold" />
            <span className="hidden sm:inline">Import Letterboxd CSV</span>
            <span className="sm:hidden">Import CSV</span>
          </button>
        </div>
      </div>

      {/* Main View: Grid vs Timeline */}
      {viewMode === "grid" ? (
        sortedEntries.length ? (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
            {sortedEntries.map((entry) => (
              <div
                key={entry.id}
                className="group relative flex flex-col rounded-2xl border border-border/60 bg-surface p-2.5 transition-all duration-300 hover:border-gold/50 hover:shadow-xl hover:shadow-black/50 hover:-translate-y-1"
              >
                {/* Movie Poster */}
                <div className="relative aspect-[2/3] w-full overflow-hidden rounded-xl bg-surface-2 ring-1 ring-border/40">
                  <PosterArt
                    poster={entry.poster}
                    title={entry.title}
                    year={entry.year}
                    className="size-full"
                    imageClassName="size-full object-cover transition-transform duration-500 group-hover:scale-105"
                  />

                  {/* Rating Badge */}
                  {entry.rating ? (
                    <div className="absolute top-2 right-2 flex items-center gap-1 rounded-full bg-black/85 px-2 py-0.5 font-mono text-[0.62rem] font-semibold text-gold shadow-md backdrop-blur-md border border-gold/30">
                      <span>★</span>
                      <span>{entry.rating}/10</span>
                    </div>
                  ) : null}

                  {/* Rewatch Pill */}
                  {entry.rewatch ? (
                    <div className="absolute top-2 left-2 flex items-center gap-1 rounded-full bg-black/85 px-2 py-0.5 font-mono text-[0.55rem] font-medium text-gold/90 shadow-md backdrop-blur-md border border-white/10">
                      <Repeat className="size-2.5" />
                      <span>Rewatch</span>
                    </div>
                  ) : null}

                  {/* Delete button on hover */}
                  <button
                    onClick={() => removeDiaryEntry(entry.id)}
                    title="Remove entry"
                    className="absolute bottom-2 right-2 grid size-7 place-items-center rounded-full bg-black/85 text-muted-foreground opacity-0 transition-all hover:bg-destructive hover:text-white group-hover:opacity-100 shadow-md"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </div>

                {/* Movie Details: Title, Year, Watched Date */}
                <div className="mt-2.5 flex flex-1 flex-col justify-between px-1">
                  <div>
                    <Link
                      to="/movie/$id"
                      params={{ id: String(entry.movieId) }}
                      className="font-display text-sm font-semibold text-foreground hover:text-gold transition-colors line-clamp-1"
                      title={entry.title}
                    >
                      {entry.title}
                    </Link>
                    <div className="mt-0.5 flex items-center gap-2 font-mono text-[0.65rem] text-muted-foreground">
                      <span>{entry.year || "—"}</span>
                      {entry.rating ? (
                        <>
                          <span className="opacity-40">·</span>
                          <span className="text-gold font-medium">★ {entry.rating}</span>
                        </>
                      ) : null}
                    </div>
                  </div>

                  {/* Date Watched */}
                  <div className="mt-2 flex items-center gap-1.5 border-t border-border/40 pt-1.5 font-mono text-[0.62rem] text-gold/90">
                    <Calendar className="size-3 text-gold/70" />
                    <span>Watched {entry.watchedDate}</span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="rounded-2xl border border-dashed border-border/70 p-12 text-center">
            <Film className="mx-auto size-8 text-muted-foreground opacity-50" />
            <div className="label-mono mt-3">Your library is empty</div>
            <p className="mt-1 font-sans text-xs text-muted-foreground max-w-sm mx-auto">
              Start building your viewing chronology. Log films as you watch them or import your
              history from Letterboxd.
            </p>
            <div className="mt-5 flex justify-center gap-3">
              <button
                onClick={() => setLogOpen(true)}
                className="rounded-full bg-gold px-4 py-2 font-sans text-xs font-medium text-background transition-transform duration-200 hover:scale-105 hover:bg-gold-soft active:scale-95"
              >
                Log your first film
              </button>
              <button
                onClick={() => setImportOpen(true)}
                className="rounded-full border border-border bg-surface px-4 py-2 font-sans text-xs text-foreground"
              >
                Import from Letterboxd
              </button>
            </div>
          </div>
        )
      ) : (
        /* View 2: Diary Timeline */
        sortedEntries.length ? (
          <div className="relative ml-1 space-y-12 border-l border-gold/25 pl-5 sm:ml-2 sm:pl-8">
            {groupedDiary.map((group) => (
              <div key={group.month} className="relative">
                {/* Month marker on the timeline spine */}
                <span className="absolute -left-[27px] top-1.5 size-3 rounded-full bg-gold ring-4 ring-background shadow-[0_0_12px_rgba(234,179,8,0.55)] sm:-left-[39px]" />

                <div className="mb-5 flex flex-wrap items-center gap-2">
                  <div className="inline-flex items-center gap-2 rounded-full border border-gold/35 bg-gold/10 px-3 py-1">
                    <Calendar className="size-3.5 text-gold" />
                    <span className="font-mono text-[0.68rem] font-semibold uppercase tracking-[0.18em] text-gold">
                      {group.month}
                    </span>
                  </div>
                  <span className="font-mono text-[0.6rem] uppercase tracking-wider text-muted-foreground">
                    {group.entries.length} {group.entries.length === 1 ? "film" : "films"}
                  </span>
                </div>

                <div className="space-y-4">
                  {group.entries.map((entry) => {
                    const when = entry.watchedDate
                      ? new Date(`${entry.watchedDate}T00:00:00`)
                      : new Date();
                    const validDate = !Number.isNaN(when.getTime());
                    const day = validDate ? String(when.getDate()).padStart(2, "0") : "—";
                    const weekday = validDate
                      ? when.toLocaleDateString("en-US", { weekday: "short" })
                      : "";
                    const rating = entry.rating ?? 0;

                    return (
                      <div
                        key={entry.id}
                        className="group relative flex gap-3 overflow-hidden rounded-2xl border border-border/60 bg-gradient-to-r from-surface to-surface-2/60 p-3 shadow-sm transition-all duration-300 hover:-translate-y-0.5 hover:border-gold/55 hover:shadow-xl hover:shadow-black/40 sm:gap-5 sm:p-4"
                      >
                        {/* Premium date block */}
                        <div className="flex w-14 shrink-0 flex-col items-center justify-center gap-0.5 rounded-xl border border-gold/25 bg-gradient-to-b from-gold/20 via-gold/5 to-transparent py-2 shadow-inner sm:w-16">
                          <span className="font-display text-2xl font-bold leading-none text-gold drop-shadow-[0_1px_6px_rgba(234,179,8,0.35)] sm:text-3xl">
                            {day}
                          </span>
                          <span className="font-mono text-[0.55rem] font-semibold uppercase tracking-widest text-gold-soft">
                            {weekday}
                          </span>
                          <span className="mt-1 font-mono text-[0.5rem] uppercase tracking-wider text-muted-foreground">
                            {validDate ? when.getFullYear() : ""}
                          </span>
                        </div>

                        {/* Prominent poster */}
                        <Link
                          to="/movie/$id"
                          params={{ id: String(entry.movieId) }}
                          className="relative block aspect-[2/3] w-20 shrink-0 overflow-hidden rounded-xl bg-surface-2 ring-1 ring-border/50 shadow-md transition duration-300 group-hover:ring-gold/60 sm:w-24"
                        >
                          <PosterArt
                            poster={entry.poster}
                            title={entry.title}
                            year={entry.year}
                            className="size-full text-[0.5rem] p-1"
                            imageClassName="size-full object-cover transition-transform duration-500 group-hover:scale-105"
                          />
                        </Link>

                        {/* Title, metadata, rating and review */}
                        <div className="flex min-w-0 flex-1 flex-col justify-center">
                          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                            <Link
                              to="/movie/$id"
                              params={{ id: String(entry.movieId) }}
                              className="font-display text-base font-semibold leading-tight text-foreground transition-colors hover:text-gold sm:text-lg"
                            >
                              {entry.title}
                            </Link>
                            <span className="font-mono text-[0.62rem] text-muted-foreground">
                              ({entry.year || "—"})
                            </span>
                            {entry.rewatch ? (
                              <span className="flex items-center gap-1 rounded-full border border-gold/30 bg-gold/15 px-2 py-0.5 font-mono text-[0.55rem] font-medium text-gold">
                                <Repeat className="size-2.5" />
                                <span>Rewatch</span>
                              </span>
                            ) : null}
                          </div>

                          <div className="mt-2 flex flex-wrap items-center gap-2">
                            {entry.rating ? (
                              <span className="inline-flex items-center gap-1 rounded-full bg-gradient-to-r from-gold/25 to-gold/5 px-2.5 py-1 font-mono text-[0.65rem] font-bold text-gold ring-1 ring-gold/40">
                                <Star className="size-3 fill-gold text-gold" />
                                {rating.toFixed(1)}
                                <span className="font-medium text-gold/60">/10</span>
                              </span>
                            ) : (
                              <span className="font-mono text-[0.6rem] uppercase tracking-wider text-muted-foreground">
                                Unrated
                              </span>
                            )}
                            <span className="font-mono text-[0.6rem] text-muted-foreground">
                              Watched {entry.watchedDate || "—"}
                            </span>
                          </div>

                          {entry.review ? (
                            <p className="mt-2 line-clamp-2 max-w-xl font-sans text-xs italic leading-relaxed text-foreground/75">
                              “{entry.review}”
                            </p>
                          ) : null}
                        </div>

                        {/* Action to delete entry */}
                        <button
                          onClick={() => removeDiaryEntry(entry.id)}
                          title="Remove diary entry"
                          className="self-start p-1.5 text-muted-foreground opacity-0 transition-opacity hover:text-destructive group-hover:opacity-100"
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="rounded-2xl border border-dashed border-border/70 p-12 text-center font-sans text-xs text-muted-foreground">
            No diary entries recorded yet.
          </div>
        )
      )}

      {/* Log a Film Modal */}
      {logOpen ? (
        <LogFilmModal onClose={() => setLogOpen(false)} onLog={logToDiary} />
      ) : null}

      {/* Letterboxd Import Modal */}
      {importOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-md p-4">
          <div className="w-full max-w-2xl rounded-2xl border border-border bg-surface p-6 shadow-2xl animate-in fade-in zoom-in-95 duration-200 max-h-[92vh] flex flex-col">
            <div className="flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2">
                <FileSpreadsheet className="size-4 text-gold" />
                <h3 className="font-display text-lg text-foreground">Import Letterboxd Diary</h3>
              </div>
              <button
                onClick={() => !isImporting && setImportOpen(false)}
                disabled={isImporting}
                className="text-muted-foreground hover:text-foreground p-1 rounded-md transition disabled:opacity-40"
              >
                <X className="size-4" />
              </button>
            </div>

            <p className="mt-2 font-sans text-xs text-muted-foreground shrink-0">
              In Letterboxd, go to <strong>Settings → Import & Export → Export Your Data</strong>.
              Upload or paste your <code>diary.csv</code> or <code>watched.csv</code>:
            </p>

            <div className="mt-3 shrink-0">
              <label className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border/80 bg-surface-2/40 p-3 text-center cursor-pointer hover:border-gold/60 transition">
                <Upload className="size-5 text-muted-foreground mb-1" />
                <span className="font-sans text-xs text-foreground font-medium">Upload diary.csv</span>
                <span className="font-mono text-[0.6rem] text-muted-foreground">or paste CSV text directly below</span>
                <input type="file" accept=".csv,text/csv,text/plain" onChange={handleFileUpload} className="hidden" />
              </label>
            </div>

            <div className="mt-3 shrink-0">
              <textarea
                value={csvText}
                onChange={(e) => setCsvText(e.target.value)}
                placeholder="Date,Name,Year,Letterboxd URI,Rating,Rewatch,Tags,Watched Date&#10;2024-03-10,&quot;Dune: Part Two&quot;,2024,https://boxd.it/xxx,4.5,No,,2024-03-09"
                rows={3}
                className="w-full rounded-xl border border-border/70 bg-surface p-2.5 font-mono text-[0.65rem] text-foreground outline-none focus:border-gold/70 resize-none"
              />
            </div>

            {/* Live detection and progress badge */}
            {csvText.trim() ? (
              <div className="mt-3 shrink-0 flex items-center justify-between rounded-xl bg-gold/10 border border-gold/30 px-3.5 py-2 text-xs">
                <div className="flex items-center gap-2">
                  <span className="size-2 rounded-full bg-gold inline-block" />
                  <span className="font-mono text-gold font-medium">
                    {parsedMovies.length} {parsedMovies.length === 1 ? "film" : "films"} detected
                  </span>
                </div>
                {isEnriching ? (
                  <span className="font-mono text-[0.65rem] text-muted-foreground flex items-center gap-1.5">
                    <Loader2 className="size-3 animate-spin text-gold" />
                    Fetching TMDB posters ({enrichProgress.done}/{enrichProgress.total})…
                  </span>
                ) : parsedMovies.length > 0 ? (
                  <span className="font-mono text-[0.65rem] text-gold/90 font-medium flex items-center gap-1">
                    <CheckCircle2 className="size-3 text-gold" />
                    TMDB Posters Ready
                  </span>
                ) : null}
              </div>
            ) : null}

            {/* Movie Preview Grid */}
            {parsedMovies.length > 0 ? (
              <div className="mt-4 flex-1 min-h-0 flex flex-col">
                <div className="flex items-center justify-between mb-2 shrink-0">
                  <div className="label-mono text-xs text-muted-foreground">
                    Preview ({parsedMovies.length} films ready to import)
                  </div>
                  <span className="font-mono text-[0.6rem] text-muted-foreground">
                    Artwork and metadata fetched from TMDB
                  </span>
                </div>
                <div className="flex-1 overflow-y-auto rounded-xl border border-border/50 bg-surface-2/30 p-2.5 max-h-56">
                  <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-2.5">
                    {parsedMovies.map((movie, idx) => (
                      <div
                        key={`${movie.name}-${idx}`}
                        className="group relative flex flex-col rounded-lg border border-border/60 bg-surface p-1.5 transition-all hover:border-gold/50"
                      >
                        <div className="relative aspect-[2/3] w-full overflow-hidden rounded-md bg-surface-2">
                          <PosterArt
                            poster={movie.poster}
                            title={movie.name}
                            year={movie.year}
                            className="size-full"
                          />
                          {movie.rating ? (
                            <div className="absolute bottom-1 right-1 rounded bg-black/85 px-1 py-0.5 font-mono text-[0.55rem] font-medium text-gold backdrop-blur-xs">
                              ★ {movie.rating}
                            </div>
                          ) : null}
                        </div>
                        <div className="mt-1.5 min-w-0">
                          <div
                            className="truncate font-display text-[0.68rem] font-medium text-foreground"
                            title={movie.name}
                          >
                            {movie.name}
                          </div>
                          <div className="flex items-center justify-between font-mono text-[0.58rem] text-muted-foreground">
                            <span>{movie.year || "—"}</span>
                            {movie.rewatch ? (
                              <span className="text-[0.55rem] text-gold font-medium">Rewatch</span>
                            ) : null}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            ) : null}

            {isImporting ? (
              <div className="mt-3 shrink-0 rounded-lg bg-gold/15 p-2.5 font-mono text-xs text-gold text-center flex items-center justify-center gap-2">
                <Loader2 className="size-3.5 animate-spin text-gold" />
                <span>
                  Fetching TMDB metadata and saving... ({importProgress.done}/{importProgress.total})
                </span>
              </div>
            ) : importStatus ? (
              <div className="mt-3 shrink-0 rounded-lg bg-gold/15 p-2 font-mono text-xs text-gold text-center">
                {importStatus}
              </div>
            ) : null}

            <div className="mt-5 shrink-0 flex justify-end gap-2 pt-2 border-t border-border/40">
              <button
                onClick={() => setImportOpen(false)}
                disabled={isImporting}
                className="rounded-lg border border-border px-4 py-2 font-sans text-xs text-muted-foreground hover:text-foreground disabled:opacity-40"
              >
                Cancel
              </button>
              <button
                onClick={handleImportSubmit}
                disabled={(!parsedMovies.length && !csvText.trim()) || isImporting}
                className="rounded-lg bg-gold px-4 py-2 font-sans text-xs font-medium text-background transition-transform duration-200 hover:scale-105 hover:bg-gold-soft active:scale-95 disabled:opacity-50 flex items-center gap-1.5"
              >
                {isImporting ? (
                  <>
                    <Loader2 className="size-3 animate-spin" />
                    <span>Saving...</span>
                  </>
                ) : (
                  <span>Import {parsedMovies.length ? `${parsedMovies.length} Films` : "Diary Entries"}</span>
                )}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function LogFilmModal({
  onClose,
  onLog,
}: {
  onClose: () => void;
  onLog: (entry: any) => void;
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<MovieCard[]>([]);
  const [selectedMovie, setSelectedMovie] = useState<MovieCard | null>(null);
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [rating, setRating] = useState<number>(8);
  const [rewatch, setRewatch] = useState(false);
  const [review, setReview] = useState("");

  const handleSearch = async (val: string) => {
    setQuery(val);
    if (!val.trim()) {
      setResults([]);
      return;
    }
    const found = await searchMovies({ data: { q: val.trim() } });
    setResults(found);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedMovie) return;
    onLog({
      movieId: selectedMovie.id,
      title: selectedMovie.title,
      poster: selectedMovie.poster,
      year: selectedMovie.year,
      watchedDate: date,
      rating,
      rewatch,
      review,
    });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <div className="w-full max-w-lg rounded-2xl border border-border bg-surface p-6 shadow-2xl animate-in fade-in zoom-in-95 duration-200 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between">
          <div className="label-gold">Film Journal</div>
          <button onClick={onClose} className="text-muted-foreground hover:text-foreground">
            <X className="size-4" />
          </button>
        </div>
        <h3 className="mt-1 font-display text-xl text-foreground">Log a Movie to Your Diary</h3>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          {!selectedMovie ? (
            <div>
              <label className="label-mono mb-1.5 block">Search Movie</label>
              <input
                value={query}
                onChange={(e) => handleSearch(e.target.value)}
                placeholder="Type film title…"
                autoFocus
                className="w-full rounded-xl border border-border/70 bg-surface px-3 py-2 font-sans text-xs text-foreground outline-none focus:border-gold/70"
              />
              {results.length ? (
                <div className="mt-2 max-h-48 overflow-y-auto rounded-xl border border-border/60 bg-surface divide-y divide-border/40">
                  {results.map((m) => (
                    <button
                      type="button"
                      key={m.id}
                      onClick={() => {
                        setSelectedMovie(m);
                        setResults([]);
                      }}
                      className="flex items-center gap-3 w-full p-2.5 text-left hover:bg-surface-2 transition"
                    >
                      <div className="h-10 w-7 rounded bg-surface-2 shrink-0 overflow-hidden">
                        <PosterArt
                          poster={m.poster}
                          title={m.title}
                          year={m.year}
                          className="size-full text-[0.45rem] p-0.5"
                        />
                      </div>
                      <div>
                        <div className="font-display text-xs text-foreground">{m.title}</div>
                        <div className="font-mono text-[0.6rem] text-muted-foreground">{m.year} · ★ {m.rating.toFixed(1)}</div>
                      </div>
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          ) : (
            <div className="flex items-center justify-between rounded-xl border border-gold/40 bg-gold/5 p-3">
              <div className="flex items-center gap-3">
                <div className="h-12 w-8 rounded bg-surface-2 shrink-0 overflow-hidden ring-1 ring-gold/40">
                  <PosterArt
                    poster={selectedMovie.poster}
                    title={selectedMovie.title}
                    year={selectedMovie.year}
                    className="size-full text-[0.45rem] p-0.5"
                  />
                </div>
                <div>
                  <div className="font-display text-sm text-foreground font-medium">{selectedMovie.title}</div>
                  <div className="font-mono text-[0.62rem] text-muted-foreground">{selectedMovie.year}</div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedMovie(null)}
                className="font-mono text-[0.62rem] text-gold hover:underline"
              >
                Change
              </button>
            </div>
          )}

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="label-mono mb-1.5 block">Watch Date</label>
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full rounded-xl border border-border/70 bg-surface px-3 py-2 font-mono text-xs text-foreground outline-none focus:border-gold/70"
              />
            </div>
            <div>
              <label className="label-mono mb-1.5 block">Rating (1–10)</label>
              <select
                value={rating}
                onChange={(e) => setRating(Number(e.target.value))}
                className="w-full rounded-xl border border-border/70 bg-surface px-3 py-2 font-mono text-xs text-foreground outline-none focus:border-gold/70"
              >
                {[10, 9, 8, 7, 6, 5, 4, 3, 2, 1].map((num) => (
                  <option key={num} value={num}>
                    ★ {num} / 10
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <input
              type="checkbox"
              id="rewatch"
              checked={rewatch}
              onChange={(e) => setRewatch(e.target.checked)}
              className="size-4 rounded border-border text-gold focus:ring-gold"
            />
            <label htmlFor="rewatch" className="font-sans text-xs text-foreground cursor-pointer">
              I have watched this film before (Rewatch)
            </label>
          </div>

          <div>
            <label className="label-mono mb-1.5 block">Journal Review / Notes</label>
            <textarea
              value={review}
              onChange={(e) => setReview(e.target.value)}
              placeholder="What struck you about the direction, atmosphere, or cinematography? Write your thoughts..."
              rows={3}
              className="w-full rounded-xl border border-border/70 bg-surface p-3 font-sans text-xs text-foreground outline-none focus:border-gold/70"
            />
          </div>

          <div className="mt-6 flex justify-end gap-2 pt-2 border-t border-border/40">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-border px-4 py-2 font-sans text-xs text-muted-foreground hover:text-foreground"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!selectedMovie}
              className="rounded-xl bg-gold px-5 py-2 font-sans text-xs font-medium text-background transition-transform duration-200 hover:scale-105 hover:bg-gold-soft active:scale-95 disabled:opacity-50"
            >
              Save Diary Log
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
