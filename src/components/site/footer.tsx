import { Link } from "../../lib/router";

const FOOTER_GROUPS = [
  {
    title: "Explore",
    links: [
      { label: "Discover", to: "/discover" },
      { label: "Collections", to: "/collections" },
      { label: "Filmmakers", to: "/filmmakers" },
    ],
  },
  {
    title: "Library",
    links: [
      { label: "Diary", to: "/library/watched" },
      { label: "Watchlist", to: "/library/watchlist" },
      { label: "CineStats", to: "/library/stats" },
    ],
  },
  {
    title: "Connect",
    links: [
      {
        label: "GitHub",
        href: "https://github.com/Loknath998/cineverse-react",
        external: true,
      },
      { label: "About CineVerse", to: "/about" },
    ],
  },
] as const;

const linkClass =
  "font-sans text-xs text-muted-foreground transition-colors duration-200 hover:text-gold";

export function Footer() {
  return (
    <footer className="mt-20 border-t border-border/60 bg-background">
      <div className="mx-auto max-w-[1400px] px-4 py-12 sm:px-8 sm:py-14">
        <div className="grid gap-10 sm:grid-cols-2 lg:grid-cols-4">
          {/* Brand */}
          <div>
            <Link
              to="/"
              className="inline-block font-display text-base tracking-[0.22em] transition-colors hover:text-gold"
            >
              CINE<span className="text-gold">VERSE</span>
            </Link>
            <p className="mt-4 max-w-[24ch] font-sans text-xs leading-relaxed text-muted-foreground">
              Your personal cinematic sanctuary.
            </p>
          </div>

          {/* Link columns */}
          {FOOTER_GROUPS.map((group) => (
            <div key={group.title}>
              <h3 className="label-mono mb-4">{group.title}</h3>
              <ul className="space-y-3">
                {group.links.map((link) =>
                  "external" in link ? (
                    <li key={link.label}>
                      <a
                        href={link.href}
                        target="_blank"
                        rel="noreferrer noopener"
                        className={`${linkClass} inline-flex items-center gap-1.5`}
                      >
                        {link.label}
                        <span aria-hidden="true" className="text-[0.7em] opacity-60">
                          ↗
                        </span>
                      </a>
                    </li>
                  ) : (
                    <li key={link.label}>
                      <Link to={link.to} className={linkClass}>
                        {link.label}
                      </Link>
                    </li>
                  ),
                )}
              </ul>
            </div>
          ))}
        </div>

        {/* Bottom bar */}
        <div className="mt-12 flex flex-col gap-3 border-t border-border/60 pt-6 font-mono text-[0.58rem] uppercase tracking-[0.18em] text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
          <p className="leading-relaxed">
            © 2026 CineVerse. Vibe coded by{" "}
            <a
              href="https://github.com/Loknath998"
              target="_blank"
              rel="noreferrer noopener"
              className="text-gold/90 transition-colors duration-200 hover:text-gold hover:underline hover:underline-offset-4"
            >
              Loknath
            </a>
            . Data by{" "}
            <a
              href="https://www.themoviedb.org"
              target="_blank"
              rel="noreferrer noopener"
              className="transition-colors duration-200 hover:text-gold hover:underline hover:underline-offset-4"
            >
              TMDB
            </a>
            .
          </p>
          <p className="text-muted-foreground/70">Made for the love of cinema.</p>
        </div>
      </div>
    </footer>
  );
}
