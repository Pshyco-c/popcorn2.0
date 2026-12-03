/**
 * Home / Browse controller for index.html.
 */

import {
  backdropUrl,
  discoverMedia,
  getGenres,
  getMediaDetails,
  getPopularMovies,
  getPopularTv,
  getTopRatedMovies,
  getTrendingAll,
  posterUrl,
  searchMulti,
} from "./api.js";
import { getContinueWatchingList, removeContinueWatching } from "./storage.js";
import {
  buildWatchUrl,
  createMediaCard,
  createPosterFallback,
  createSkeletonCards,
  createStatePanel,
  el,
  formatRating,
  formatRuntime,
  pickBestTrailer,
  setupDialogLightDismiss,
  setupMobileDrawer,
  showDetailsDialog,
  showTrailerDialog,
  svgIcon,
  wireCarouselControls,
} from "./ui.js";

const state = {
  mediaType: "all", // "all" | "movie" | "tv"
  genreId: "",
  sortBy: "popularity.desc",
  query: "",
  spotlightItems: [],
  spotlightIndex: 0,
  spotlightPaused: false,
  spotlightTimer: 0,
  movieGenres: [],
  tvGenres: [],
  mergedGenres: [],
  detailsCache: new Map(),
  discoverPage: 1,
  discoverTotalPages: 1,
  resultsPage: 1,
  resultsTotalPages: 1,
  searchAbort: null,
  filterAbort: null,
};

const dom = {
  siteHeader: document.getElementById("site-header"),
  headerSentinel: document.getElementById("header-sentinel"),
  headerResumePill: document.getElementById("header-resume-pill"),
  mobileMenuBtn: document.getElementById("mobile-menu-btn"),
  mobileDrawer: document.getElementById("mobile-drawer"),
  trailerDialog: document.getElementById("trailer-dialog"),
  detailsDialog: document.getElementById("details-dialog"),

  // Hero
  heroBackdrop: document.getElementById("hero-backdrop"),
  heroPosterFrame: document.getElementById("hero-poster-frame"),
  heroYear: document.getElementById("hero-year"),
  heroTitle: document.getElementById("hero-title"),
  heroGenres: document.getElementById("hero-genres"),
  heroOverview: document.getElementById("hero-overview"),
  heroRuntimeWrap: document.getElementById("hero-runtime-wrap"),
  heroRuntime: document.getElementById("hero-runtime"),
  heroRating: document.getElementById("hero-rating"),
  heroWatchBtn: document.getElementById("hero-watch-btn"),
  heroTrailerBtn: document.getElementById("hero-trailer-btn"),
  heroDetailsBtn: document.getElementById("hero-details-btn"),

  // Strip & Toolbar
  spotlightTabs: document.getElementById("spotlight-tabs"),
  spotlightAutoplayBtn: document.getElementById("spotlight-autoplay-btn"),
  stripCtaBtn: document.getElementById("strip-cta-btn"),
  genreSelect: document.getElementById("genre-select"),
  sortSelect: document.getElementById("sort-select"),
  genrePills: document.getElementById("genre-pills"),
  searchForm: document.getElementById("search-form"),
  searchInput: document.getElementById("search-input"),
  searchClearBtn: document.getElementById("search-clear-btn"),

  // Results
  resultsSection: document.getElementById("results-section"),
  resultsHeading: document.getElementById("results-heading"),
  resultsStatus: document.getElementById("results-status"),
  resultsGrid: document.getElementById("results-grid"),
  resultsFooter: document.getElementById("results-footer"),
  resultsLoadMore: document.getElementById("results-load-more"),
  resetFiltersBtn: document.getElementById("reset-filters-btn"),

  // Carousels
  continueSection: document.getElementById("continue-section"),
  continueTrack: document.getElementById("continue-track"),
  continuePrev: document.getElementById("continue-prev"),
  continueNext: document.getElementById("continue-next"),

  trendingSection: document.getElementById("trending-section"),
  trendingTrack: document.getElementById("trending-track"),
  trendingPrev: document.getElementById("trending-prev"),
  trendingNext: document.getElementById("trending-next"),

  popularMoviesSection: document.getElementById("popular-movies-section"),
  popularMoviesTrack: document.getElementById("popular-movies-track"),
  popularMoviesPrev: document.getElementById("popular-movies-prev"),
  popularMoviesNext: document.getElementById("popular-movies-next"),

  topRatedSection: document.getElementById("top-rated-section"),
  topRatedTrack: document.getElementById("top-rated-track"),
  topRatedPrev: document.getElementById("top-rated-prev"),
  topRatedNext: document.getElementById("top-rated-next"),

  popularTvSection: document.getElementById("popular-tv-section"),
  popularTvTrack: document.getElementById("popular-tv-track"),
  popularTvPrev: document.getElementById("popular-tv-prev"),
  popularTvNext: document.getElementById("popular-tv-next"),

  // Discover 4-Col Grid
  discoverSection: document.getElementById("discover-section"),
  discoverSubtitle: document.getElementById("discover-subtitle"),
  discoverGrid: document.getElementById("discover-grid"),
  discoverShowMore: document.getElementById("discover-show-more"),
};

const syncContinueCarousel = wireCarouselControls(dom.continueTrack, dom.continuePrev, dom.continueNext);
const syncTrendingCarousel = wireCarouselControls(dom.trendingTrack, dom.trendingPrev, dom.trendingNext);
const syncPopularMoviesCarousel = wireCarouselControls(dom.popularMoviesTrack, dom.popularMoviesPrev, dom.popularMoviesNext);
const syncTopRatedCarousel = wireCarouselControls(dom.topRatedTrack, dom.topRatedPrev, dom.topRatedNext);
const syncPopularTvCarousel = wireCarouselControls(dom.popularTvTrack, dom.popularTvPrev, dom.popularTvNext);

/* ---------- Initialization ---------- */

async function init() {
  setupHeaderObserver();
  setupDialogLightDismiss(dom.trailerDialog);
  setupDialogLightDismiss(dom.detailsDialog);
  setupMobileDrawer(dom.mobileMenuBtn, dom.mobileDrawer);
  bindEvents();

  // Check initial URL filters (e.g. ?type=movie&genre=28)
  const urlParams = new URLSearchParams(window.location.search);
  const paramType = urlParams.get("type");
  const paramGenre = urlParams.get("genre");
  const paramQuery = urlParams.get("q");

  if (paramType === "movie" || paramType === "tv") {
    state.mediaType = paramType;
  }
  if (paramGenre) {
    state.genreId = paramGenre;
  }
  if (paramQuery) {
    state.query = paramQuery;
    dom.searchInput.value = paramQuery;
    dom.searchClearBtn.hidden = false;
  }

  syncTypeButtons();
  renderContinueWatching();

  // Show initial loading skeletons
  dom.trendingTrack.replaceChildren(...createSkeletonCards(8));
  dom.popularMoviesTrack.replaceChildren(...createSkeletonCards(8));
  dom.topRatedTrack.replaceChildren(...createSkeletonCards(8));
  dom.popularTvTrack.replaceChildren(...createSkeletonCards(8));
  dom.discoverGrid.replaceChildren(...createSkeletonCards(8));

  // Fetch genres first/in parallel with main feeds
  await Promise.all([
    loadGenres(),
    loadTrendingHeroAndRow(),
    loadRow(dom.popularMoviesTrack, () => getPopularMovies(1), syncPopularMoviesCarousel, "Popular Movies"),
    loadRow(dom.topRatedTrack, () => getTopRatedMovies(1), syncTopRatedCarousel, "Top Rated Cinema"),
    loadRow(dom.popularTvTrack, () => getPopularTv(1), syncPopularTvCarousel, "Popular TV Shows"),
  ]);

  populateGenreControls();

  if (state.query) {
    await runSearch(1, false);
  } else if (state.genreId || state.mediaType !== "all") {
    await runFilteredGrid(1, false);
  }

  await loadDiscoverGrid(1, false);
}

function setupHeaderObserver() {
  if (!dom.siteHeader || !dom.headerSentinel) return;
  const io = new IntersectionObserver(
    (entries) => {
      const entry = entries[0];
      dom.siteHeader.classList.toggle("is-scrolled", !entry.isIntersecting);
    },
    { threshold: 0 }
  );
  io.observe(dom.headerSentinel);
}

/* ---------- Genres & Mapping ---------- */

async function loadGenres() {
  try {
    const [movieGenres, tvGenres] = await Promise.all([getGenres("movie"), getGenres("tv")]);
    state.movieGenres = movieGenres;
    state.tvGenres = tvGenres;

    // Build merged dictionary preserving movie/tv genre IDs by normalized name
    const byName = new Map();
    for (const g of movieGenres) {
      byName.set(g.name.toLowerCase(), { key: `m:${g.id}`, name: g.name, movieId: g.id, tvId: null });
    }
    for (const g of tvGenres) {
      const norm = g.name.toLowerCase();
      if (byName.has(norm)) {
        byName.get(norm).tvId = g.id;
      } else {
        byName.set(norm, { key: `t:${g.id}`, name: g.name, movieId: null, tvId: g.id });
      }
    }
    state.mergedGenres = [...byName.values()].toSorted((a, b) => a.name.localeCompare(b.name));
  } catch {
    state.movieGenres = [];
    state.tvGenres = [];
    state.mergedGenres = [];
  }
}

function getActiveGenresList() {
  if (state.mediaType === "movie") {
    return state.movieGenres.map((g) => ({ key: String(g.id), name: g.name, movieId: g.id, tvId: null }));
  }
  if (state.mediaType === "tv") {
    return state.tvGenres.map((g) => ({ key: String(g.id), name: g.name, movieId: null, tvId: g.id }));
  }
  return state.mergedGenres.map((g) => ({
    key: String(g.movieId || g.tvId),
    name: g.name,
    movieId: g.movieId,
    tvId: g.tvId,
  }));
}

function getGenreNameMap() {
  const map = new Map();
  for (const g of state.movieGenres) map.set(g.id, g.name);
  for (const g of state.tvGenres) if (!map.has(g.id)) map.set(g.id, g.name);
  return map;
}

function populateGenreControls() {
  const genres = getActiveGenresList();

  // Select options
  const options = [
    el("option", { value: "" }, "All Genres"),
    ...genres.map((g) => el("option", { value: g.key }, g.name)),
  ];
  dom.genreSelect.replaceChildren(...options);
  dom.genreSelect.value = genres.some((g) => g.key === state.genreId) ? state.genreId : "";
  if (dom.genreSelect.value !== state.genreId && state.genreId) {
    state.genreId = "";
  }

  // Pills bar
  const pills = [
    el(
      "button",
      {
        type: "button",
        className: "genre-pill",
        dataset: { genreId: "" },
        "aria-pressed": state.genreId === "" ? "true" : "false",
      },
      "All Genres"
    ),
    ...genres.map((g) =>
      el(
        "button",
        {
          type: "button",
          className: "genre-pill",
          dataset: { genreId: g.key },
          "aria-pressed": state.genreId === g.key ? "true" : "false",
        },
        g.name
      )
    ),
  ];
  dom.genrePills.replaceChildren(...pills);
}

/* ---------- Hero Spotlight ---------- */

async function loadTrendingHeroAndRow() {
  try {
    const data = await getTrendingAll(1);
    const items = data.results || [];
    renderCardCollection(dom.trendingTrack, items, "listitem");
    syncTrendingCarousel();

    const candidates = items.filter((it) => it.backdrop_path && it.poster_path).slice(0, 5);
    state.spotlightItems = candidates.length ? candidates : items.slice(0, 5);

    if (state.spotlightItems.length > 0) {
      renderSpotlightTabs();
      await displaySpotlightSlide(0);
      startSpotlightAutoRotation();
    }
  } catch (err) {
    dom.trendingTrack.replaceChildren(
      createStatePanel({
        title: "Could not load trending titles",
        description: err.message,
        actionLabel: "Retry",
        onAction: () => loadTrendingHeroAndRow(),
      })
    );
  }
}

function renderSpotlightTabs() {
  const tabs = state.spotlightItems.map((item, index) =>
    el(
      "button",
      {
        type: "button",
        className: "spotlight-tab-btn",
        "aria-pressed": index === state.spotlightIndex ? "true" : "false",
        "aria-label": `Featured ${index + 1}: ${item.title}`,
        onClick: () => {
          displaySpotlightSlide(index);
          restartSpotlightRotationIfActive();
        },
      },
      String(index + 1).padStart(2, "0")
    )
  );
  dom.spotlightTabs.replaceChildren(...tabs);
}

async function displaySpotlightSlide(index) {
  if (!state.spotlightItems.length) return;
  state.spotlightIndex = (index + state.spotlightItems.length) % state.spotlightItems.length;
  const item = state.spotlightItems[state.spotlightIndex];

  // Update active spotlight button
  [...dom.spotlightTabs.children].forEach((btn, i) => {
    btn.setAttribute("aria-pressed", i === state.spotlightIndex ? "true" : "false");
  });

  const backdrop = backdropUrl(item.backdrop_path);
  if (backdrop) {
    dom.heroBackdrop.src = backdrop;
    dom.heroBackdrop.alt = `${item.title} backdrop`;
    dom.heroBackdrop.hidden = false;
  }

  const poster = posterUrl(item.poster_path);
  dom.heroPosterFrame.replaceChildren(
    poster
      ? el("img", {
          className: "hero-poster-img",
          src: poster,
          alt: `${item.title} poster`,
          width: "235",
          height: "352",
          fetchpriority: "high",
        })
      : createPosterFallback(item.title)
  );

  dom.heroYear.textContent = item.year ? `${item.year} • ${item.type === "tv" ? "TV Series" : "Feature Film"}` : "Featured";
  dom.heroTitle.textContent = item.title;
  dom.heroOverview.textContent = item.overview || "Stream instantly in HD with adaptive bitrate and multi-language subtitles.";
  dom.heroRating.textContent = `${formatRating(item.vote_average)}/10`;

  const watchHref = buildWatchUrl(item);
  dom.heroWatchBtn.href = watchHref;
  dom.stripCtaBtn.href = watchHref;

  // Map genre IDs right away while enriching details asynchronously
  const genreMap = getGenreNameMap();
  const initialGenres = (item.genre_ids || []).map((id) => genreMap.get(id)).filter(Boolean).slice(0, 4);
  renderHeroGenres(initialGenres);

  dom.heroRuntimeWrap.hidden = true;
  dom.heroTrailerBtn.disabled = true;
  dom.heroDetailsBtn.disabled = false;

  // Fetch full details (runtime + trailer key)
  try {
    const details = await fetchCachedDetails(item.type, item.id);
    if (state.spotlightItems[state.spotlightIndex]?.id !== item.id) return;

    const fullGenres = (details.genres || []).map((g) => g.name).slice(0, 4);
    if (fullGenres.length) renderHeroGenres(fullGenres);

    const runtimeMin = details.runtime || (Array.isArray(details.episode_run_time) ? details.episode_run_time[0] : null);
    if (runtimeMin) {
      dom.heroRuntime.textContent = formatRuntime(runtimeMin);
      dom.heroRuntimeWrap.hidden = false;
    } else if (details.number_of_seasons) {
      dom.heroRuntime.textContent = `${details.number_of_seasons} Season${details.number_of_seasons > 1 ? "s" : ""}`;
      dom.heroRuntimeWrap.hidden = false;
    }

    const trailer = pickBestTrailer(details.videos);
    dom.heroTrailerBtn.disabled = !trailer;
    dom.heroTrailerBtn.onclick = trailer
      ? () => showTrailerDialog(dom.trailerDialog, { title: item.title, youtubeKey: trailer.key })
      : null;
  } catch {
    // Non-critical enrichment failure; Watch Now CTA remains active
  }
}

function renderHeroGenres(names) {
  const nodes = [];
  names.forEach((name, idx) => {
    if (idx > 0) nodes.push(el("span", { className: "hero-dot", "aria-hidden": "true" }));
    nodes.push(el("span", {}, name));
  });
  dom.heroGenres.replaceChildren(...nodes);
}

function startSpotlightAutoRotation() {
  window.clearInterval(state.spotlightTimer);
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (reducedMotion || state.spotlightPaused || state.spotlightItems.length < 2) return;

  state.spotlightTimer = window.setInterval(() => {
    displaySpotlightSlide(state.spotlightIndex + 1);
  }, 8500);
}

function restartSpotlightRotationIfActive() {
  if (!state.spotlightPaused) startSpotlightAutoRotation();
}

/* ---------- Carousels & Grids ---------- */

async function fetchCachedDetails(type, id) {
  const key = `${type}:${id}`;
  if (state.detailsCache.has(key)) return state.detailsCache.get(key);
  const details = await getMediaDetails(type, id);
  state.detailsCache.set(key, details);
  return details;
}

async function handleQuickInfo(item) {
  try {
    const details = await fetchCachedDetails(item.type, item.id);
    showDetailsDialog(dom.detailsDialog, { ...details, type: item.type }, {
      onWatchTrailer: (title, youtubeKey) => showTrailerDialog(dom.trailerDialog, { title, youtubeKey }),
    });
  } catch {
    window.location.assign(buildWatchUrl(item));
  }
}

function renderCardCollection(container, items, role = null, extraOptions = {}) {
  if (!items || items.length === 0) {
    container.replaceChildren(
      createStatePanel({
        title: "No titles found",
        description: "Try a different search query or clear your active genre filter.",
      })
    );
    return;
  }
  const cards = items.map((item) =>
    createMediaCard(item, {
      onQuickInfo: handleQuickInfo,
      role,
      ...extraOptions,
    })
  );
  container.replaceChildren(...cards);
}

async function loadRow(trackEl, fetcher, syncFn, label) {
  try {
    const data = await fetcher();
    renderCardCollection(trackEl, data.results || [], "listitem");
    syncFn();
  } catch (err) {
    trackEl.replaceChildren(
      createStatePanel({
        title: `Could not load ${label}`,
        description: err.message,
        actionLabel: "Retry",
        onAction: () => {
          trackEl.replaceChildren(...createSkeletonCards(6));
          loadRow(trackEl, fetcher, syncFn, label);
        },
      })
    );
  }
}

function renderContinueWatching() {
  const list = getContinueWatchingList();
  if (list.length === 0) {
    dom.continueSection.hidden = true;
    dom.headerResumePill.hidden = true;
    return;
  }

  dom.continueSection.hidden = false;
  dom.headerResumePill.hidden = false;
  dom.headerResumePill.href = buildWatchUrl(list[0]);
  dom.headerResumePill.setAttribute("aria-label", `Resume watching ${list[0].title}`);

  const cards = list.map((item) =>
    createMediaCard(item, {
      isContinueWatching: true,
      role: "listitem",
      onRemoveContinue: (target) => {
        removeContinueWatching(target.type, target.id);
        renderContinueWatching();
      },
      onQuickInfo: handleQuickInfo,
    })
  );
  dom.continueTrack.replaceChildren(...cards);
  syncContinueCarousel();
}

/* ---------- Search, Filter & Discover Grid ---------- */

async function fetchDiscoverCombined(page, signal) {
  const selectedGenre = getActiveGenresList().find((g) => g.key === state.genreId);

  if (state.mediaType === "movie") {
    return discoverMedia(
      "movie",
      { page, genreId: selectedGenre?.movieId || state.genreId, sortBy: state.sortBy },
      signal
    );
  }

  if (state.mediaType === "tv") {
    const tvSort =
      state.sortBy === "primary_release_date.desc" ? "first_air_date.desc" : state.sortBy;
    return discoverMedia(
      "tv",
      { page, genreId: selectedGenre?.tvId || state.genreId, sortBy: tvSort },
      signal
    );
  }

  // "all": fetch movies & TV in parallel (respecting matched genre IDs when selected)
  const moviePromise =
    !selectedGenre || selectedGenre.movieId
      ? discoverMedia(
          "movie",
          { page, genreId: selectedGenre?.movieId || "", sortBy: state.sortBy },
          signal
        )
      : Promise.resolve({ results: [], total_pages: 1 });

  const tvSort =
    state.sortBy === "primary_release_date.desc" ? "first_air_date.desc" : state.sortBy;
  const tvPromise =
    !selectedGenre || selectedGenre.tvId
      ? discoverMedia(
          "tv",
          { page, genreId: selectedGenre?.tvId || "", sortBy: tvSort },
          signal
        )
      : Promise.resolve({ results: [], total_pages: 1 });

  const [mRes, tRes] = await Promise.all([moviePromise, tvPromise]);
  const interleaved = [];
  const maxLen = Math.max(mRes.results.length, tRes.results.length);
  for (let i = 0; i < maxLen; i++) {
    if (mRes.results[i]) interleaved.push(mRes.results[i]);
    if (tRes.results[i]) interleaved.push(tRes.results[i]);
  }
  return {
    results: interleaved,
    total_pages: Math.max(mRes.total_pages || 1, tRes.total_pages || 1),
  };
}

async function loadDiscoverGrid(page = 1, append = false) {
  state.discoverPage = page;
  if (!append) {
    dom.discoverGrid.replaceChildren(...createSkeletonCards(8));
  }
  dom.discoverShowMore.disabled = true;

  try {
    const data = await fetchDiscoverCombined(page);
    state.discoverTotalPages = data.total_pages || 1;
    const cards = (data.results || []).map((item) =>
      createMediaCard(item, { onQuickInfo: handleQuickInfo })
    );

    if (append) {
      dom.discoverGrid.append(...cards);
    } else if (cards.length) {
      dom.discoverGrid.replaceChildren(...cards);
    } else {
      dom.discoverGrid.replaceChildren(
        createStatePanel({
          title: "No catalog items available",
          description: "Could not find matching titles.",
        })
      );
    }

    dom.discoverShowMore.hidden = state.discoverPage >= state.discoverTotalPages;
    dom.discoverShowMore.disabled = false;
  } catch (err) {
    if (!append) {
      dom.discoverGrid.replaceChildren(
        createStatePanel({
          title: "Failed to load catalog",
          description: err.message,
          actionLabel: "Retry",
          onAction: () => loadDiscoverGrid(1, false),
        })
      );
    }
    dom.discoverShowMore.disabled = false;
  }
}

async function runSearch(page = 1, append = false) {
  const q = state.query.trim();
  if (!q) {
    if (state.genreId || state.mediaType !== "all") {
      return runFilteredGrid(1, false);
    }
    dom.resultsSection.hidden = true;
    return;
  }

  state.searchAbort?.abort();
  state.searchAbort = new AbortController();
  state.resultsPage = page;
  dom.resultsSection.hidden = false;
  dom.resultsHeading.textContent = `Search: "${q}"`;
  dom.resultsStatus.textContent = "Searching catalog...";

  if (!append) {
    dom.resultsGrid.replaceChildren(...createSkeletonCards(8));
    dom.resultsFooter.hidden = true;
  }
  dom.resultsLoadMore.disabled = true;

  try {
    const data = await searchMulti(q, page, state.searchAbort.signal);
    let items = data.results || [];
    if (state.mediaType !== "all") {
      items = items.filter((item) => item.type === state.mediaType);
    }
    state.resultsTotalPages = data.total_pages || 1;

    if (!append && items.length === 0) {
      dom.resultsStatus.textContent = "0 results found";
      dom.resultsGrid.replaceChildren(
        createStatePanel({
          title: `No matches for "${q}"`,
          description: "Check spelling or try searching for another movie or TV show.",
          actionLabel: "Clear Search",
          onAction: clearAllFilters,
        })
      );
      dom.resultsFooter.hidden = true;
      return;
    }

    const cards = items.map((item) => createMediaCard(item, { onQuickInfo: handleQuickInfo }));
    if (append) {
      dom.resultsGrid.append(...cards);
    } else {
      dom.resultsGrid.replaceChildren(...cards);
    }

    const totalDisplayed = dom.resultsGrid.children.length;
    dom.resultsStatus.textContent = `Showing ${totalDisplayed} match${totalDisplayed === 1 ? "" : "es"}`;
    dom.resultsFooter.hidden = state.resultsPage >= state.resultsTotalPages;
    dom.resultsLoadMore.disabled = false;
  } catch (err) {
    if (err.name === "AbortError") return;
    dom.resultsStatus.textContent = "Search error";
    dom.resultsGrid.replaceChildren(
      createStatePanel({
        title: "Search failed",
        description: err.message,
        actionLabel: "Retry",
        onAction: () => runSearch(page, append),
      })
    );
  }
}

async function runFilteredGrid(page = 1, append = false) {
  const isFiltered = Boolean(state.genreId || state.mediaType !== "all" || state.sortBy !== "popularity.desc");
  if (!isFiltered && !state.query) {
    dom.resultsSection.hidden = true;
    return;
  }

  state.filterAbort?.abort();
  state.filterAbort = new AbortController();
  state.resultsPage = page;

  const activeGenre = getActiveGenresList().find((g) => g.key === state.genreId);
  const typeWord =
    state.mediaType === "movie" ? "Movies" : state.mediaType === "tv" ? "TV Shows" : "Movies & TV";
  dom.resultsSection.hidden = false;
  dom.resultsHeading.textContent = activeGenre ? `${activeGenre.name} • ${typeWord}` : `Filtered ${typeWord}`;
  dom.resultsStatus.textContent = "Loading filtered titles...";

  if (!append) {
    dom.resultsGrid.replaceChildren(...createSkeletonCards(8));
    dom.resultsFooter.hidden = true;
  }
  dom.resultsLoadMore.disabled = true;

  try {
    const data = await fetchDiscoverCombined(page, state.filterAbort.signal);
    state.resultsTotalPages = data.total_pages || 1;
    const cards = (data.results || []).map((item) =>
      createMediaCard(item, { onQuickInfo: handleQuickInfo })
    );

    if (!append && cards.length === 0) {
      dom.resultsStatus.textContent = "0 titles found";
      dom.resultsGrid.replaceChildren(
        createStatePanel({
          title: "No titles match these filters",
          description: "Try selecting another genre or media format.",
          actionLabel: "Reset Filters",
          onAction: clearAllFilters,
        })
      );
      dom.resultsFooter.hidden = true;
      return;
    }

    if (append) {
      dom.resultsGrid.append(...cards);
    } else {
      dom.resultsGrid.replaceChildren(...cards);
    }

    dom.resultsStatus.textContent = `Showing ${dom.resultsGrid.children.length} titles`;
    dom.resultsFooter.hidden = state.resultsPage >= state.resultsTotalPages;
    dom.resultsLoadMore.disabled = false;
  } catch (err) {
    if (err.name === "AbortError") return;
    dom.resultsStatus.textContent = "Filter error";
    dom.resultsGrid.replaceChildren(
      createStatePanel({
        title: "Could not load filtered catalog",
        description: err.message,
        actionLabel: "Retry",
        onAction: () => runFilteredGrid(page, append),
      })
    );
  }
}

/* ---------- Events & State Sync ---------- */

function syncTypeButtons() {
  document.querySelectorAll("[data-type-filter]").forEach((btn) => {
    const isMatch = btn.dataset.typeFilter === state.mediaType;
    btn.setAttribute("aria-pressed", isMatch ? "true" : "false");
  });

  document.querySelectorAll("[data-nav-filter]").forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.navFilter === state.mediaType);
  });

  const subtitleMap = {
    all: "Curated films & series ready to stream",
    movie: "Full-length feature films ready to stream",
    tv: "Complete TV series & multi-season hits",
  };
  if (dom.discoverSubtitle) {
    dom.discoverSubtitle.textContent = subtitleMap[state.mediaType] || subtitleMap.all;
  }
}

function setMediaType(nextType) {
  if (state.mediaType === nextType) return;
  state.mediaType = nextType;
  syncTypeButtons();
  populateGenreControls();

  if (state.query.trim()) {
    runSearch(1, false);
  } else if (state.mediaType !== "all" || state.genreId) {
    runFilteredGrid(1, false);
  } else {
    dom.resultsSection.hidden = true;
  }

  loadDiscoverGrid(1, false);
}

function setGenreFilter(nextGenreId) {
  state.genreId = String(nextGenreId || "");
  dom.genreSelect.value = state.genreId;
  dom.genrePills.querySelectorAll(".genre-pill").forEach((pill) => {
    pill.setAttribute("aria-pressed", pill.dataset.genreId === state.genreId ? "true" : "false");
  });

  if (state.query.trim()) {
    runSearch(1, false);
  } else if (state.genreId || state.mediaType !== "all" || state.sortBy !== "popularity.desc") {
    runFilteredGrid(1, false);
  } else {
    dom.resultsSection.hidden = true;
  }

  loadDiscoverGrid(1, false);
}

function clearAllFilters() {
  state.mediaType = "all";
  state.genreId = "";
  state.sortBy = "popularity.desc";
  state.query = "";
  dom.searchInput.value = "";
  dom.searchClearBtn.hidden = true;
  dom.sortSelect.value = "popularity.desc";
  syncTypeButtons();
  populateGenreControls();
  dom.resultsSection.hidden = true;
  loadDiscoverGrid(1, false);
}

function bindEvents() {
  // Spotlight details button
  dom.heroDetailsBtn.addEventListener("click", () => {
    const current = state.spotlightItems[state.spotlightIndex];
    if (current) handleQuickInfo(current);
  });

  // Spotlight pause / resume toggle (WCAG 2.2.2)
  dom.spotlightAutoplayBtn.addEventListener("click", () => {
    state.spotlightPaused = !state.spotlightPaused;
    const icon = state.spotlightPaused ? svgIcon("play", { size: 12 }) : svgIcon("pause", { size: 12 });
    dom.spotlightAutoplayBtn.replaceChildren(icon);
    dom.spotlightAutoplayBtn.setAttribute(
      "aria-label",
      state.spotlightPaused ? "Resume spotlight rotation" : "Pause spotlight rotation"
    );
    if (state.spotlightPaused) {
      window.clearInterval(state.spotlightTimer);
    } else {
      startSpotlightAutoRotation();
    }
  });

  // Type filter buttons (header nav, strip, toolbar)
  document.querySelectorAll("[data-type-filter]").forEach((btn) => {
    btn.addEventListener("click", () => setMediaType(btn.dataset.typeFilter));
  });

  document.querySelectorAll("[data-nav-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      setMediaType(btn.dataset.navFilter);
      if (btn.dataset.navFilter !== "all") {
        const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        dom.resultsSection.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
      }
    });
  });

  // Genre dropdown & pills
  dom.genreSelect.addEventListener("change", (e) => setGenreFilter(e.target.value));
  dom.genrePills.addEventListener("click", (e) => {
    const pill = e.target.closest(".genre-pill");
    if (pill) setGenreFilter(pill.dataset.genreId || "");
  });

  // Sort dropdown
  dom.sortSelect.addEventListener("change", (e) => {
    state.sortBy = e.target.value;
    if (!state.query.trim()) {
      runFilteredGrid(1, false);
    }
    loadDiscoverGrid(1, false);
  });

  // Debounced live search
  let searchTimer = 0;
  dom.searchInput.addEventListener("input", () => {
    const val = dom.searchInput.value;
    state.query = val;
    dom.searchClearBtn.hidden = val.length === 0;
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(() => runSearch(1, false), 320);
  });

  dom.searchForm.addEventListener("submit", (e) => {
    e.preventDefault();
    window.clearTimeout(searchTimer);
    state.query = dom.searchInput.value;
    runSearch(1, false);
  });

  dom.searchClearBtn.addEventListener("click", () => {
    state.query = "";
    dom.searchInput.value = "";
    dom.searchClearBtn.hidden = true;
    dom.searchInput.focus();
    runSearch(1, false);
  });

  dom.resetFiltersBtn.addEventListener("click", clearAllFilters);

  dom.resultsLoadMore.addEventListener("click", () => {
    if (state.query.trim()) {
      runSearch(state.resultsPage + 1, true);
    } else {
      runFilteredGrid(state.resultsPage + 1, true);
    }
  });

  dom.discoverShowMore.addEventListener("click", () => {
    loadDiscoverGrid(state.discoverPage + 1, true);
  });

  // Refresh Continue Watching when returning via browser Back button (bfcache)
  window.addEventListener("pageshow", renderContinueWatching);
}

init();
