/**
 * Shared UI components, XSS-safe DOM builders, carousels, dialogs, and subtitle utilities.
 */

import { posterUrl } from "./api.js";

const SVG_NS = "http://www.w3.org/2000/svg";

const ICON_PATHS = {
  play: [{ tag: "polygon", attrs: { points: "6,4 20,12 6,20", fill: "currentColor" } }],
  pause: [
    { tag: "rect", attrs: { x: "6", y: "4", width: "4", height: "16", fill: "currentColor" } },
    { tag: "rect", attrs: { x: "14", y: "4", width: "4", height: "16", fill: "currentColor" } },
  ],
  "chevron-left": [
    { tag: "polyline", attrs: { points: "15 18 9 12 15 6", fill: "none", stroke: "currentColor", "stroke-width": "2.2", "stroke-linecap": "round", "stroke-linejoin": "round" } },
  ],
  "chevron-right": [
    { tag: "polyline", attrs: { points: "9 18 15 12 9 6", fill: "none", stroke: "currentColor", "stroke-width": "2.2", "stroke-linecap": "round", "stroke-linejoin": "round" } },
  ],
  star: [
    { tag: "polygon", attrs: { points: "12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2", fill: "currentColor" } },
  ],
  clock: [
    { tag: "circle", attrs: { cx: "12", cy: "12", r: "9", fill: "none", stroke: "currentColor", "stroke-width": "2" } },
    { tag: "polyline", attrs: { points: "12 7 12 12 15 14", fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round" } },
  ],
  captions: [
    { tag: "rect", attrs: { x: "2", y: "5", width: "20", height: "14", rx: "2", fill: "none", stroke: "currentColor", "stroke-width": "2" } },
    { tag: "path", attrs: { d: "M10 10.5a2 2 0 1 0 0 3M16.5 10.5a2 2 0 1 0 0 3", fill: "none", stroke: "currentColor", "stroke-width": "1.9", "stroke-linecap": "round" } },
  ],
  volume: [
    { tag: "polygon", attrs: { points: "11 5 6 9 2 9 2 15 6 15 11 19 11 5", fill: "currentColor" } },
    { tag: "path", attrs: { d: "M15.54 8.46a5 5 0 0 1 0 7.07M19.07 4.93a10 10 0 0 1 0 14.14", fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round" } },
  ],
  mute: [
    { tag: "polygon", attrs: { points: "11 5 6 9 2 9 2 15 6 15 11 19 11 5", fill: "currentColor" } },
    { tag: "line", attrs: { x1: "23", y1: "9", x2: "17", y2: "15", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round" } },
    { tag: "line", attrs: { x1: "17", y1: "9", x2: "23", y2: "15", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round" } },
  ],
  fullscreen: [
    { tag: "polyline", attrs: { points: "15 3 21 3 21 9", fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round", "stroke-linejoin": "round" } },
    { tag: "polyline", attrs: { points: "9 21 3 21 3 15", fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round", "stroke-linejoin": "round" } },
    { tag: "line", attrs: { x1: "21", y1: "3", x2: "14", y2: "10", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round" } },
    { tag: "line", attrs: { x1: "3", y1: "21", x2: "10", y2: "14", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round" } },
  ],
  "exit-fullscreen": [
    { tag: "polyline", attrs: { points: "4 14 10 14 10 20", fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round", "stroke-linejoin": "round" } },
    { tag: "polyline", attrs: { points: "20 10 14 10 14 4", fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round", "stroke-linejoin": "round" } },
    { tag: "line", attrs: { x1: "14", y1: "10", x2: "21", y2: "3", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round" } },
    { tag: "line", attrs: { x1: "3", y1: "21", x2: "10", y2: "14", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round" } },
  ],
  close: [
    { tag: "line", attrs: { x1: "18", y1: "6", x2: "6", y2: "18", stroke: "currentColor", "stroke-width": "2.2", "stroke-linecap": "round" } },
    { tag: "line", attrs: { x1: "6", y1: "6", x2: "18", y2: "18", stroke: "currentColor", "stroke-width": "2.2", "stroke-linecap": "round" } },
  ],
  info: [
    { tag: "circle", attrs: { cx: "12", cy: "12", r: "10", fill: "none", stroke: "currentColor", "stroke-width": "2" } },
    { tag: "line", attrs: { x1: "12", y1: "16", x2: "12", y2: "12", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round" } },
    { tag: "circle", attrs: { cx: "12", cy: "8", r: "1", fill: "currentColor" } },
  ],
  "skip-back": [
    { tag: "path", attrs: { d: "M3 12a9 9 0 1 0 3-6.7L3 8", fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round", "stroke-linejoin": "round" } },
    { tag: "polyline", attrs: { points: "3 3 3 8 8 8", fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round", "stroke-linejoin": "round" } },
  ],
  "skip-forward": [
    { tag: "path", attrs: { d: "M21 12a9 9 0 1 1-3-6.7L21 8", fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round", "stroke-linejoin": "round" } },
    { tag: "polyline", attrs: { points: "21 3 21 8 16 8", fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round", "stroke-linejoin": "round" } },
  ],
  "next-step": [
    { tag: "polygon", attrs: { points: "5 4 15 12 5 20 5 4", fill: "currentColor" } },
    { tag: "line", attrs: { x1: "19", y1: "5", x2: "19", y2: "19", stroke: "currentColor", "stroke-width": "2.4", "stroke-linecap": "round" } },
  ],
  refresh: [
    { tag: "polyline", attrs: { points: "23 4 23 10 17 10", fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round", "stroke-linejoin": "round" } },
    { tag: "path", attrs: { d: "M20.49 15a9 9 0 1 1-2.12-9.36L23 10", fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round", "stroke-linejoin": "round" } },
  ],
  upload: [
    { tag: "path", attrs: { d: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4", fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round" } },
    { tag: "polyline", attrs: { points: "17 8 12 3 7 8", fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round", "stroke-linejoin": "round" } },
    { tag: "line", attrs: { x1: "12", y1: "3", x2: "12", y2: "15", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round" } },
  ],
  film: [
    { tag: "rect", attrs: { x: "2", y: "4", width: "20", height: "16", rx: "2", fill: "none", stroke: "currentColor", "stroke-width": "2" } },
    { tag: "line", attrs: { x1: "7", y1: "4", x2: "7", y2: "20", stroke: "currentColor", "stroke-width": "2" } },
    { tag: "line", attrs: { x1: "17", y1: "4", x2: "17", y2: "20", stroke: "currentColor", "stroke-width": "2" } },
  ],
};

/**
 * Safely creates an HTML element with attributes, listeners, and children (no innerHTML).
 */
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  if (props) {
    for (const [key, val] of Object.entries(props)) {
      if (val === undefined || val === null || val === false) continue;
      if (key === "className") {
        node.className = val;
      } else if (key === "dataset" && typeof val === "object") {
        for (const [dKey, dVal] of Object.entries(val)) {
          if (dVal !== undefined && dVal !== null) node.dataset[dKey] = String(dVal);
        }
      } else if (key === "style" && typeof val === "object") {
        for (const [sKey, sVal] of Object.entries(val)) {
          node.style.setProperty(sKey, String(sVal));
        }
      } else if (key.startsWith("on") && typeof val === "function") {
        node.addEventListener(key.slice(2).toLowerCase(), val);
      } else if (val === true) {
        node.setAttribute(key, "");
      } else {
        node.setAttribute(key, String(val));
      }
    }
  }
  for (const child of children.flat()) {
    if (child === undefined || child === null || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

/**
 * Creates a crisp inline SVG icon via DOM APIs.
 */
export function svgIcon(name, { size = 16, label = "", className = "" } = {}) {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  if (className) svg.setAttribute("class", className);

  if (label) {
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", label);
  } else {
    svg.setAttribute("aria-hidden", "true");
  }

  for (const shape of ICON_PATHS[name] || []) {
    const child = document.createElementNS(SVG_NS, shape.tag);
    for (const [attr, val] of Object.entries(shape.attrs)) {
      child.setAttribute(attr, val);
    }
    svg.appendChild(child);
  }
  return svg;
}

/* ---------- Formatting & URL Helpers ---------- */

export function formatRating(voteAverage) {
  const n = Number(voteAverage);
  return Number.isFinite(n) && n > 0 ? n.toFixed(1) : "NR";
}

export function formatRuntime(minutes) {
  const m = Number(minutes);
  if (!Number.isFinite(m) || m <= 0) return "";
  return `${Math.round(m)} min`;
}

export function formatDurationClock(totalSeconds) {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) return "0:00";
  const sec = Math.floor(totalSeconds);
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const pad = (v) => String(v).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

export function buildWatchUrl(item) {
  const params = new URLSearchParams({
    type: item.type === "tv" ? "tv" : "movie",
    id: String(item.id),
  });
  if (item.type === "tv") {
    params.set("season", String(item.season || 1));
    params.set("episode", String(item.episode || 1));
  }
  return `/watch.html?${params.toString()}`;
}

export function pickBestTrailer(videosResponse) {
  const results = Array.isArray(videosResponse?.results) ? videosResponse.results : [];
  const yt = results.filter((v) => v && v.site === "YouTube" && v.key);
  return (
    yt.find((v) => v.type === "Trailer" && v.official) ||
    yt.find((v) => v.type === "Trailer") ||
    yt.find((v) => v.type === "Teaser") ||
    yt[0] ||
    null
  );
}

/* ---------- Media Cards, Skeletons & Empty States ---------- */

export function createPosterFallback(title) {
  return el(
    "div",
    { className: "poster-fallback" },
    svgIcon("film", { size: 30 }),
    el("span", {}, title || "Untitled")
  );
}

/**
 * Builds an accessible poster card with hover preview, rating badge, year tag,
 * stretched link to watch.html, and optional Continue Watching controls.
 */
export function createMediaCard(
  item,
  {
    isContinueWatching = false,
    onRemoveContinue = null,
    onQuickInfo = null,
    priority = "normal",
    role = null,
  } = {}
) {
  const watchHref = buildWatchUrl(item);
  const imgSrc = posterUrl(item.poster_path);
  const ratingText = formatRating(item.vote_average);
  const typeLabel = item.type === "tv" ? "TV" : "Movie";

  const posterBoxChildren = [];

  if (imgSrc) {
    const imgProps = {
      className: "card-poster-img",
      src: imgSrc,
      alt: `${item.title} poster`,
      width: "300",
      height: "450",
      loading: priority === "low" ? "lazy" : "lazy",
    };
    if (priority === "low") {
      imgProps.fetchpriority = "low";
    }
    posterBoxChildren.push(el("img", imgProps));
  } else {
    posterBoxChildren.push(createPosterFallback(item.title));
  }

  posterBoxChildren.push(
    el(
      "div",
      { className: "card-badges" },
      el(
        "span",
        { className: "card-rating-pill" },
        el("span", { className: "card-rating-star", "aria-hidden": "true" }, "★"),
        ratingText
      ),
      el("span", { className: "card-type-pill" }, isContinueWatching && item.type === "tv" ? `S${item.season || 1} E${item.episode || 1}` : typeLabel)
    )
  );

  // Hover preview overlay
  const hoverActions = [];
  if (typeof onQuickInfo === "function") {
    hoverActions.push(
      el(
        "button",
        {
          type: "button",
          className: "card-mini-btn media-card-action",
          "aria-label": `More details about ${item.title}`,
          onClick: (e) => {
            e.preventDefault();
            e.stopPropagation();
            onQuickInfo(item);
          },
        },
        svgIcon("info", { size: 12 }),
        "Details"
      )
    );
  }

  posterBoxChildren.push(
    el(
      "div",
      { className: "card-hover-overlay", "aria-hidden": "true" },
      el("div", { className: "card-hover-play" }, svgIcon("play", { size: 20 })),
      item.overview ? el("p", { className: "card-hover-snippet" }, item.overview) : null,
      hoverActions.length > 0 ? el("div", { className: "card-hover-actions" }, hoverActions) : null
    )
  );

  if (isContinueWatching && item.duration > 0) {
    const pct = Math.min(100, Math.max(3, Math.round((item.currentTime / item.duration) * 100)));
    posterBoxChildren.push(
      el(
        "div",
        { className: "card-progress-track" },
        el("div", { className: "card-progress-fill", style: { width: `${pct}%` } })
      )
    );
  }

  if (isContinueWatching && typeof onRemoveContinue === "function") {
    posterBoxChildren.push(
      el(
        "button",
        {
          type: "button",
          className: "card-remove-btn media-card-remove",
          "aria-label": `Remove ${item.title} from Continue Watching`,
          onClick: (e) => {
            e.preventDefault();
            e.stopPropagation();
            onRemoveContinue(item);
          },
        },
        svgIcon("close", { size: 13 })
      )
    );
  }

  const metaParts = [];
  if (isContinueWatching && item.duration > 0) {
    const remainingMin = Math.max(1, Math.ceil((item.duration - item.currentTime) / 60));
    metaParts.push(el("span", {}, `${remainingMin}m left`));
  } else if (item.year) {
    metaParts.push(el("span", {}, item.year));
  }
  metaParts.push(el("span", { className: "card-meta-dot", "aria-hidden": "true" }));
  metaParts.push(el("span", {}, typeLabel));
  if (ratingText !== "NR") {
    metaParts.push(el("span", { className: "card-meta-dot", "aria-hidden": "true" }));
    metaParts.push(el("span", {}, `★ ${ratingText}`));
  }

  const articleProps = { className: "media-card" };
  if (role === "listitem") articleProps.role = "listitem";

  return el(
    "article",
    articleProps,
    el("div", { className: "card-poster-box" }, posterBoxChildren),
    el(
      "div",
      { className: "card-body" },
      el(
        "h3",
        { className: "card-title" },
        el(
          "a",
          {
            className: "card-link",
            href: watchHref,
            "aria-label": `${item.title}${item.year ? ` (${item.year})` : ""} — Watch now`,
          },
          item.title
        )
      ),
      el("div", { className: "card-meta-row" }, metaParts)
    )
  );
}

export function createSkeletonCards(count = 6) {
  return Array.from({ length: count }, () =>
    el(
      "div",
      { className: "skeleton-card", "aria-hidden": "true" },
      el("div", { className: "skeleton-box skeleton-poster" }),
      el("div", { className: "skeleton-box skeleton-line" }),
      el("div", { className: "skeleton-box skeleton-line skeleton-line--short" })
    )
  );
}

export function createStatePanel({ title, description, actionLabel = "", onAction = null }) {
  return el(
    "div",
    { className: "state-panel", role: "status" },
    el("h3", { className: "state-panel-title" }, title),
    description ? el("p", { className: "state-panel-desc" }, description) : null,
    actionLabel && typeof onAction === "function"
      ? el(
          "button",
          { type: "button", className: "btn-primary-pill", onClick: onAction },
          svgIcon("refresh", { size: 15 }),
          actionLabel
        )
      : null
  );
}

/* ---------- Carousel Controls Wiring ---------- */

export function wireCarouselControls(trackEl, prevBtn, nextBtn) {
  if (!trackEl || !prevBtn || !nextBtn) return () => {};

  const updateButtons = () => {
    const maxScroll = Math.max(0, trackEl.scrollWidth - trackEl.clientWidth);
    const atStart = trackEl.scrollLeft <= 4;
    const atEnd = trackEl.scrollLeft >= maxScroll - 4;

    const prevWasFocused = document.activeElement === prevBtn;
    const nextWasFocused = document.activeElement === nextBtn;

    prevBtn.disabled = atStart;
    nextBtn.disabled = atEnd;

    if (atStart && prevWasFocused && !nextBtn.disabled) {
      nextBtn.focus({ preventScroll: true });
    } else if (atEnd && nextWasFocused && !prevBtn.disabled) {
      prevBtn.focus({ preventScroll: true });
    }
  };

  const scrollByStep = (direction) => {
    const step = Math.max(240, Math.floor(trackEl.clientWidth * 0.8));
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    trackEl.scrollBy({
      left: direction * step,
      behavior: reducedMotion ? "auto" : "smooth",
    });
  };

  prevBtn.addEventListener("click", () => scrollByStep(-1));
  nextBtn.addEventListener("click", () => scrollByStep(1));

  let settleTimer = 0;
  if ("onscrollend" in window) {
    trackEl.addEventListener("scrollend", updateButtons, { passive: true });
  }
  trackEl.addEventListener(
    "scroll",
    () => {
      window.clearTimeout(settleTimer);
      settleTimer = window.setTimeout(updateButtons, 90);
    },
    { passive: true }
  );

  const ro = new ResizeObserver(updateButtons);
  ro.observe(trackEl);

  updateButtons();
  return updateButtons;
}

/* ---------- Native <dialog> Modals & Light-Dismiss Fallback ---------- */

export function setupDialogLightDismiss(dialog) {
  if (!dialog) return;
  if (!("closedBy" in HTMLDialogElement.prototype)) {
    const outside = (e) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    let pressedOutside = false;
    dialog.addEventListener("pointerdown", (e) => {
      pressedOutside = outside(e);
    });
    dialog.addEventListener("pointerup", (e) => {
      if (pressedOutside && outside(e)) dialog.close();
    });
  }
}

export function setupMobileDrawer(menuBtn, drawerDialog) {
  if (!menuBtn || !drawerDialog) return;
  setupDialogLightDismiss(drawerDialog);
  menuBtn.addEventListener("click", () => drawerDialog.showModal());
  drawerDialog.querySelectorAll("a, button[data-close-drawer]").forEach((node) => {
    node.addEventListener("click", () => drawerDialog.close());
  });
}

/**
 * Opens the Trailer modal dialog and cleans up the iframe src upon close.
 */
export function showTrailerDialog(dialog, { title, youtubeKey }) {
  if (!dialog || !youtubeKey) return;
  const heading = dialog.querySelector("[data-trailer-title]");
  const frameWrap = dialog.querySelector("[data-trailer-frame-wrap]");
  if (heading) heading.textContent = `${title} — Official Trailer`;

  const iframe = el("iframe", {
    className: "trailer-iframe",
    src: `https://www.youtube-nocookie.com/embed/${encodeURIComponent(youtubeKey)}?autoplay=1&rel=0`,
    title: `${title} trailer video`,
    allow: "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen",
    allowfullscreen: true,
  });

  if (frameWrap) frameWrap.replaceChildren(iframe);

  const onClose = () => {
    if (frameWrap) frameWrap.replaceChildren();
    dialog.returnValue = "";
  };
  dialog.addEventListener("close", onClose, { once: true });
  dialog.showModal();
}

/**
 * Opens a rich title details dialog with poster, genres, cast, and action buttons.
 */
export function showDetailsDialog(dialog, details, { onWatchTrailer = null } = {}) {
  if (!dialog || !details) return;
  const mediaType = details.type || (details.first_air_date ? "tv" : "movie");
  const title = details.title || details.name || "Details";
  const date = details.release_date || details.first_air_date || "";
  const year = date ? date.slice(0, 4) : "";
  const runtime = details.runtime || (Array.isArray(details.episode_run_time) ? details.episode_run_time[0] : null);
  const trailer = pickBestTrailer(details.videos);
  const cast = (details.credits?.cast || []).slice(0, 6);
  const genres = Array.isArray(details.genres) ? details.genres : [];

  const titleEl = dialog.querySelector("[data-details-title]");
  const bodyEl = dialog.querySelector("[data-details-body]");
  if (titleEl) titleEl.textContent = title;

  const poster = posterUrl(details.poster_path);
  const watchUrl = buildWatchUrl({ id: details.id, type: mediaType, season: 1, episode: 1 });

  const actionNodes = [
    el(
      "a",
      { href: watchUrl, className: "btn-primary-pill" },
      svgIcon("play", { size: 15 }),
      "Watch Now"
    ),
  ];
  if (trailer && typeof onWatchTrailer === "function") {
    actionNodes.push(
      el(
        "button",
        {
          type: "button",
          className: "btn-secondary-pill",
          onClick: () => {
            dialog.close();
            onWatchTrailer(title, trailer.key);
          },
        },
        svgIcon("play", { size: 14 }),
        "Watch Trailer"
      )
    );
  }

  const metaItems = [
    year ? el("span", {}, year) : null,
    runtime ? el("span", {}, formatRuntime(runtime)) : null,
    details.number_of_seasons ? el("span", {}, `${details.number_of_seasons} Season${details.number_of_seasons > 1 ? "s" : ""}`) : null,
    details.vote_average ? el("span", {}, `TMDB ${formatRating(details.vote_average)}/10`) : null,
  ].filter(Boolean);

  const infoCol = el(
    "div",
    { className: "watch-info" },
    details.tagline ? el("p", { className: "watch-tagline" }, details.tagline) : null,
    metaItems.length
      ? el(
          "div",
          { className: "hero-genres-row" },
          metaItems.flatMap((node, idx) =>
            idx === 0 ? [node] : [el("span", { className: "hero-dot", "aria-hidden": "true" }), node]
          )
        )
      : null,
    genres.length
      ? el(
          "div",
          { className: "watch-genres" },
          genres.map((g) =>
            el(
              "a",
              { className: "watch-genre-link", href: `/index.html?type=${mediaType}&genre=${g.id}` },
              g.name
            )
          )
        )
      : null,
    el("p", { className: "watch-synopsis" }, details.overview || "No synopsis available."),
    cast.length
      ? el(
          "p",
          { className: "episode-meta" },
          `Starring: ${cast.map((c) => c.name).join(", ")}`
        )
      : null,
    el("div", { className: "hero-actions" }, actionNodes)
  );

  const grid = el(
    "div",
    { className: "details-modal-grid" },
    el(
      "div",
      { className: "watch-poster-box" },
      poster
        ? el("img", { src: poster, alt: `${title} poster`, width: "300", height: "450" })
        : createPosterFallback(title)
    ),
    infoCol
  );

  if (bodyEl) bodyEl.replaceChildren(grid);
  dialog.showModal();
}

/* ---------- SRT to WebVTT Conversion ---------- */

/**
 * Converts SubRip (.srt) text to WebVTT (.vtt). Returns input untouched if already WEBVTT.
 */
export function srtToVtt(rawText) {
  const clean = String(rawText || "").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").trim();
  if (/^WEBVTT\b/i.test(clean)) {
    return `${clean}\n`;
  }

  const blocks = clean.split(/\n{2,}/);
  const vttBlocks = [];

  for (const block of blocks) {
    const lines = block.split("\n").map((l) => l.trimEnd());
    if (lines.length === 0) continue;

    // Drop optional numeric sequence line
    if (/^\d+$/.test(lines[0].trim()) && lines.length > 1) {
      lines.shift();
    }
    if (lines.length === 0) continue;

    // Normalize SRT comma milliseconds (00:01:23,456) to WebVTT period (00:01:23.456)
    lines[0] = lines[0].replace(
      /(\d{1,2}:\d{2}:\d{2}),(\d{3})\s*-->\s*(\d{1,2}:\d{2}:\d{2}),(\d{3})/g,
      "$1.$2 --> $3.$4"
    );

    vttBlocks.push(lines.join("\n"));
  }

  return `WEBVTT\n\n${vttBlocks.join("\n\n")}\n`;
}

/**
 * Fetches a subtitle URL and converts it into a WebVTT Blob URL if needed.
 * Returns { url, isBlob } so caller can revoke Blob URLs cleanly.
 */
export async function resolveSubtitleTrackUrl(rawUrl, signal) {
  const resp = await fetch(rawUrl, { signal });
  if (!resp.ok) throw new Error(`Subtitle fetch failed (${resp.status})`);
  const text = await resp.text();
  const vttText = srtToVtt(text);
  const blob = new Blob([vttText], { type: "text/vtt;charset=utf-8" });
  return { url: URL.createObjectURL(blob), isBlob: true };
}
