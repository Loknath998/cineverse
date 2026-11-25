import { createRoute } from "../lib/route";
import { Link } from "../lib/router";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from "react";
import {
  Calendar,
  Clock,
  Download,
  Film,
  Heart,
  Sparkles,
  Star,
} from "lucide-react";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  Cell,
  PieChart,
  Pie,
  Legend,
} from "recharts";

import { toSvg } from "html-to-image";
import { PosterPlaceholder, Portrait } from "../components/site/media";
import { FaqSection } from "../components/site/faq-section";
import { useLibrary } from "../lib/library";
import type { LibraryEntry } from "../lib/library";
import { DEMO_MODE, tmdb } from "../lib/tmdb";
import { img, mapMovie } from "../lib/tmdb-map";
import type { MovieCard } from "../lib/tmdb-map";

export const Route = createRoute({
  path: "/library/stats",
  component: StatsPage,
});

/* ─────────────────────────────────────────────────────────────
   CINEMATIC PALETTE & SHARED STYLES
   ───────────────────────────────────────────────────────────── */
const CINEMA_COLORS = ["#f6c453", "#e0435b", "#2ec4b6", "#ff9f1c", "#9b5de5", "#f15bb5"];

const filmCountLabel = (value: number) => `${value} ${value === 1 ? "film" : "films"}`;

const TOOLTIP_STYLE: CSSProperties = {
  backgroundColor: "rgba(12, 10, 9, 0.96)",
  border: "1px solid rgba(246, 196, 83, 0.38)",
  borderRadius: "0.85rem",
  color: "#fafaf9",
  fontSize: "0.75rem",
  boxShadow: "0 24px 60px -20px rgba(0, 0, 0, 0.9)",
};

const TOOLTIP_LABEL_STYLE: CSSProperties = { color: "#f6c453", fontWeight: 600 };
const TOOLTIP_ITEM_STYLE: CSSProperties = { color: "#fafaf9" };

/* ─────────────────────────────────────────────────────────────
   STATS-ONLY FILM LOADER
   The library grid only needs the first 60 films. CineStats must be
   accurate for the entire library (e.g. 151 logged films), so it
   resolves metadata for every watched entry in small concurrent
   batches and progressively repaints the charts.
   ───────────────────────────────────────────────────────────── */
function entryToCard(entry: LibraryEntry): MovieCard {
  return {
    id: entry.id,
    title: entry.title,
    year: entry.year || "—",
    poster: img(entry.poster, "w500"),
    backdrop: null,
    rating: entry.rating ?? 0,
    votes: 0,
    overview: "",
    genres: [],
  };
}

const STATS_FILM_CACHE = new Map<string, MovieCard[]>();

function useStatsFilms(watched: LibraryEntry[], ready: boolean) {
  const idsKey = useMemo(() => watched.map((w) => w.id).join("|"), [watched]);
  const watchedRef = useRef(watched);
  watchedRef.current = watched;

  const [films, setFilms] = useState<MovieCard[]>(() => watched.map(entryToCard));
  const [loadedKey, setLoadedKey] = useState<string | null>(() =>
    STATS_FILM_CACHE.has(idsKey) ? idsKey : null,
  );

  const analyzing = ready && watched.length > 0 && loadedKey !== idsKey;

  useEffect(() => {
    if (!ready) return;

    const entries = watchedRef.current;
    const base = entries.map(entryToCard);

    if (!entries.length) {
      setFilms([]);
      setLoadedKey(idsKey);
      return;
    }

    const cached = STATS_FILM_CACHE.get(idsKey);
    if (cached) {
      setFilms(cached);
      setLoadedKey(idsKey);
      return;
    }

    setFilms(base);
    setLoadedKey(null);

    if (DEMO_MODE) {
      STATS_FILM_CACHE.set(idsKey, base);
      setLoadedKey(idsKey);
      return;
    }

    let cancelled = false;
    const CHUNK = 16;

    (async () => {
      const byId = new Map(base.map((card) => [card.id, card]));

      for (let i = 0; i < entries.length; i += CHUNK) {
        if (cancelled) return;
        const chunk = entries.slice(i, i + CHUNK);

        const enriched = await Promise.all(
          chunk.map(async (entry) => {
            try {
              const raw = await tmdb<any>(`/movie/${entry.id}`, {
                append_to_response: "credits",
              });
              if (!raw || raw.id !== entry.id) return null;
              return {
                ...mapMovie(raw),
                director:
                  raw.credits?.crew?.find((person: any) => person.job === "Director")?.name ??
                  undefined,
              } as MovieCard;
            } catch {
              return null;
            }
          }),
        );

        if (cancelled) return;

        enriched.forEach((card, index) => {
          if (card) byId.set(chunk[index].id, card);
        });

        const next = entries.map((entry) => byId.get(entry.id) ?? entryToCard(entry));
        STATS_FILM_CACHE.set(idsKey, next);
        setFilms(next);
      }

      if (!cancelled) setLoadedKey(idsKey);
    })();

    return () => {
      cancelled = true;
    };
  }, [idsKey, ready]);

  return { films, analyzing };
}

/* ─────────────────────────────────────────────────────────────
   CARD IMAGE INLINING
   TMDB's CDN serves some cached responses without CORS headers,
   which made html-to-image abort ('Could not render') while
   fetching posters and portraits. Resolve every card image to a
   data URL ourselves (cache-busted, so the CDN always answers
   with CORS) and swap it in before capture, so the exporter never
   touches the network for images.
   ───────────────────────────────────────────────────────────── */
const CARD_IMAGE_CACHE = new Map<string, string>();
const TRANSPARENT_PIXEL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

function cacheBusted(url: string) {
  const separator = url.includes("?") ? "&" : "?";
  return `${url}${separator}cv=${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

async function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

async function imageToDataUrl(url: string): Promise<string | null> {
  if (url.startsWith("data:")) return url;
  const cached = CARD_IMAGE_CACHE.get(url);
  if (cached) return cached;

  // Posters need ~342px, portraits ~185px and the backdrop the full
  // 1080px canvas; downscaling keeps the exported SVG small and fast.
  const maxSide = /\/w1280\//.test(url) || /\/original\//.test(url) ? 1080 : 480;

  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const response = await fetch(cacheBusted(url), {
        mode: "cors",
        cache: "no-store",
        credentials: "omit",
        signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const blob = await response.blob();

      let dataUrl: string;
      try {
        const bitmap = await createImageBitmap(blob);
        const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(bitmap.width * scale));
        canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        const context = canvas.getContext("2d");
        if (!context) throw new Error("Canvas unavailable");
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        bitmap.close();
        dataUrl = canvas.toDataURL("image/jpeg", 0.87);
      } catch {
        dataUrl = await blobToDataUrl(blob);
      }

      if (dataUrl.startsWith("data:")) {
        CARD_IMAGE_CACHE.set(url, dataUrl);
        return dataUrl;
      }
    } catch {
      // Transient CDN/CORS hiccup — retry with a fresh query string.
    }
  }
  return null;
}

async function inlineCardImages(card: HTMLElement) {
  const images = Array.from(card.querySelectorAll("img"));

  await Promise.all(
    images.map(async (image) => {
      const src = image.getAttribute("src") ?? "";
      if (!src) return;
      const dataUrl = await imageToDataUrl(src);
      // A blank pixel keeps the layout intact if one asset is unreachable.
      image.setAttribute("src", dataUrl ?? TRANSPARENT_PIXEL);
    }),
  );

  // Wait for the swapped sources, but never block on decode(): Chrome can
  // defer it indefinitely for a backgrounded tab, which used to look like
  // an export that never finished.
  await Promise.all(
    images.map(
      (image) =>
        new Promise<void>((resolve) => {
          if (image.complete && image.naturalWidth > 0) {
            resolve();
            return;
          }
          const finish = () => {
            window.clearTimeout(timer);
            image.removeEventListener("load", finish);
            image.removeEventListener("error", finish);
            resolve();
          };
          const timer = window.setTimeout(finish, 4000);
          image.addEventListener("load", finish);
          image.addEventListener("error", finish);
        }),
    ),
  );
}

/* ─────────────────────────────────────────────────────────────
   WRAPPED SHARE CARD
   A dedicated 1080×1350 layout rendered off-screen and captured
   with html-to-image, so the download is a premium, pixel-perfect
   Instagram/Twitter slide rather than a screenshot of the page.
   ───────────────────────────────────────────────────────────── */
async function renderWrappedPng(node: HTMLElement): Promise<string> {
  // Build the SVG ourselves and rasterise via <img> load rather than
  // html-to-image's toPng(): its canvas path awaits Image.decode(), which
  // Chrome can defer for minutes when the tab loses focus.
  const svgUrl = await toSvg(node, {
    width: 1080,
    height: 1350,
    skipFonts: true,
  });

  const image = new Image();
  image.decoding = "sync";
  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => reject(new Error("Could not rasterise the Wrapped card"));
    image.src = svgUrl;
  });

  const canvas = document.createElement("canvas");
  canvas.width = 1080;
  canvas.height = 1350;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas 2D is unavailable");
  context.fillStyle = "#070506";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/png");
}

const DIRECTOR_QUOTES: Record<string, string> = {
  "Christopher Nolan":
    "You see the world through Nolan's eyes — time folded, cities bending, and a score thrumming under every choice.",
  "Martin Scorsese":
    "Scorsese's restless camera lives in your bloodstream: guilt, neon, and one more take.",
  "Akira Kurosawa":
    "You watch the world the way Kurosawa framed weather — patient, elemental, quietly epic.",
  "Stanley Kubrick":
    "Kubrick's symmetrical dread is your lens: every corridor leads somewhere inevitable.",
  "Quentin Tarantino":
    "You talk in Tarantino rhythms — sharp, cine-literate, always one needle-drop from legend.",
  "Wes Anderson":
    "You compose life like a Wes Anderson frame: perfectly centred, gently absurd, deeply tender.",
  "David Fincher":
    "You see Fincher's cold precision everywhere — the detail, the obsession, the perfect cut.",
  "Denis Villeneuve":
    "You move through Villeneuve's scale — vast silence, dust and light, destiny at the edge of hearing.",
  "Steven Spielberg":
    "You chase Spielberg's sense of wonder: the light behind the door, the ordinary made mythic.",
  "Hayao Miyazaki":
    "You carry Miyazaki's wind with you — flight, tenderness, and a world worth protecting.",
  "Alfred Hitchcock":
    "You see Hitchcock's geometry in every room: suspense is just a door left ajar.",
  "Satyajit Ray":
    "You hold Ray's humanism close — small lives, enormous grace, the everyday made eternal.",
  "Mani Ratnam":
    "You feel in Mani Ratnam's register — monsoon light, longing, and a frame that aches.",
  "Bong Joon-ho":
    "You read the world in Bong's verticals: upstairs, downstairs, and the absurdity in between.",
};

function buildCinematicQuote(director: string, genre: string): string {
  if (!director || director === "—") {
    return "Every frame is a first frame — your cinema is still being written.";
  }
  const known = DIRECTOR_QUOTES[director];
  if (known) return known;
  const surname = director.trim().split(/\s+/).slice(-1)[0];
  const genreLine =
    genre && genre !== "—" ? `every ${genre.toLowerCase()} story a return` : "every frame a signature";
  return `You see the world through ${surname}'s eyes — ${genreLine}, and a voice only you would notice.`;
}

/* Titles arrive from TMDB with punctuation, accents and alternate casing.
   Normalising them lets us prove that a director actually made a film the
   user has logged before we show their face on the share card. */
function normalizeTitle(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[’'`]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function initialsOf(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();
}

function WrappedShareCard({
  cardRef,
  year,
  personality,
  quote,
  backdrop,
  filmsLogged,
  screenTimeHours,
  avgRating,
  topGenre,
  directors,
  posters,
}: {
  cardRef: RefObject<HTMLDivElement>;
  year: number;
  personality: { title: string; tagline: string };
  quote: string;
  backdrop: string | null;
  filmsLogged: number;
  screenTimeHours: number;
  avgRating: string;
  topGenre: string;
  directors: { name: string; count: number; portrait: string | null }[];
  posters: { title: string; poster: string | null }[];
}) {
  const mono = "ui-monospace, SFMono-Regular, Menlo, monospace";
  const serif = "Georgia, 'Times New Roman', serif";

  const statCells = [
    { label: "Films", value: String(filmsLogged) },
    { label: "Hours", value: `${screenTimeHours}h` },
    { label: "Avg Rating", value: `★ ${avgRating}` },
    { label: "Top Genre", value: topGenre },
  ];

  const titleLength = personality.title.length;
  const titleFont =
    titleLength <= 12
      ? 178
      : titleLength <= 18
        ? 152
        : titleLength <= 24
          ? 128
          : titleLength <= 30
            ? 110
            : 98;

  /* Collage geometry: #1 is the hero, #2–#4 tuck behind it at playful angles. */
  const collage = [
    { left: 4, top: 20, width: 312, rotate: -3.2, z: 6 },
    { left: 332, top: 98, width: 198, rotate: 4.4, z: 3 },
    { left: 518, top: 42, width: 184, rotate: -6.4, z: 4 },
    { left: 684, top: 126, width: 164, rotate: 7.2, z: 2 },
  ];

  return (
    <div
      ref={cardRef}
      style={{
        width: 1080,
        height: 1350,
        position: "relative",
        overflow: "hidden",
        boxSizing: "border-box",
        color: "#fff8ec",
        background: "#050405",
        fontFamily:
          "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Helvetica, Arial, sans-serif",
      }}
    >
      {/* Giant, faded backdrop of the user's #1 film */}
      {backdrop ? (
        <img
          src={backdrop}
          alt=""
          style={{
            position: "absolute",
            inset: 0,
            width: "100%",
            height: "100%",
            objectFit: "cover",
            opacity: 0.66,
            transform: "scale(1.08)",
            filter: "saturate(1.06) contrast(1.04)",
          }}
        />
      ) : null}
      <div
        style={{
          position: "absolute",
          inset: 0,
          background:
            "linear-gradient(178deg, rgba(5,4,5,0.42) 0%, rgba(5,4,5,0.78) 40%, rgba(5,4,5,0.94) 66%, #040304 100%)",
        }}
      />
      <div
        style={{
          position: "absolute",
          inset: 0,
          background:
            "radial-gradient(ellipse at 88% 4%, rgba(246,196,83,0.2), transparent 52%), radial-gradient(ellipse at 4% 96%, rgba(224,67,91,0.16), transparent 46%)",
        }}
      />
      <div
        style={{
          position: "absolute",
          inset: 0,
          opacity: 0.05,
          backgroundImage:
            "linear-gradient(rgba(255,255,255,0.7) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.7) 1px, transparent 1px)",
          backgroundSize: "68px 68px",
          maskImage: "radial-gradient(ellipse at 50% 24%, black, transparent 78%)",
          WebkitMaskImage: "radial-gradient(ellipse at 50% 24%, black, transparent 78%)",
        }}
      />
      <div
        style={{
          position: "absolute",
          inset: 20,
          border: "1.5px solid rgba(246,196,83,0.5)",
          borderRadius: 34,
        }}
      />
      <div
        style={{
          position: "absolute",
          inset: 30,
          border: "1px solid rgba(255,255,255,0.08)",
          borderRadius: 26,
        }}
      />

      <div
        style={{
          position: "relative",
          height: "100%",
          boxSizing: "border-box",
          padding: 48,
          display: "flex",
          flexDirection: "column",
        }}
      >
        {/* Masthead — magazine cover furniture */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "baseline", gap: 12 }}>
            <span style={{ fontFamily: serif, fontSize: 30, fontWeight: 700, letterSpacing: "0.14em" }}>
              CINE<span style={{ color: "#f6c453" }}>VERSE</span>
            </span>
            <span
              style={{
                fontFamily: mono,
                fontSize: 10,
                letterSpacing: "0.34em",
                textTransform: "uppercase",
                color: "rgba(255,255,255,0.42)",
              }}
            >
              Wrapped
            </span>
          </div>
          <div style={{ textAlign: "right" }}>
            <div
              style={{
                fontFamily: mono,
                fontSize: 30,
                fontWeight: 700,
                lineHeight: 1,
                color: "#f6c453",
                letterSpacing: "0.04em",
              }}
            >
              {year}
            </div>
            <div
              style={{
                marginTop: 6,
                fontFamily: mono,
                fontSize: 9,
                letterSpacing: "0.3em",
                textTransform: "uppercase",
                color: "rgba(255,255,255,0.4)",
              }}
            >
              Your cinematic year
            </div>
          </div>
        </div>

        {/* Personality — set oversized and bled past the card edges */}
        <div
          style={{
            marginTop: 28,
            marginLeft: -30,
            marginRight: -30,
            transform: "rotate(-1.6deg)",
            position: "relative",
            zIndex: 5,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 12, marginLeft: 32 }}>
            <span
              style={{
                display: "block",
                width: 36,
                height: 2,
                background: "linear-gradient(90deg, transparent, #f6c453)",
              }}
            />
            <span
              style={{
                fontFamily: mono,
                fontSize: 11,
                letterSpacing: "0.34em",
                textTransform: "uppercase",
                color: "rgba(246,196,83,0.82)",
              }}
            >
              The Personality
            </span>
          </div>
          <div
            style={{
              marginTop: 10,
              fontFamily: serif,
              fontSize: titleFont,
              lineHeight: 0.84,
              fontWeight: 700,
              letterSpacing: "-0.045em",
              textTransform: "uppercase",
              color: "#fff8ec",
              textShadow: "0 22px 60px rgba(0,0,0,0.8), 0 2px 0 rgba(0,0,0,0.4)",
            }}
          >
            {personality.title}
          </div>
          <div
            style={{
              marginTop: 20,
              marginLeft: 32,
              display: "inline-block",
              padding: "7px 16px",
              borderLeft: "2px solid rgba(246,196,83,0.75)",
              background: "rgba(0,0,0,0.32)",
              fontFamily: serif,
              fontStyle: "italic",
              fontSize: 24,
              color: "#f3c96f",
            }}
          >
            {personality.tagline}
          </div>
        </div>

        {/* Poster collage — #1 dominates, the rest tuck in behind */}
        <div style={{ position: "relative", height: 494, marginTop: 16, zIndex: 4 }}>
          <div
            style={{
              position: "absolute",
              top: 2,
              right: 4,
              fontFamily: mono,
              fontSize: 9,
              letterSpacing: "0.3em",
              textTransform: "uppercase",
              color: "rgba(246,196,83,0.6)",
            }}
          >
            Top rated · {year}
          </div>

          {posters.slice(0, 4).map((film, index) => {
            const slot = collage[index];
            const isLead = index === 0;
            return (
              <div
                key={`${film.title}-${index}`}
                style={{
                  position: "absolute",
                  left: slot.left,
                  top: slot.top,
                  width: slot.width,
                  transform: `rotate(${slot.rotate}deg)`,
                  zIndex: slot.z,
                }}
              >
                <div
                  style={{
                    position: "relative",
                    aspectRatio: "2 / 3",
                    borderRadius: isLead ? 18 : 12,
                    overflow: "hidden",
                    border: isLead
                      ? "2px solid rgba(246,196,83,0.85)"
                      : "1.5px solid rgba(255,255,255,0.22)",
                    background: "linear-gradient(160deg,#241a12,#0b0908)",
                    boxShadow: isLead
                      ? "0 42px 90px -20px rgba(0,0,0,0.95), 0 0 60px -12px rgba(246,196,83,0.38)"
                      : "0 26px 60px -18px rgba(0,0,0,0.95)",
                  }}
                >
                  {film.poster ? (
                    <img
                      src={film.poster}
                      alt={film.title}
                      style={{ width: "100%", height: "100%", objectFit: "cover" }}
                    />
                  ) : (
                    <div
                      style={{
                        width: "100%",
                        height: "100%",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        padding: 12,
                        textAlign: "center",
                        fontSize: isLead ? 20 : 13,
                        color: "rgba(255,255,255,0.6)",
                      }}
                    >
                      {film.title}
                    </div>
                  )}
                  <div
                    style={{
                      position: "absolute",
                      inset: 0,
                      background: "linear-gradient(180deg, transparent 60%, rgba(0,0,0,0.88))",
                    }}
                  />
                  <div
                    style={{
                      position: "absolute",
                      top: isLead ? 12 : 8,
                      left: isLead ? 12 : 8,
                      display: "grid",
                      placeItems: "center",
                      minWidth: isLead ? 40 : 26,
                      height: isLead ? 34 : 24,
                      padding: isLead ? "0 12px" : "0 6px",
                      borderRadius: 999,
                      background: isLead ? "#f6c453" : "rgba(0,0,0,0.72)",
                      border: isLead ? "none" : "1px solid rgba(246,196,83,0.5)",
                      color: isLead ? "#140d05" : "#f6c453",
                      fontFamily: mono,
                      fontSize: isLead ? 15 : 11,
                      fontWeight: 800,
                      letterSpacing: "0.06em",
                    }}
                  >
                    #{index + 1}
                  </div>
                  {isLead ? (
                    <div
                      style={{
                        position: "absolute",
                        left: 14,
                        right: 14,
                        bottom: 12,
                        fontFamily: serif,
                        fontSize: 19,
                        fontStyle: "italic",
                        fontWeight: 600,
                        lineHeight: 1.15,
                        color: "#fff8ec",
                      }}
                    >
                      {film.title}
                    </div>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>

        {/* Ticket-stub quote + auteur strip, overlapping the collage */}
        <div
          style={{
            marginTop: -58,
            position: "relative",
            zIndex: 8,
            display: "flex",
            alignItems: "flex-start",
            gap: 24,
          }}
        >
          <div
            style={{
              flex: "0 0 600px",
              position: "relative",
              transform: "rotate(-2.6deg)",
              background: "linear-gradient(135deg, #241a0c 0%, #140e08 55%, #1d0f12 100%)",
              border: "2px dashed rgba(246,196,83,0.62)",
              borderRadius: 20,
              padding: "18px 26px 20px",
              boxShadow:
                "inset 0 1px 0 rgba(246,196,83,0.18), 0 30px 70px -22px rgba(0,0,0,0.95)",
            }}
          >
            <div
              style={{
                position: "absolute",
                top: -22,
                right: -18,
                width: 62,
                height: 62,
                borderRadius: "50%",
                background: "#0b0806",
                border: "2px solid rgba(246,196,83,0.72)",
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                transform: "rotate(9deg)",
                color: "#f6c453",
              }}
            >
              <span style={{ fontFamily: serif, fontSize: 20, fontWeight: 700, lineHeight: 1 }}>CV</span>
              <span style={{ fontFamily: mono, fontSize: 7, letterSpacing: "0.14em" }}>SEAL</span>
            </div>

            <div
              style={{
                fontFamily: mono,
                fontSize: 11,
                letterSpacing: "0.32em",
                textTransform: "uppercase",
                color: "rgba(246,196,83,0.78)",
              }}
            >
              Your Cinematic Quote
            </div>
            <div
              style={{
                marginTop: 10,
                fontFamily: serif,
                fontStyle: "italic",
                fontSize: 23,
                lineHeight: 1.36,
                color: "rgba(255,248,236,0.94)",
              }}
            >
              {quote}
            </div>
            <div
              style={{
                marginTop: 14,
                display: "flex",
                alignItems: "center",
                gap: 10,
                fontFamily: mono,
                fontSize: 9,
                letterSpacing: "0.24em",
                textTransform: "uppercase",
                color: "rgba(255,255,255,0.36)",
              }}
            >
              <span style={{ width: 18, height: 1, background: "rgba(246,196,83,0.5)" }} />
              Admit one · Cineverse
            </div>
          </div>

          {directors.length ? (
            <div style={{ flex: 1, minWidth: 0, paddingTop: 2 }}>
              <div
                style={{
                  fontFamily: mono,
                  fontSize: 10,
                  letterSpacing: "0.3em",
                  textTransform: "uppercase",
                  color: "rgba(246,196,83,0.72)",
                }}
              >
                Your Auteurs
              </div>
              <div
                style={{
                  marginTop: 12,
                  display: "grid",
                  gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
                  gap: 8,
                }}
              >
                {directors.map((director) => (
                  <div key={director.name} style={{ textAlign: "center", minWidth: 0 }}>
                    <div
                      style={{
                        margin: "0 auto",
                        width: 84,
                        height: 84,
                        borderRadius: "50%",
                        overflow: "hidden",
                        border: "2px solid rgba(246,196,83,0.6)",
                        background: "#171009",
                        boxShadow: "0 0 24px rgba(246,196,83,0.22)",
                      }}
                    >
                      {director.portrait ? (
                        <img
                          src={director.portrait}
                          alt={director.name}
                          style={{ width: "100%", height: "100%", objectFit: "cover" }}
                        />
                      ) : (
                        <div
                          style={{
                            width: "100%",
                            height: "100%",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            fontSize: 24,
                            fontWeight: 700,
                            color: "#f6c453",
                          }}
                        >
                          {initialsOf(director.name)}
                        </div>
                      )}
                    </div>
                    <div
                      style={{
                        marginTop: 8,
                        fontSize: 11.5,
                        fontWeight: 600,
                        lineHeight: 1.2,
                        color: "rgba(255,248,236,0.92)",
                      }}
                    >
                      {director.name}
                    </div>
                    <div
                      style={{
                        marginTop: 3,
                        fontFamily: mono,
                        fontSize: 8,
                        letterSpacing: "0.12em",
                        textTransform: "uppercase",
                        color: "rgba(255,255,255,0.38)",
                      }}
                    >
                      {director.count} {director.count === 1 ? "film" : "films"}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </div>

        {/* Stats + watermark */}
        <div style={{ marginTop: "auto", paddingTop: 22 }}>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(4, 1fr)",
              gap: 12,
              borderTop: "1px solid rgba(246,196,83,0.24)",
              paddingTop: 20,
            }}
          >
            {statCells.map((cell) => (
              <div key={cell.label} style={{ textAlign: "center" }}>
                <div
                  style={{
                    fontFamily: serif,
                    fontSize: 34,
                    fontWeight: 700,
                    lineHeight: 1,
                    color: "#fff8ec",
                  }}
                >
                  {cell.value}
                </div>
                <div
                  style={{
                    marginTop: 7,
                    fontFamily: mono,
                    fontSize: 10,
                    letterSpacing: "0.22em",
                    textTransform: "uppercase",
                    color: "rgba(255,255,255,0.4)",
                  }}
                >
                  {cell.label}
                </div>
              </div>
            ))}
          </div>
          <div
            style={{
              marginTop: 22,
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              fontFamily: mono,
              fontSize: 12,
              letterSpacing: "0.2em",
              textTransform: "uppercase",
              color: "rgba(255,255,255,0.32)",
            }}
          >
            <span>
              CINE<span style={{ color: "rgba(246,196,83,0.85)" }}>VERSE</span>
            </span>
            <span style={{ color: "rgba(246,196,83,0.72)" }}>cineverse.app</span>
          </div>
        </div>
      </div>
    </div>
  );
}
/* ─────────────────────────────────────────────────────────────
   SMALL PRESENTATION COMPONENTS
   ───────────────────────────────────────────────────────────── */
function WrappedHeader({
  eyebrow,
  title,
  subtitle,
  hero = false,
}: {
  eyebrow: string;
  title: string;
  subtitle?: string;
  hero?: boolean;
}) {
  return (
    <div>
      <div className="flex items-center gap-3 font-mono text-[0.6rem] uppercase tracking-[0.35em] text-amber-300/70">
        <span className="h-px w-8 bg-gradient-to-r from-transparent to-amber-300/70" />
        <span>{eyebrow}</span>
      </div>
      <h2
        className={
          hero
            ? "mt-3 bg-gradient-to-b from-white via-amber-50 to-amber-300/80 bg-clip-text font-display text-4xl font-bold leading-[0.95] tracking-tight text-transparent drop-shadow-[0_0_30px_rgba(246,196,83,0.25)] sm:text-5xl lg:text-6xl"
            : "mt-3 font-display text-3xl font-bold leading-tight tracking-tight text-white drop-shadow-[0_0_26px_rgba(246,196,83,0.24)] sm:text-4xl"
        }
      >
        {title}
      </h2>
      {subtitle ? (
        <p className="mt-2 max-w-2xl font-serif text-xs italic leading-relaxed text-white/45 sm:text-sm">
          {subtitle}
        </p>
      ) : null}
    </div>
  );
}

function Panel({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={`relative overflow-hidden rounded-3xl border border-white/10 bg-white/[0.025] p-5 shadow-[0_30px_80px_-40px_rgba(0,0,0,0.95)] backdrop-blur-xl sm:p-6 ${className}`}
    >
      <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-amber-300/45 to-transparent" />
      <div className="pointer-events-none absolute -left-16 -top-16 size-40 rounded-full bg-amber-400/5 blur-3xl" />
      {children}
    </section>
  );
}

function HudMetric({
  icon,
  label,
  value,
  suffix,
  hint,
  className = "",
}: {
  icon: ReactNode;
  label: string;
  value: string | number;
  suffix?: string;
  hint: string;
  className?: string;
}) {
  return (
    <div
      className={`group relative overflow-hidden rounded-2xl border border-white/10 bg-white/[0.03] p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] backdrop-blur-md sm:p-5 ${className}`}
    >
      <span className="pointer-events-none absolute left-2 top-2 size-3 border-l border-t border-amber-300/40" />
      <span className="pointer-events-none absolute right-2 top-2 size-3 border-r border-t border-amber-300/40" />
      <span className="pointer-events-none absolute bottom-2 left-2 size-3 border-b border-l border-amber-300/25" />
      <span className="pointer-events-none absolute bottom-2 right-2 size-3 border-b border-r border-amber-300/25" />
      <span
        className="pointer-events-none absolute inset-x-0 top-0 h-6 bg-gradient-to-b from-amber-300/12 to-transparent"
        style={{ animation: "cv-hud-scan 5.5s linear infinite" }}
      />

      <div className="relative z-10 flex items-center gap-1.5 font-mono text-[0.58rem] uppercase tracking-[0.24em] text-amber-200/60">
        <span className="text-amber-300/80">{icon}</span>
        <span>{label}</span>
      </div>

      <div className="relative z-10 mt-3 flex items-baseline gap-1">
        <span className="bg-gradient-to-b from-white via-amber-100 to-amber-400 bg-clip-text font-display text-4xl font-bold leading-none tracking-tight text-transparent drop-shadow-[0_0_20px_rgba(246,196,83,0.35)] sm:text-5xl">
          {value}
        </span>
        {suffix ? (
          <span className="font-mono text-base text-amber-200/60 sm:text-lg">{suffix}</span>
        ) : null}
      </div>

      <div className="relative z-10 mt-2 font-mono text-[0.58rem] text-white/35">{hint}</div>
    </div>
  );
}

function ChartSkeleton({ label }: { label: string }) {
  return (
    <div className="flex h-72 flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-white/10 bg-white/[0.015]">
      <Sparkles className="size-6 animate-pulse text-amber-300/70" />
      <p className="font-mono text-[0.6rem] uppercase tracking-[0.28em] text-white/40">{label}</p>
    </div>
  );
}

function WallPoster({
  movie,
  score,
  rank,
}: {
  movie: MovieCard;
  score: number;
  rank: number;
}) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [movie.poster, movie.id]);

  const src = img(movie.poster, "w500");

  return (
    <Link
      to="/movie/$id"
      params={{ id: String(movie.id) }}
      className="group/card relative block focus:outline-none"
    >
      <div className="relative aspect-[2/3] overflow-hidden rounded-2xl bg-[#12100e] shadow-[0_18px_40px_-18px_rgba(0,0,0,0.95)] ring-1 ring-white/10 transition-all duration-500 ease-out group-hover/card:-translate-y-2 group-hover/card:rotate-[1.5deg] group-hover/card:scale-[1.05] group-hover/card:shadow-[0_30px_75px_-18px_rgba(246,196,83,0.55)] group-hover/card:ring-amber-300/70">
        {src && !failed ? (
          <img
            src={src}
            alt={`${movie.title} poster`}
            loading="lazy"
            onError={() => setFailed(true)}
            className="size-full object-cover"
          />
        ) : (
          <PosterPlaceholder
            title={movie.title}
            year={movie.year}
            genre={movie.genres?.[0] ?? movie.director}
          />
        )}

        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/95 via-black/15 to-transparent opacity-85" />

        <span className="pointer-events-none absolute left-2 top-2 z-10 grid size-7 place-items-center rounded-full bg-black/75 font-mono text-[0.6rem] font-bold text-amber-300 shadow-md ring-1 ring-amber-300/50 backdrop-blur-md">
          {String(rank).padStart(2, "0")}
        </span>

        <div className="pointer-events-none absolute inset-x-0 bottom-0 translate-y-3 p-3 opacity-0 transition-all duration-500 group-hover/card:translate-y-0 group-hover/card:opacity-100">
          <div className="line-clamp-1 font-display text-sm font-semibold text-white">
            {movie.title}
          </div>
          <div className="mt-1 flex items-center justify-between font-mono text-[0.6rem]">
            <span className="text-amber-300">★ {score.toFixed(1)}</span>
            <span className="text-white/55">{movie.year}</span>
          </div>
        </div>
      </div>
    </Link>
  );
}

/* ─────────────────────────────────────────────────────────────
   PAGE
   ───────────────────────────────────────────────────────────── */
function StatsPage() {
  const { ready, watched, watchlist, favorites, ratings, diary } = useLibrary();

  /* The diary is the authoritative viewing history, so merge it with the
     `watched` list before reading any metadata. This keeps CineStats accurate
     for libraries that were seeded from a Letterboxd diary rather than by
     using the "mark watched" button. */
  const statsEntries = useMemo<LibraryEntry[]>(() => {
    const byId = new Map<number, LibraryEntry>();
    for (const entry of watched) byId.set(entry.id, entry);
    for (const entry of diary) {
      if (byId.has(entry.movieId)) continue;
      byId.set(entry.movieId, {
        id: entry.movieId,
        title: entry.title,
        poster: entry.poster,
        year: entry.year,
        rating: entry.rating ?? 0,
        addedAt: entry.loggedAt,
      });
    }
    return Array.from(byId.values());
  }, [watched, diary]);

  const { films: statsFilms, analyzing } = useStatsFilms(statsEntries, ready);
  const hasLibrary = statsEntries.length > 0;
  const wrappedYear = new Date().getFullYear();

  const [shareStatus, setShareStatus] = useState<string | null>(null);
  const [isSharing, setIsSharing] = useState(false);
  const shareTimer = useRef<number | null>(null);
  const shareCardRef = useRef<HTMLDivElement | null>(null);

  useEffect(
    () => () => {
      if (shareTimer.current) window.clearTimeout(shareTimer.current);
    },
    [],
  );

  /* 1. Screen time — only count known runtimes, never invent 105 minutes */
  const totalRuntimeMinutes = useMemo(
    () => statsFilms.reduce((sum, film) => sum + (film.runtime ?? 0), 0),
    [statsFilms],
  );

  const runtimeDisplay = useMemo(() => {
    const hours = Math.floor(totalRuntimeMinutes / 60);
    const days = (hours / 24).toFixed(1);
    return { hours, days };
  }, [totalRuntimeMinutes]);

  /* 2. Average rating */
  const ratingValues = useMemo(() => Object.values(ratings), [ratings]);
  const avgRating = useMemo(() => {
    if (!ratingValues.length) return "—";
    return (ratingValues.reduce((a, b) => a + b, 0) / ratingValues.length).toFixed(1);
  }, [ratingValues]);

  /* 3. Rating distribution */
  const ratingData = useMemo(() => {
    const dist: Record<number, number> = {
      1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0, 8: 0, 9: 0, 10: 0,
    };
    for (const r of ratingValues) {
      const rounded = Math.min(10, Math.max(1, Math.round(r)));
      dist[rounded] = (dist[rounded] || 0) + 1;
    }
    return Object.entries(dist).map(([star, count]) => ({
      score: `★${star}`,
      count,
    }));
  }, [ratingValues]);

  /* 4. Decade distribution */
  const decadeData = useMemo(() => {
    const counts = new Map<string, number>();
    for (const film of statsEntries) {
      if (!film.year || film.year === "—") continue;
      const decade = `${film.year.slice(0, 3)}0s`;
      counts.set(decade, (counts.get(decade) || 0) + 1);
    }
    return Array.from(counts.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([decade, count]) => ({ decade, count }));
  }, [statsEntries]);

  /* 5. Genre breakdown — all watched films, not just the first 60 */
  const genreData = useMemo(() => {
    const counts = new Map<string, number>();
    for (const film of statsFilms) {
      for (const genre of film.genres || []) {
        counts.set(genre, (counts.get(genre) || 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6);
  }, [statsFilms]);

  const genrePieData = useMemo(
    () => genreData.map(([name, count]) => ({ name, value: count })),
    [genreData],
  );

  /* 6. Director breakdown — all watched films */
  const topDirectors = useMemo(() => {
    const counts = new Map<string, number>();
    for (const film of statsFilms) {
      if (film.director && film.director !== "Unknown" && film.director !== "—") {
        counts.set(film.director, (counts.get(film.director) || 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6);
  }, [statsFilms]);

  const topDirectorsData = useMemo(
    () => topDirectors.map(([name, count]) => ({ name, count })),
    [topDirectors],
  );

  /* Portraits for the Wrapped card. TMDB people search is noisy for short
     names (e.g. "Nelson" pulls an unrelated actor), so a face is only shown
     when the candidate is an exact name match, is credited as a director, and
     has genuinely directed one of the films logged in this library. Anything
     ambiguous stays ambiguous — the card falls back to a monogram instead. */
  const topDirectorNames = useMemo(
    () => topDirectorsData.slice(0, 3).map((director) => director.name),
    [topDirectorsData],
  );
  const directorPortraitCache = useRef<Map<string, string | null>>(new Map());
  const [directorPortraits, setDirectorPortraits] = useState<Record<string, string | null>>({});

  useEffect(() => {
    if (!topDirectorNames.length) return;
    let cancelled = false;

    const loggedTitles = new Set(
      statsFilms.map((film) => normalizeTitle(film.title)).filter(Boolean),
    );
    const cacheSalt = Array.from(loggedTitles).sort().join("|");

    const resolvePortrait = async (name: string): Promise<string | null> => {
      const cacheKey = `${name}::${cacheSalt}`;
      const cached = directorPortraitCache.current.get(cacheKey);
      if (cached !== undefined) return cached;

      let portrait: string | null = null;

      try {
        const search = await tmdb<{ results?: any[] }>("/search/person", {
          query: name,
          include_adult: "false",
        });

        const candidates = (search?.results ?? []).filter(
          (person) =>
            typeof person?.name === "string" &&
            normalizeTitle(person.name) === normalizeTitle(name) &&
            person.known_for_department === "Directing",
        );

        // Prefer people whose TMDB "known for" credits already match the library.
        const knownForScore = (person: any) =>
          (person.known_for ?? []).reduce((score: number, work: any) => {
            const title = normalizeTitle(
              work?.title ?? work?.name ?? work?.original_title ?? "",
            );
            return title && loggedTitles.has(title) ? score + 1 : score;
          }, 0);

        const ranked = candidates
          .map((person) => ({ person, knownFor: knownForScore(person) }))
          .sort((a, b) => b.knownFor - a.knownFor);

        for (const { person } of ranked.slice(0, 3)) {
          if (!person.profile_path) continue;
          try {
            // Directing credits are the strongest possible proof of identity.
            const credits = await tmdb<any>(`/person/${person.id}`, {
              append_to_response: "movie_credits",
            });
            const directed = new Set<string>(
              (credits?.movie_credits?.crew ?? [])
                .filter((credit: any) => credit?.job === "Director" && credit?.title)
                .map((credit: any) => normalizeTitle(credit.title)),
            );
            const madeALoggedFilm = Array.from(directed).some((title) =>
              loggedTitles.has(title),
            );
            if (madeALoggedFilm) {
              portrait = img(person.profile_path, "w185");
              break;
            }
          } catch {
            // Try the next same-name candidate.
          }
        }
      } catch {
        portrait = null;
      }

      directorPortraitCache.current.set(cacheKey, portrait);
      return portrait;
    };

    void Promise.all(
      topDirectorNames.map(async (name) => {
        const portrait = await resolvePortrait(name);
        if (cancelled) return;
        setDirectorPortraits((prev) =>
          prev[name] === portrait ? prev : { ...prev, [name]: portrait },
        );
      }),
    );

    return () => {
      cancelled = true;
    };
  }, [topDirectorNames, statsFilms]);

  /* 7. Poster wall */
  const topRatedFilms = useMemo(() => {
    return [...statsFilms]
      .map((film) => ({
        film,
        score: ratings[film.id] ?? film.rating ?? 0,
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 12);
  }, [statsFilms, ratings]);

  const topGenre = genreData[0]?.[0] ?? "—";
  const topDirector = topDirectors[0]?.[0] ?? "—";

  /* The #1 film floods the Wrapped card as a giant, heavily dimmed backdrop. */
  const wrappedBackdrop = useMemo(() => {
    const leader = topRatedFilms[0]?.film;
    return leader?.backdrop ?? leader?.poster ?? null;
  }, [topRatedFilms]);

  const cinematicQuote = useMemo(
    () => buildCinematicQuote(topDirector, topGenre),
    [topDirector, topGenre],
  );

  const shareDirectors = useMemo(
    () =>
      topDirectorsData.slice(0, 3).map((director) => ({
        ...director,
        portrait: directorPortraits[director.name] ?? null,
      })),
    [topDirectorsData, directorPortraits],
  );

  const sharePosters = useMemo(
    () =>
      topRatedFilms.slice(0, 4).map(({ film }) => ({
        title: film.title,
        poster: film.poster,
      })),
    [topRatedFilms],
  );

  /* 8. Film personality */
  const personality = useMemo(() => {
    if (statsEntries.length < 3) {
      return {
        title: "The Emerging Cinephile",
        tagline: "Your cinema journey is beginning.",
        description:
          "Log more films to reveal your dominant cinematic eras, preferred auteur patterns, and viewing habits.",
      };
    }

    const pre80s = statsEntries.filter((f) => f.year && parseInt(f.year) < 1980).length;
    const classicRatio = pre80s / statsEntries.length;
    const avgNum = parseFloat(avgRating) || 7.0;

    if (classicRatio > 0.45) {
      return {
        title: "The Archive Preservationist",
        tagline: "Devoted to the classic canon and film history.",
        description: `Over ${Math.round(
          classicRatio * 100,
        )}% of your library comes from pre-1980 cinema. You value historical weight, celluloid texture, and the foundational masters.`,
      };
    }

    if (topDirectors.length && topDirectors[0][1] >= 3) {
      return {
        title: "The Auteur Devotee",
        tagline: "Cinema explored through the eyes of visionary directors.",
        description: `You gravitate toward complete filmographies, with frequent returns to ${topDirectors[0][0]} and signature masterworks.`,
      };
    }

    if (avgNum >= 8.5) {
      return {
        title: "The Discerning Connoisseur",
        tagline: "High standards, deeply treasured masterworks.",
        description: `With an average rating of ★${avgRating}, you reserve your highest praise for cinema that truly transcends.`,
      };
    }

    return {
      title: "The Eclectic Film Explorer",
      tagline: "Curious across styles, eras, and borders.",
      description:
        "Your viewing spans multiple decades and genres, seeking out fresh narratives across global cinema.",
    };
  }, [statsEntries, avgRating, topDirectors]);

  const personalityReady = !analyzing || statsEntries.length < 3;

  /* 9. Wrapped share card */
  const downloadWrapped = async () => {
    const source = shareCardRef.current;
    if (!personalityReady || !hasLibrary || !source || isSharing) return;

    setIsSharing(true);
    setShareStatus("Rendering your Wrapped card…");

    // Capture a private clone, not the live card: React can repaint the
    // off-screen copy (portraits and posters resolve asynchronously), which
    // would reintroduce remote <img> sources mid-export.
    const card = source.cloneNode(true) as HTMLElement;
    const holder = document.createElement("div");
    holder.setAttribute("aria-hidden", "true");
    Object.assign(holder.style, {
      position: "fixed",
      top: "0",
      left: "-10000px",
      width: "1080px",
      height: "1350px",
      pointerEvents: "none",
      zIndex: "-1",
    });
    holder.appendChild(card);
    document.body.appendChild(holder);

    try {
      // Inline posters, portraits and the backdrop first: html-to-image
      // otherwise fetches them itself, and TMDB's CDN can omit CORS
      // headers on cached hits, which used to abort the whole render.
      await inlineCardImages(card);

      let dataUrl = "";
      let lastError: unknown = null;

      for (let attempt = 0; attempt < 2 && !dataUrl; attempt += 1) {
        try {
          dataUrl = await Promise.race([
            renderWrappedPng(card),
            new Promise<string>((_, reject) =>
              window.setTimeout(
                () => reject(new Error("Timed out while rasterising the card")),
                90000,
              ),
            ),
          ]);
        } catch (error) {
          lastError = error;
          if (attempt === 0) {
            await new Promise((resolve) => window.setTimeout(resolve, 400));
          }
        }
      }

      if (!dataUrl) throw lastError ?? new Error("Renderer returned an empty card");

      const anchor = document.createElement("a");
      anchor.href = dataUrl;
      anchor.download = `cineverse-wrapped-${wrappedYear}.png`;
      anchor.click();

      setShareStatus("Wrapped card saved to your device");
    } catch (error) {
      console.error("[CineVerse] Wrapped card render failed", error);
      setShareStatus("Could not render the card — please try again");
    } finally {
      holder.remove();
      setIsSharing(false);
      if (shareTimer.current) window.clearTimeout(shareTimer.current);
      shareTimer.current = window.setTimeout(() => setShareStatus(null), 3200);
    }
  };

  if (!ready) {
    return (
      <div className="relative -mx-4 -mt-10 overflow-hidden rounded-[2rem] border border-white/10 bg-[#070506] px-6 py-16 text-white sm:-mx-8 sm:px-10">
        <div className="mx-auto max-w-xl animate-pulse space-y-5">
          <div className="h-4 w-40 rounded-full bg-white/10" />
          <div className="h-16 w-3/4 rounded-2xl bg-white/10" />
          <div className="h-40 rounded-3xl bg-white/[0.05]" />
        </div>
      </div>
    );
  }

  const chartTick = { fill: "rgba(255,255,255,0.42)", fontSize: 11 };
  const axisTick = { fill: "rgba(255,255,255,0.38)", fontSize: 10 };

  return (
    <div className="-mx-4 -mt-10 sm:-mx-8">
      <style>{`
        @keyframes cv-hud-scan {
          0% { transform: translateY(-140%); opacity: 0; }
          15% { opacity: 0.9; }
          100% { transform: translateY(420%); opacity: 0; }
        }
        @keyframes cv-float {
          0%, 100% { transform: translate3d(0, 0, 0) scale(1); opacity: 0.7; }
          50% { transform: translate3d(2%, 3%, 0) scale(1.08); opacity: 1; }
        }
        @keyframes cv-halo {
          0%, 100% { opacity: 0.45; transform: scale(1); }
          50% { opacity: 0.9; transform: scale(1.015); }
        }
      `}</style>

      <div className="relative isolate overflow-hidden rounded-[2rem] border border-white/10 bg-[#070506] px-4 pb-6 pt-10 text-white shadow-[0_50px_140px_-50px_rgba(0,0,0,0.95)] sm:px-8 sm:pt-12">
        {/* Cinematic background: projector beam + gold/crimson glows + faint grid */}
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10">
          <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgba(246,196,83,0.13),transparent_55%),radial-gradient(ellipse_at_bottom_right,rgba(224,67,91,0.09),transparent_50%)]" />
          <div
            className="absolute -left-40 -top-32 size-[34rem] rounded-full bg-amber-500/10 blur-[130px]"
            style={{ animation: "cv-float 15s ease-in-out infinite" }}
          />
          <div
            className="absolute -right-40 top-1/3 size-[30rem] rounded-full bg-rose-600/10 blur-[130px]"
            style={{ animation: "cv-float 19s ease-in-out infinite reverse" }}
          />
          <div className="absolute left-1/2 top-0 h-[120%] w-[72%] -translate-x-1/2 bg-[conic-gradient(from_170deg_at_50%_0%,transparent_0deg,rgba(246,196,83,0.12)_18deg,transparent_42deg)] blur-2xl" />
          <div
            className="absolute inset-0 opacity-[0.055]"
            style={{
              backgroundImage:
                "linear-gradient(rgba(255,255,255,0.55) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.55) 1px, transparent 1px)",
              backgroundSize: "64px 64px",
              maskImage: "radial-gradient(ellipse at 50% 18%, black, transparent 72%)",
              WebkitMaskImage: "radial-gradient(ellipse at 50% 18%, black, transparent 72%)",
            }}
          />
        </div>

        {/* Masthead */}
        <WrappedHeader
          hero
          eyebrow={`${wrappedYear} · YOUR CINEMATIC YEAR IN REVIEW`}
          title="Personal CineStats"
          subtitle="A spotlight on the films, faces and fixations that made your year at the movies."
        />

        {/* ─────────────────────────────────────────────
            HERO: FILM PERSONALITY
           ───────────────────────────────────────────── */}
        <section className="relative mt-10">
          <div
            aria-hidden="true"
            className="absolute -inset-1 rounded-[2.6rem] bg-[conic-gradient(from_0deg,rgba(246,196,83,0.08),rgba(246,196,83,0.55),rgba(224,67,91,0.30),rgba(46,196,182,0.25),rgba(246,196,83,0.08))] blur-xl"
            style={{ animation: "cv-halo 7s ease-in-out infinite" }}
          />

          <div className="relative overflow-hidden rounded-[2.3rem] border border-amber-300/35 bg-[radial-gradient(ellipse_at_top,rgba(246,196,83,0.16),transparent_55%),linear-gradient(180deg,rgba(22,16,10,0.98),rgba(7,6,6,0.99))] px-5 py-12 text-center shadow-[0_0_120px_-25px_rgba(246,196,83,0.4)] sm:px-12 sm:py-16">
            <span className="pointer-events-none absolute left-5 top-5 size-10 border-l border-t border-amber-300/35" />
            <span className="pointer-events-none absolute right-5 top-5 size-10 border-r border-t border-amber-300/35" />
            <span className="pointer-events-none absolute bottom-5 left-5 size-10 border-b border-l border-amber-300/35" />
            <span className="pointer-events-none absolute bottom-5 right-5 size-10 border-b border-r border-amber-300/35" />

            <div className="mx-auto flex w-fit items-center gap-2 rounded-full border border-amber-300/40 bg-amber-300/10 px-4 py-1.5 font-mono text-[0.58rem] uppercase tracking-[0.3em] text-amber-200 shadow-[0_0_30px_-8px_rgba(246,196,83,0.6)]">
              <Sparkles className="size-3.5" />
              <span>CineVerse Wrapped</span>
            </div>

            <div className="mt-8 font-mono text-[0.6rem] uppercase tracking-[0.42em] text-white/35">
              Your Film Personality
            </div>

            {personalityReady ? (
              <div className="animate-in fade-in zoom-in-95 duration-700">
                <h2 className="mx-auto mt-4 max-w-4xl bg-gradient-to-b from-white via-amber-50 to-amber-400 bg-clip-text font-display text-5xl font-bold leading-[0.92] tracking-tight text-transparent drop-shadow-[0_0_35px_rgba(246,196,83,0.28)] sm:text-6xl lg:text-7xl">
                  {personality.title}
                </h2>
                <p className="mx-auto mt-5 max-w-3xl font-display text-lg italic text-amber-200/90 sm:text-2xl">
                  “{personality.tagline}”
                </p>
                <p className="mx-auto mt-5 max-w-2xl font-sans text-sm leading-relaxed text-white/55 sm:text-base">
                  {personality.description}
                </p>
              </div>
            ) : (
              <div className="mx-auto mt-6 max-w-2xl animate-pulse space-y-4">
                <div className="mx-auto h-14 w-4/5 rounded-2xl bg-white/10 sm:h-20" />
                <div className="mx-auto h-5 w-3/5 rounded-full bg-white/[0.07]" />
                <div className="mx-auto h-4 w-2/3 rounded-full bg-white/[0.05]" />
                <p className="pt-2 font-mono text-[0.6rem] uppercase tracking-[0.28em] text-amber-200/60">
                  Analysing {statsEntries.length} films…
                </p>
              </div>
            )}

            <div className="mt-8 flex flex-wrap items-center justify-center gap-2">
              {[
                `Top genre · ${topGenre}`,
                `Most-watched · ${topDirector}`,
                `${statsEntries.length} films logged`,
              ].map((chip) => (
                <span
                  key={chip}
                  className="rounded-full border border-white/10 bg-white/[0.04] px-3 py-1.5 font-mono text-[0.58rem] uppercase tracking-[0.16em] text-white/55 backdrop-blur-sm"
                >
                  {chip}
                </span>
              ))}
            </div>

            {personalityReady ? (
              <>
                <p className="mx-auto mt-7 max-w-2xl font-display text-sm italic leading-relaxed text-amber-100/85 sm:text-base">
                  “{cinematicQuote}”
                </p>

                <div className="mx-auto mt-8 grid w-full max-w-4xl gap-4 text-left sm:grid-cols-[1fr_1.15fr]">
                  <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
                    <div className="font-mono text-[0.55rem] uppercase tracking-[0.26em] text-amber-200/60">
                      Your top directors
                    </div>
                    <div className="mt-3 flex items-start justify-around gap-2">
                      {shareDirectors.map((director) => (
                        <div
                          key={director.name}
                          className="flex min-w-0 flex-1 flex-col items-center text-center"
                        >
                          <div className="size-12 overflow-hidden rounded-full bg-surface-2 ring-2 ring-amber-300/40">
                            <Portrait src={director.portrait} name={director.name} />
                          </div>
                          <div className="mt-2 w-full truncate font-display text-[0.68rem] font-semibold text-white/85">
                            {director.name}
                          </div>
                          <div className="font-mono text-[0.5rem] uppercase tracking-wider text-white/35">
                            {director.count} {director.count === 1 ? "film" : "films"}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
                    <div className="font-mono text-[0.55rem] uppercase tracking-[0.26em] text-amber-200/60">
                      Your top-rated films
                    </div>
                    <div className="mt-3 grid grid-cols-4 gap-2">
                      {topRatedFilms.slice(0, 4).map(({ film }, index) => (
                        <div
                          key={film.id}
                          className="relative aspect-[2/3] overflow-hidden rounded-lg bg-surface-2 ring-1 ring-white/10"
                        >
                          {film.poster ? (
                            <img
                              src={film.poster}
                              alt={film.title}
                              loading="lazy"
                              className="size-full object-cover"
                            />
                          ) : (
                            <PosterPlaceholder title={film.title} year={film.year} />
                          )}
                          <span className="absolute left-1 top-1 rounded bg-black/75 px-1 font-mono text-[0.5rem] font-bold text-amber-300">
                            #{index + 1}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </>
            ) : null}

            <div className="mt-9 flex flex-col items-center gap-3">
              <button
                type="button"
                onClick={downloadWrapped}
                disabled={!personalityReady || !hasLibrary || isSharing}
                title={hasLibrary ? undefined : "Log a film to unlock your Wrapped card"}
                className={`group inline-flex items-center gap-2.5 rounded-full bg-gradient-to-r from-amber-200 via-amber-400 to-amber-300 px-7 py-3 font-sans text-sm font-semibold text-black shadow-[0_0_35px_-5px_rgba(246,196,83,0.65)] transition-all duration-300 ${
                  personalityReady && hasLibrary && !isSharing
                    ? "hover:scale-[1.035] hover:shadow-[0_0_55px_-4px_rgba(246,196,83,0.85)]"
                    : "cursor-not-allowed opacity-40"
                }`}
              >
                <Download className="size-4 transition-transform group-hover:translate-y-0.5" />
                <span>{isSharing ? "Rendering…" : "Share Wrapped"}</span>
              </button>
              {shareStatus ? (
                <span className="animate-in fade-in font-mono text-[0.6rem] uppercase tracking-[0.2em] text-amber-200/80">
                  {shareStatus}
                </span>
              ) : null}
            </div>
          </div>
        </section>

        {/* ─────────────────────────────────────────────
            HUD: TOP STATS
           ───────────────────────────────────────────── */}
        <section className="mt-14">
          <WrappedHeader
            eyebrow="The Vital Signs"
            title="Your Year In Numbers"
            subtitle="Every logged film, every late-night screening, distilled into a single readout."
          />

          <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            <HudMetric
              icon={<Film className="size-3" />}
              label="Films Logged"
              value={statsEntries.length}
              hint={`${diary.length} diary entries`}
            />
            <HudMetric
              icon={<Clock className="size-3" />}
              label="Screen Time"
              value={analyzing ? "—" : runtimeDisplay.hours}
              suffix={analyzing ? undefined : "h"}
              hint={analyzing ? "scanning runtimes…" : `≈ ${runtimeDisplay.days} days of cinema`}
            />
            <HudMetric
              icon={<Star className="size-3" />}
              label="Average Rating"
              value={`★ ${avgRating}`}
              hint={`${ratingValues.length} rated titles`}
            />
            <HudMetric
              icon={<Heart className="size-3" />}
              label="Favourites"
              value={favorites.length}
              hint="hall of fame"
            />
            <HudMetric
              icon={<Calendar className="size-3" />}
              label="Watchlist"
              value={watchlist.length}
              hint="queued up next"
              className="col-span-2 sm:col-span-1"
            />
          </div>
        </section>

        {/* ─────────────────────────────────────────────
            CHARTS: RATINGS + ERAS
           ───────────────────────────────────────────── */}
        <section className="mt-14 space-y-6">
          <WrappedHeader
            eyebrow="The Shape Of Your Taste"
            title="Ratings & Eras"
            subtitle="How generously you score, and which decades keep pulling you back."
          />

          <div className="grid gap-5 lg:grid-cols-2">
            <Panel>
              <WrappedHeader
                eyebrow="The Verdict"
                title="Rating Distribution"
                subtitle="Frequency of your personal star ratings."
              />
              {ratingValues.length ? (
                <div className="mt-4 h-72 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={ratingData} margin={{ top: 10, right: 8, bottom: 0, left: -18 }}>
                      <defs>
                        <linearGradient id="cvRatingBar" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#f6c453" />
                          <stop offset="100%" stopColor="#e0435b" />
                        </linearGradient>
                      </defs>
                      <XAxis
                        dataKey="score"
                        axisLine={false}
                        tickLine={false}
                        tick={chartTick}
                        dy={6}
                      />
                      <YAxis
                        allowDecimals={false}
                        axisLine={false}
                        tickLine={false}
                        tick={axisTick}
                      />
                      <Tooltip
                        cursor={{ fill: "rgba(246, 196, 83, 0.07)" }}
                        contentStyle={TOOLTIP_STYLE}
                        labelStyle={TOOLTIP_LABEL_STYLE}
                        itemStyle={TOOLTIP_ITEM_STYLE}
                        formatter={(value: number) => [filmCountLabel(value), "Logged"]}
                      />
                      <Bar dataKey="count" fill="url(#cvRatingBar)" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <p className="py-16 text-center font-sans text-xs text-white/40">
                  Rate a few films to reveal your rating curve.
                </p>
              )}
            </Panel>

            <Panel>
              <WrappedHeader
                eyebrow="Time Travel"
                title="Eras Explored"
                subtitle="Distribution of logged films across the decades."
              />
              {decadeData.length ? (
                <div className="mt-4 h-72 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={decadeData} margin={{ top: 10, right: 8, bottom: 0, left: -18 }}>
                      <XAxis
                        dataKey="decade"
                        axisLine={false}
                        tickLine={false}
                        tick={chartTick}
                        dy={6}
                      />
                      <YAxis
                        allowDecimals={false}
                        axisLine={false}
                        tickLine={false}
                        tick={axisTick}
                      />
                      <Tooltip
                        cursor={{ fill: "rgba(46, 196, 182, 0.07)" }}
                        contentStyle={TOOLTIP_STYLE}
                        labelStyle={TOOLTIP_LABEL_STYLE}
                        itemStyle={TOOLTIP_ITEM_STYLE}
                        formatter={(value: number) => [filmCountLabel(value), "Logged"]}
                      />
                      <Bar dataKey="count" radius={[6, 6, 0, 0]}>
                        {decadeData.map((entry, index) => (
                          <Cell
                            key={`${entry.decade}-${index}`}
                            fill={CINEMA_COLORS[index % CINEMA_COLORS.length]}
                          />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <p className="py-16 text-center font-sans text-xs text-white/40">
                  Log films to map your chronological journey.
                </p>
              )}
            </Panel>
          </div>
        </section>

        {/* ─────────────────────────────────────────────
            CHARTS: GENRES + AUTEURS
           ───────────────────────────────────────────── */}
        <section className="mt-14 space-y-6">
          <WrappedHeader
            eyebrow="The Obsessions"
            title="Genres & Auteurs"
            subtitle="The storytelling wavelengths and filmmakers that define your library."
          />

          <div className="grid gap-5 lg:grid-cols-2">
            <Panel>
              <WrappedHeader
                eyebrow="The Palette"
                title="Preferred Genres"
                subtitle="Your top six genres, across every logged film."
              />

              {analyzing ? (
                <div className="mt-4">
                  <ChartSkeleton label={`Scanning ${statsEntries.length} films…`} />
                </div>
              ) : genrePieData.length ? (
                <div className="relative mt-3 h-80 w-full">
                  <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center pb-10">
                    <span className="font-display text-4xl font-bold text-white drop-shadow-[0_0_18px_rgba(246,196,83,0.35)]">
                      {statsEntries.length}
                    </span>
                    <span className="font-mono text-[0.52rem] uppercase tracking-[0.3em] text-white/35">
                      films
                    </span>
                  </div>
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={genrePieData}
                        dataKey="value"
                        nameKey="name"
                        cx="50%"
                        cy="50%"
                        innerRadius={58}
                        outerRadius={98}
                        paddingAngle={3}
                        stroke="#0b0908"
                        strokeWidth={3}
                      >
                        {genrePieData.map((entry, index) => (
                          <Cell
                            key={entry.name}
                            fill={CINEMA_COLORS[index % CINEMA_COLORS.length]}
                          />
                        ))}
                      </Pie>
                      <Tooltip
                        contentStyle={TOOLTIP_STYLE}
                        labelStyle={TOOLTIP_LABEL_STYLE}
                        itemStyle={TOOLTIP_ITEM_STYLE}
                        formatter={(value: number, name: string) => [filmCountLabel(value), name]}
                      />
                      <Legend
                        verticalAlign="bottom"
                        height={38}
                        iconType="circle"
                        formatter={(value) => (
                          <span className="font-mono text-[0.56rem] uppercase tracking-[0.12em] text-white/50">
                            {value}
                          </span>
                        )}
                      />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <p className="py-16 text-center font-sans text-xs text-white/40">
                  Genre patterns will emerge once TMDB metadata loads.
                </p>
              )}
            </Panel>

            <Panel>
              <WrappedHeader
                eyebrow="The Authors"
                title="Most-Watched Auteurs"
                subtitle="The filmmakers whose work anchors your library."
              />

              {analyzing ? (
                <div className="mt-4">
                  <ChartSkeleton label={`Reading ${statsEntries.length} director credits…`} />
                </div>
              ) : topDirectorsData.length ? (
                <div className="mt-4 h-80 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={topDirectorsData}
                      layout="vertical"
                      margin={{ top: 4, right: 34, bottom: 4, left: 8 }}
                    >
                      <XAxis type="number" hide axisLine={false} tickLine={false} />
                      <YAxis
                        type="category"
                        dataKey="name"
                        width={132}
                        axisLine={false}
                        tickLine={false}
                        tick={{ fill: "rgba(255,255,255,0.62)", fontSize: 11 }}
                        tickFormatter={(value: string) =>
                          value.length > 19 ? `${value.slice(0, 18)}…` : value
                        }
                      />
                      <Tooltip
                        cursor={{ fill: "rgba(246, 196, 83, 0.06)" }}
                        contentStyle={TOOLTIP_STYLE}
                        labelStyle={TOOLTIP_LABEL_STYLE}
                        itemStyle={TOOLTIP_ITEM_STYLE}
                        formatter={(value: number) => [filmCountLabel(value), "Directed"]}
                      />
                      <Bar dataKey="count" barSize={17} radius={[0, 8, 8, 0]}>
                        {topDirectorsData.map((entry, index) => (
                          <Cell
                            key={entry.name}
                            fill={CINEMA_COLORS[index % CINEMA_COLORS.length]}
                          />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <p className="py-16 text-center font-sans text-xs text-white/40">
                  Auteur affinities will appear once multiple films are logged.
                </p>
              )}
            </Panel>
          </div>
        </section>

        {/* ─────────────────────────────────────────────
            POSTER WALL
           ───────────────────────────────────────────── */}
        <section className="mt-14">
          <WrappedHeader
            eyebrow="The Shrine"
            title="The Poster Wall"
            subtitle="Your highest-rated logged films, ranked. Hover a poster to reveal its rating and year."
          />

          {topRatedFilms.length ? (
            <div className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
              {topRatedFilms.map(({ film, score }, index) => (
                <WallPoster key={film.id} movie={film} score={score} rank={index + 1} />
              ))}
            </div>
          ) : (
            <p className="mt-6 rounded-2xl border border-dashed border-white/10 bg-white/[0.02] p-10 text-center font-sans text-xs text-white/40">
              Log and rate a few films to build your poster wall.
            </p>
          )}
        </section>

        <div className="mt-14 flex items-center justify-center gap-3 font-mono text-[0.55rem] uppercase tracking-[0.3em] text-white/20">
          <span className="h-px w-10 bg-white/10" />
          <span>Cinema is an atlas of the human soul</span>
          <span className="h-px w-10 bg-white/10" />
        </div>

        {/* Stats & Wrapped FAQs */}
        <FaqSection
          title="Wrapped & CineStats FAQ"
          subtitle="Answers about personality algorithms, Wrapped cards, and Letterboxd imports."
          className="px-0 pt-10 pb-0"
          items={[
            {
              question: "How is my 'Film Personality' calculated?",
              answer:
                "Your Film Personality is computed from your complete logged watch history. It evaluates your balance between classic eras (pre-1980s) and modern works, your highest-frequency genres, directorial loyalty, average ratings, and total runtime hours to synthesize your distinct cinephile archetype (e.g., The Golden Age Purist, The Arthouse Devotee, or The Midnight Genre Fiend).",
            },
            {
              question: "Can I share my Wrapped card?",
              answer:
                "Yes! Clicking 'Download Wrapped' or 'Share Card' instantly renders and downloads a 1080×1350 high-resolution poster card complete with your personality archetype, top directors, hours logged, and favorite poster grid, tailored for Instagram stories, Twitter/X, and group chats.",
            },
            {
              question: "How do I import my Letterboxd diary?",
              answer:
                "In Letterboxd, go to Settings → Import & Export → Export Your Data and download your export zip. Head over to Library → Diary & Journal, click 'Import Letterboxd CSV', and drop or paste your diary.csv or watched.csv.",
            },
            {
              question: "What format does the Letterboxd CSV need to be in?",
              answer:
                "CineVerse natively supports official Letterboxd diary.csv and watched.csv files containing Name, Year, Rating, Watched Date, and Rewatch columns. It also handles custom comma, tab, or semicolon-delimited text, automatically stripping UTF-8 BOM characters.",
            },
            {
              question: "Will my Letterboxd ratings and watch dates be preserved?",
              answer:
                "Yes, 100%. Your original watch dates, rewatch tags, and ratings (converted accurately to our 10-point scale) are preserved intact and paired with authentic TMDB artwork and identifiers.",
            },
          ]}
        />
      </div>

      {/* Off-screen capture target for the 1080×1350 share image */}
      <div
        aria-hidden="true"
        style={{
          position: "fixed",
          top: 0,
          left: "-10000px",
          width: 1080,
          height: 1350,
          pointerEvents: "none",
          zIndex: -1,
        }}
      >
        <WrappedShareCard
          cardRef={shareCardRef}
          year={wrappedYear}
          personality={personality}
          quote={cinematicQuote}
          backdrop={wrappedBackdrop}
          filmsLogged={statsEntries.length}
          screenTimeHours={runtimeDisplay.hours}
          avgRating={avgRating}
          topGenre={topGenre}
          directors={shareDirectors}
          posters={sharePosters}
        />
      </div>
    </div>
  );
}
