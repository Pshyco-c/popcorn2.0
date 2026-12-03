/**
 * Watch & Player page controller for watch.html.
 * Supports HLS.js (including .png-segment playlists via /api/media?t=...),
 * native Safari HLS fallback, direct MP4, multi-server switching with timestamp preservation,
 * sources[]/variants[] quality switching, remote & local .srt/.vtt subtitles,
 * TV season/episode switching, and localStorage Continue Watching persistence.
 */

import {
  backdropUrl,
  extractStream,
  getMediaDetails,
  getTvSeason,
  normalizeMediaItem,
  posterUrl,
} from "./api.js";
import {
  getPlayerPrefs,
  getSavedWatchEntry,
  savePlayerPrefs,
  saveWatchProgress,
} from "./storage.js";
import {
  createMediaCard,
  createPosterFallback,
  createSkeletonCards,
  createStatePanel,
  el,
  formatDurationClock,
  formatRating,
  formatRuntime,
  pickBestTrailer,
  resolveSubtitleTrackUrl,
  setupDialogLightDismiss,
  setupMobileDrawer,
  showTrailerDialog,
  srtToVtt,
  svgIcon,
} from "./ui.js";

const state = {
  type: "movie",
  id: "",
  season: 1,
  episode: 1,
  details: null,
  seasonData: null,
  allSeasons: [],
  extractData: null,
  activeServer: "",
  activeSourceIndex: 0,
  activeQualityValue: "auto",
  subtitles: [], // combined remote + local uploaded tracks
  activeSubtitleIndex: -1,
  hls: null,
  loadedStreamUrl: "",
  networkRecoveryAttempts: 0,
  blobUrls: [],
  extractAbort: null,
  seasonAbort: null,
  subtitleAbort: null,
  controlsTimer: 0,
  osdTimer: 0,
  lastSavedAt: 0,
  pendingSeekTime: 0,
  pendingResumePlay: false,
  isSeeking: false,
};

const dom = {
  mobileMenuBtn: document.getElementById("mobile-menu-btn"),
  mobileDrawer: document.getElementById("mobile-drawer"),
  trailerDialog: document.getElementById("trailer-dialog"),

  playerNowPlaying: document.getElementById("player-now-playing-label"),
  playerShell: document.getElementById("player-shell"),
  video: document.getElementById("video-player"),
  loadingOverlay: document.getElementById("player-loading-overlay"),
  loadingText: document.getElementById("player-loading-text"),
  errorOverlay: document.getElementById("player-error-overlay"),
  errorText: document.getElementById("player-error-text"),
  retryBtn: document.getElementById("player-retry-btn"),
  errorServerPills: document.getElementById("error-server-pills"),
  osdToast: document.getElementById("player-osd-toast"),

  controlsBar: document.getElementById("player-controls"),
  seekSlider: document.getElementById("seek-slider"),
  playPauseBtn: document.getElementById("play-pause-btn"),
  skipBackBtn: document.getElementById("skip-back-btn"),
  skipForwardBtn: document.getElementById("skip-forward-btn"),
  muteBtn: document.getElementById("mute-btn"),
  volumeSlider: document.getElementById("volume-slider"),
  timeDisplay: document.getElementById("player-time-display"),
  ccToggleBtn: document.getElementById("cc-toggle-btn"),
  speedSelect: document.getElementById("speed-select"),
  pipBtn: document.getElementById("pip-btn"),
  fullscreenBtn: document.getElementById("fullscreen-btn"),

  serverPills: document.getElementById("server-pills"),
  sourceWrap: document.getElementById("source-wrap"),
  sourceSelect: document.getElementById("source-select"),
  qualitySelect: document.getElementById("quality-select"),
  subtitleSelect: document.getElementById("subtitle-select"),
  subtitleUpload: document.getElementById("subtitle-upload"),
  nextEpisodeWrap: document.getElementById("next-episode-wrap"),
  nextEpisodeBtn: document.getElementById("next-episode-btn"),

  tvEpisodesSection: document.getElementById("tv-episodes-section"),
  episodesSubtitle: document.getElementById("episodes-subtitle"),
  seasonSelect: document.getElementById("season-select"),
  episodesGrid: document.getElementById("episodes-grid"),

  watchPosterBox: document.getElementById("watch-poster-box"),
  watchTitle: document.getElementById("watch-title"),
  watchTagline: document.getElementById("watch-tagline"),
  watchYear: document.getElementById("watch-year"),
  watchRuntime: document.getElementById("watch-runtime"),
  watchRating: document.getElementById("watch-rating"),
  watchGenres: document.getElementById("watch-genres"),
  watchOverview: document.getElementById("watch-overview"),
  watchCreditsSummary: document.getElementById("watch-credits-summary"),
  watchTrailerBtn: document.getElementById("watch-trailer-btn"),

  castSection: document.getElementById("cast-section"),
  castTrack: document.getElementById("cast-track"),
  recommendationsSection: document.getElementById("recommendations-section"),
  recommendationsGrid: document.getElementById("recommendations-grid"),
};

/* ---------- Initialization & URL Parsing ---------- */

async function init() {
  setupDialogLightDismiss(dom.trailerDialog);
  setupMobileDrawer(dom.mobileMenuBtn, dom.mobileDrawer);
  applySavedPreferences();
  bindPlayerEvents();
  bindDeckEvents();
  bindKeyboardShortcuts();

  if (!parseRouteParams()) {
    showFatalPageError("Missing or invalid media ID. Please select a movie or TV show from the catalog.");
    return;
  }

  dom.recommendationsGrid.replaceChildren(...createSkeletonCards(4));
  await loadTitleAndStream();

  window.addEventListener("popstate", async () => {
    if (!parseRouteParams()) return;
    if (state.type === "tv") {
      await loadSeasonEpisodes(state.season);
      updateNextEpisodeButton();
    }
    const saved = getSavedWatchEntry(state.type, state.id, state.season, state.episode);
    state.pendingSeekTime = saved && saved.currentTime > 5 ? saved.currentTime : 0;
    state.pendingResumePlay = true;
    await fetchAndPlayStream({ server: state.activeServer });
  });
}

function parseRouteParams() {
  const qs = new URLSearchParams(window.location.search);
  const rawType = (qs.get("type") || "movie").toLowerCase();
  const rawId = (qs.get("id") || "").trim();
  if (!/^\d+$/.test(rawId) || (rawType !== "movie" && rawType !== "tv")) {
    return false;
  }

  state.type = rawType;
  state.id = rawId;

  if (state.type === "tv") {
    const hasSeason = qs.has("season");
    const hasEpisode = qs.has("episode");
    if (!hasSeason && !hasEpisode) {
      const lastEntry = getSavedWatchEntry("tv", rawId);
      state.season = lastEntry?.season || 1;
      state.episode = lastEntry?.episode || 1;
    } else {
      state.season = Math.max(1, parseInt(qs.get("season") || "1", 10) || 1);
      state.episode = Math.max(1, parseInt(qs.get("episode") || "1", 10) || 1);
    }
  }

  const savedEntry = getSavedWatchEntry(
    state.type,
    state.id,
    state.type === "tv" ? state.season : null,
    state.type === "tv" ? state.episode : null
  );
  state.pendingSeekTime =
    savedEntry &&
    savedEntry.currentTime > 5 &&
    (!savedEntry.duration || savedEntry.currentTime < savedEntry.duration - 25)
      ? savedEntry.currentTime
      : 0;

  return true;
}

function applySavedPreferences() {
  const prefs = getPlayerPrefs();
  dom.video.volume = prefs.volume;
  dom.video.muted = prefs.muted;
  dom.video.playbackRate = prefs.playbackRate;
  dom.volumeSlider.value = String(prefs.volume);
  dom.speedSelect.value = String(prefs.playbackRate);
  updateVolumeUi();

  if (document.pictureInPictureEnabled) {
    dom.pipBtn.hidden = false;
  }
}

async function loadTitleAndStream() {
  const detailsPromise = loadMetadata();
  const streamPromise = fetchAndPlayStream({});
  await Promise.all([detailsPromise, streamPromise]);
}

/* ---------- TMDB Metadata, TV Seasons, Cast & Recommendations ---------- */

async function loadMetadata() {
  try {
    const details = await getMediaDetails(state.type, state.id);
    state.details = details;

    const title = details.title || details.name || "Untitled";
    const date = details.release_date || details.first_air_date || "";
    const year = date ? date.slice(0, 4) : "";
    const runtime =
      details.runtime ||
      (Array.isArray(details.episode_run_time) ? details.episode_run_time[0] : null);

    updatePageTitleAndBreadcrumb();

    const poster = posterUrl(details.poster_path);
    dom.watchPosterBox.replaceChildren(
      poster
        ? el("img", { src: poster, alt: `${title} poster`, width: "300", height: "450" })
        : createPosterFallback(title)
    );

    const backdrop = backdropUrl(details.backdrop_path);
    if (backdrop) {
      dom.video.poster = backdrop;
    }

    dom.watchTitle.textContent = title;
    if (details.tagline) {
      dom.watchTagline.textContent = details.tagline;
      dom.watchTagline.hidden = false;
    }

    dom.watchYear.textContent = year || (state.type === "tv" ? "TV Series" : "Film");
    dom.watchRuntime.textContent = runtime
      ? formatRuntime(runtime)
      : details.number_of_seasons
        ? `${details.number_of_seasons} Season${details.number_of_seasons > 1 ? "s" : ""}`
        : "";
    dom.watchRating.textContent = `${formatRating(details.vote_average)}/10`;
    dom.watchOverview.textContent = details.overview || "No synopsis available.";

    const genres = Array.isArray(details.genres) ? details.genres : [];
    dom.watchGenres.replaceChildren(
      ...genres.map((g) =>
        el(
          "a",
          {
            className: "watch-genre-link",
            href: `/index.html?type=${state.type}&genre=${g.id}`,
          },
          g.name
        )
      )
    );

    const directors = (details.credits?.crew || [])
      .filter((c) => c.job === "Director" || c.job === "Executive Producer")
      .slice(0, 3)
      .map((c) => c.name);
    const creators = (details.created_by || []).map((c) => c.name);
    const leadCrew = creators.length ? creators : directors;
    dom.watchCreditsSummary.textContent = leadCrew.length
      ? `${state.type === "tv" ? "Created by" : "Directed by"}: ${leadCrew.join(", ")}`
      : "";

    const trailer = pickBestTrailer(details.videos);
    if (trailer) {
      dom.watchTrailerBtn.hidden = false;
      dom.watchTrailerBtn.onclick = () =>
        showTrailerDialog(dom.trailerDialog, { title, youtubeKey: trailer.key });
    }

    renderCast(details.credits?.cast || []);
    renderRecommendations(details.recommendations?.results || []);

    if (state.type === "tv") {
      await setupTvSeasons(details);
    }
  } catch (err) {
    dom.watchTitle.textContent = "Title information unavailable";
    dom.watchOverview.textContent = err.message;
    dom.recommendationsGrid.replaceChildren();
  }
}

function updatePageTitleAndBreadcrumb() {
  const baseTitle = state.details?.title || state.details?.name || `Title #${state.id}`;
  if (state.type === "tv") {
    const ep = state.seasonData?.episodes?.find((e) => Number(e.episode_number) === state.episode);
    const epTag = `S${state.season} • E${state.episode}${ep?.name ? ` — ${ep.name}` : ""}`;
    document.title = `${baseTitle} (${epTag}) — Popcorn`;
    dom.playerNowPlaying.textContent = `${baseTitle} · ${epTag}`;
  } else {
    document.title = `${baseTitle} — Popcorn`;
    dom.playerNowPlaying.textContent = baseTitle;
  }
}

async function setupTvSeasons(details) {
  const seasons = (Array.isArray(details.seasons) ? details.seasons : []).filter(
    (s) => s.episode_count > 0
  );
  if (seasons.length === 0) return;

  // Order regular seasons first, specials (0) at end
  state.allSeasons = [
    ...seasons.filter((s) => s.season_number > 0),
    ...seasons.filter((s) => s.season_number === 0),
  ];

  dom.tvEpisodesSection.hidden = false;
  dom.nextEpisodeWrap.hidden = false;

  dom.seasonSelect.replaceChildren(
    ...state.allSeasons.map((s) =>
      el(
        "option",
        { value: String(s.season_number) },
        s.season_number === 0 ? "Specials" : `Season ${s.season_number} (${s.episode_count} ep)`
      )
    )
  );

  const hasCurrentSeason = state.allSeasons.some((s) => s.season_number === state.season);
  if (!hasCurrentSeason) {
    state.season = state.allSeasons[0].season_number;
  }
  dom.seasonSelect.value = String(state.season);

  await loadSeasonEpisodes(state.season);
  updateNextEpisodeButton();
}

async function loadSeasonEpisodes(seasonNumber) {
  state.seasonAbort?.abort();
  state.seasonAbort = new AbortController();
  dom.episodesGrid.replaceChildren(...createSkeletonCards(4));

  try {
    const data = await getTvSeason(state.id, seasonNumber, state.seasonAbort.signal);
    state.seasonData = data;
    const episodes = Array.isArray(data.episodes) ? data.episodes : [];
    dom.episodesSubtitle.textContent = `${episodes.length} episode${episodes.length === 1 ? "" : "s"}`;
    updatePageTitleAndBreadcrumb();
    renderEpisodesGrid(episodes, seasonNumber);
    updateNextEpisodeButton();
  } catch (err) {
    if (err.name === "AbortError") return;
    dom.episodesGrid.replaceChildren(
      createStatePanel({
        title: `Could not load Season ${seasonNumber}`,
        description: err.message,
        actionLabel: "Retry",
        onAction: () => loadSeasonEpisodes(seasonNumber),
      })
    );
  }
}

function renderEpisodesGrid(episodes, seasonNumber) {
  const fallbackImg = backdropUrl(state.details?.backdrop_path, "w500");

  const cards = episodes.map((ep) => {
    const isCurrent =
      Number(seasonNumber) === Number(state.season) &&
      Number(ep.episode_number) === Number(state.episode);
    const stillSrc = backdropUrl(ep.still_path, "w500") || fallbackImg;
    const epHref = `/watch.html?type=tv&id=${state.id}&season=${seasonNumber}&episode=${ep.episode_number}`;

    return el(
      "article",
      { className: `episode-card${isCurrent ? " is-current" : ""}` },
      el(
        "div",
        { className: "episode-still-wrap" },
        stillSrc
          ? el("img", {
              className: "episode-still-img",
              src: stillSrc,
              alt: `S${seasonNumber} E${ep.episode_number}: ${ep.name}`,
              width: "500",
              height: "281",
              loading: "lazy",
            })
          : createPosterFallback(`Episode ${ep.episode_number}`),
        el("span", { className: "episode-num-badge" }, `E${ep.episode_number}`),
        isCurrent ? el("span", { className: "episode-playing-badge" }, "Now Playing") : null
      ),
      el(
        "div",
        { className: "episode-card-body" },
        el(
          "h3",
          { className: "episode-title" },
          el(
            "a",
            {
              href: epHref,
              onClick: (e) => {
                e.preventDefault();
                switchEpisode(seasonNumber, ep.episode_number);
              },
            },
            ep.name || `Episode ${ep.episode_number}`
          )
        ),
        el(
          "p",
          { className: "episode-meta" },
          [ep.runtime ? `${ep.runtime}m` : "", ep.air_date || ""].filter(Boolean).join(" • ")
        ),
        ep.overview ? el("p", { className: "episode-overview" }, ep.overview) : null
      )
    );
  });

  dom.episodesGrid.replaceChildren(...cards);
}

function findNextEpisodeTarget() {
  if (state.type !== "tv" || !state.seasonData) return null;
  const episodes = state.seasonData.episodes || [];
  const currentIdx = episodes.findIndex((e) => Number(e.episode_number) === Number(state.episode));

  if (currentIdx >= 0 && currentIdx + 1 < episodes.length) {
    return { season: state.season, episode: episodes[currentIdx + 1].episode_number };
  }

  // Look for next season
  const seasonIdx = state.allSeasons.findIndex(
    (s) => Number(s.season_number) === Number(state.season)
  );
  if (seasonIdx >= 0 && seasonIdx + 1 < state.allSeasons.length) {
    const nextSeason = state.allSeasons[seasonIdx + 1];
    if (nextSeason.season_number > 0) {
      return { season: nextSeason.season_number, episode: 1 };
    }
  }
  return null;
}

function updateNextEpisodeButton() {
  if (state.type !== "tv") {
    dom.nextEpisodeWrap.hidden = true;
    return;
  }
  const next = findNextEpisodeTarget();
  dom.nextEpisodeWrap.hidden = false;
  dom.nextEpisodeBtn.disabled = !next;
  dom.nextEpisodeBtn.setAttribute(
    "aria-label",
    next ? `Play Season ${next.season} Episode ${next.episode}` : "No next episode available"
  );
}

async function switchEpisode(nextSeason, nextEpisode) {
  if (
    Number(nextSeason) === Number(state.season) &&
    Number(nextEpisode) === Number(state.episode)
  ) {
    return;
  }

  persistProgress(true);
  state.lastSavedAt = 0;
  state.season = Number(nextSeason);
  state.episode = Number(nextEpisode);

  const nextUrl = `/watch.html?type=tv&id=${state.id}&season=${state.season}&episode=${state.episode}`;
  window.history.pushState({}, "", nextUrl);

  dom.seasonSelect.value = String(state.season);
  if (!state.seasonData || Number(state.seasonData.season_number) !== state.season) {
    await loadSeasonEpisodes(state.season);
  } else {
    renderEpisodesGrid(state.seasonData.episodes || [], state.season);
    updatePageTitleAndBreadcrumb();
  }
  updateNextEpisodeButton();

  const saved = getSavedWatchEntry("tv", state.id, state.season, state.episode);
  state.pendingSeekTime =
    saved && saved.currentTime > 5 && (!saved.duration || saved.currentTime < saved.duration - 25)
      ? saved.currentTime
      : 0;
  state.pendingResumePlay = true;

  await fetchAndPlayStream({ server: state.activeServer });
  dom.playerShell.scrollIntoView({
    behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
    block: "nearest",
  });
}

function renderCast(cast) {
  const topCast = cast.slice(0, 16);
  if (topCast.length === 0) {
    dom.castSection.hidden = true;
    return;
  }
  dom.castSection.hidden = false;

  const cards = topCast.map((person) => {
    const img = posterUrl(person.profile_path);
    return el(
      "div",
      { className: "cast-card", role: "listitem" },
      el(
        "div",
        { className: "cast-photo-wrap" },
        img
          ? el("img", {
              src: img,
              alt: person.name,
              width: "180",
              height: "240",
              loading: "lazy",
            })
          : createPosterFallback(person.name)
      ),
      el("span", { className: "cast-name" }, person.name),
      person.character ? el("span", { className: "cast-role" }, person.character) : null
    );
  });

  dom.castTrack.replaceChildren(...cards);
}

function renderRecommendations(rawList) {
  const items = rawList
    .map((item) => normalizeMediaItem(item, state.type))
    .filter(Boolean)
    .slice(0, 12);

  if (items.length === 0) {
    dom.recommendationsSection.hidden = true;
    return;
  }
  dom.recommendationsSection.hidden = false;
  dom.recommendationsGrid.replaceChildren(...items.map((item) => createMediaCard(item)));
}

/* ---------- Stream Extraction & Playback Engine (HLS.js + Native + MP4) ---------- */

async function fetchAndPlayStream({ server = "", nocache = false } = {}) {
  state.extractAbort?.abort();
  state.extractAbort = new AbortController();

  showLoading(server ? `Connecting to server "${server}"...` : "Extracting playable stream...");
  hideError();

  try {
    const data = await extractStream(
      {
        type: state.type,
        id: state.id,
        season: state.season,
        episode: state.episode,
        server,
        nocache,
      },
      state.extractAbort.signal
    );

    state.extractData = data;
    state.activeServer = data.server || server || data.servers?.[0]?.id || "";
    state.activeSourceIndex = 0;

    renderServerPills(data.servers || [], state.activeServer);
    populateSourceAndQualitySelectors();
    await loadActiveSourcePlayback();
  } catch (err) {
    if (err.name === "AbortError") return;
    hideLoading();
    const serversFromErr = err.payload?.servers || state.extractData?.servers || [];
    if (serversFromErr.length > 0) {
      renderServerPills(serversFromErr, server || state.activeServer);
    }
    showError(err.message || "Stream extraction failed.", serversFromErr);
  }
}

function renderServerPills(servers, activeId) {
  if (!servers || servers.length === 0) {
    dom.serverPills.replaceChildren(el("span", { className: "section-subtitle" }, "Default"));
    dom.errorServerPills.replaceChildren();
    return;
  }

  const makeButtons = () =>
    servers.map((srv) => {
      const isSelected = String(srv.id).toLowerCase() === String(activeId).toLowerCase();
      return el(
        "button",
        {
          type: "button",
          className: "server-pill",
          "aria-pressed": isSelected ? "true" : "false",
          onClick: () => switchServer(srv.id),
        },
        srv.label || srv.id
      );
    });

  dom.serverPills.replaceChildren(...makeButtons());
  dom.errorServerPills.replaceChildren(...makeButtons());
}

async function switchServer(serverId) {
  if (!serverId) return;
  const currentTime = dom.video.currentTime;
  if (Number.isFinite(currentTime) && currentTime > 2) {
    state.pendingSeekTime = currentTime;
  }
  state.pendingResumePlay = !dom.video.paused || state.pendingResumePlay;
  state.activeServer = serverId;
  await fetchAndPlayStream({ server: serverId });
}

function populateSourceAndQualitySelectors() {
  const sources = state.extractData?.sources || [];

  // Show Source selector when multiple distinct sources exist
  if (sources.length > 1) {
    dom.sourceWrap.hidden = false;
    dom.sourceSelect.replaceChildren(
      ...sources.map((src, idx) =>
        el("option", { value: String(idx) }, src.quality || `Source ${idx + 1}`)
      )
    );
    dom.sourceSelect.value = String(state.activeSourceIndex);
  } else {
    dom.sourceWrap.hidden = true;
  }

  populateQualityOptionsForSource(sources[state.activeSourceIndex]);
}

function populateQualityOptionsForSource(source, hlsLevels = null) {
  if (!source) return;
  const options = [];

  if (Array.isArray(source.variants) && source.variants.length > 0) {
    options.push(el("option", { value: "auto" }, "Auto (Adaptive)"));
    source.variants.forEach((v, idx) => {
      options.push(el("option", { value: `variant:${idx}` }, v.label || `${v.height || ""}p`));
    });
  } else if (Array.isArray(hlsLevels) && hlsLevels.length > 1) {
    options.push(el("option", { value: "auto" }, "Auto (Adaptive)"));
    hlsLevels
      .map((lvl, idx) => ({ idx, height: lvl.height || 0, bitrate: lvl.bitrate || 0 }))
      .toSorted((a, b) => b.height - a.height || b.bitrate - a.bitrate)
      .forEach((lvl) => {
        const label = lvl.height ? `${lvl.height}p` : `${Math.round(lvl.bitrate / 1000)} kbps`;
        options.push(el("option", { value: `hls:${lvl.idx}` }, label));
      });
  } else if (state.extractData?.sources?.length > 1) {
    state.extractData.sources.forEach((src, idx) => {
      options.push(el("option", { value: `source:${idx}` }, src.quality || `Source ${idx + 1}`));
    });
  } else {
    options.push(el("option", { value: "auto" }, source.quality || "Auto"));
  }

  dom.qualitySelect.replaceChildren(...options);
  const exists = [...dom.qualitySelect.options].some((o) => o.value === state.activeQualityValue);
  dom.qualitySelect.value = exists ? state.activeQualityValue : dom.qualitySelect.options[0]?.value || "auto";
}

async function loadActiveSourcePlayback(overrideStreamUrl = null) {
  const source = state.extractData?.sources?.[state.activeSourceIndex];
  if (!source) {
    showError("No playable stream found.", state.extractData?.servers || []);
    return;
  }

  const streamUrl = overrideStreamUrl || source.stream;
  const isHls = source.media === "hls" || streamUrl.includes(".m3u8");

  cleanupHlsAndTracks();
  state.loadedStreamUrl = streamUrl;
  state.networkRecoveryAttempts = 0;
  setupSubtitlesForSource(source);

  showLoading("Buffering video stream...");
  hideError();

  if (isHls && window.Hls && window.Hls.isSupported()) {
    const startPosition = state.pendingSeekTime > 0 ? state.pendingSeekTime : -1;
    const hls = new window.Hls({
      enableWorker: true,
      lowLatencyMode: false,
      backBufferLength: 90,
      manifestLoadingMaxRetry: 3,
      fragLoadingMaxRetry: 4,
      startPosition,
    });
    state.hls = hls;

    hls.on(window.Hls.Events.MANIFEST_PARSED, (_event, data) => {
      if (!overrideStreamUrl && Array.isArray(data?.levels) && data.levels.length > 0 && (!source.variants || source.variants.length === 0)) {
        populateQualityOptionsForSource(source, data.levels);
      }
      if (dom.video.readyState >= 1) {
        attemptPlayAndSeek();
      } else {
        dom.video.addEventListener("loadedmetadata", attemptPlayAndSeek, { once: true });
        if (state.pendingResumePlay) {
          dom.video.play().catch(() => {});
        }
      }
    });

    hls.on(window.Hls.Events.ERROR, (_event, data) => {
      if (!data.fatal) return;
      if (data.type === window.Hls.ErrorTypes.NETWORK_ERROR && state.networkRecoveryAttempts < 1) {
        state.networkRecoveryAttempts += 1;
        hls.startLoad();
        return;
      }
      if (data.type === window.Hls.ErrorTypes.NETWORK_ERROR) {
        showError("Network interrupted while loading stream segments.", state.extractData?.servers || []);
      } else if (data.type === window.Hls.ErrorTypes.MEDIA_ERROR) {
        hls.recoverMediaError();
      } else {
        hls.destroy();
        state.hls = null;
        showError("Fatal playback error. Try switching servers or retrying.", state.extractData?.servers || []);
      }
    });

    hls.loadSource(streamUrl);
    hls.attachMedia(dom.video);
  } else if (isHls && dom.video.canPlayType("application/vnd.apple.mpegurl")) {
    // Native Safari HLS playback
    dom.video.src = streamUrl;
    dom.video.addEventListener("loadedmetadata", attemptPlayAndSeek, { once: true });
  } else {
    // Direct MP4 playback
    dom.video.src = streamUrl;
    dom.video.addEventListener("loadedmetadata", attemptPlayAndSeek, { once: true });
  }
}

function attemptPlayAndSeek() {
  if (state.pendingSeekTime > 0 && Number.isFinite(dom.video.duration)) {
    const safeTarget = Math.min(state.pendingSeekTime, Math.max(0, dom.video.duration - 5));
    dom.video.currentTime = safeTarget;
    state.pendingSeekTime = 0;
  } else if (state.pendingSeekTime > 0) {
    dom.video.currentTime = state.pendingSeekTime;
    state.pendingSeekTime = 0;
  }

  hideLoading();
  if (state.pendingResumePlay) {
    dom.video.play().catch(() => {
      // Autoplay blocked by browser policy until user interacts; player controls remain visible
    });
  }
}

function cleanupHlsAndTracks() {
  if (state.hls) {
    state.hls.destroy();
    state.hls = null;
  }
  dom.video.removeAttribute("src");
  dom.video.load();
}

/* ---------- Subtitles (Remote + SRT/VTT Local Upload) ---------- */

function setupSubtitlesForSource(source) {
  const remoteSubs = (Array.isArray(source.subtitles) ? source.subtitles : []).map((sub, idx) => ({
    id: `remote:${idx}`,
    lang: sub.lang || "und",
    label: sub.label || sub.lang || `Track ${idx + 1}`,
    url: sub.url,
    isLocal: false,
  }));

  const localSubs = state.subtitles.filter((s) => s.isLocal);
  state.subtitles = [...remoteSubs, ...localSubs];
  renderSubtitleOptions();

  // Auto-select preferred language if saved
  const prefs = getPlayerPrefs();
  if (prefs.subtitleLang) {
    const matchIdx = state.subtitles.findIndex(
      (s) => s.lang.toLowerCase() === prefs.subtitleLang.toLowerCase()
    );
    if (matchIdx >= 0) {
      activateSubtitleTrack(matchIdx);
      return;
    }
  }
  activateSubtitleTrack(-1);
}

function renderSubtitleOptions() {
  const options = [
    el("option", { value: "-1" }, "Off"),
    ...state.subtitles.map((sub, idx) => el("option", { value: String(idx) }, sub.label)),
  ];
  dom.subtitleSelect.replaceChildren(...options);
  dom.subtitleSelect.value = String(state.activeSubtitleIndex);
}

async function activateSubtitleTrack(index) {
  state.subtitleAbort?.abort();
  state.subtitleAbort = new AbortController();
  state.activeSubtitleIndex = Number(index);
  dom.subtitleSelect.value = String(state.activeSubtitleIndex);

  // Clear existing <track> elements
  dom.video.querySelectorAll("track").forEach((t) => t.remove());

  if (state.activeSubtitleIndex < 0 || !state.subtitles[state.activeSubtitleIndex]) {
    dom.ccToggleBtn.setAttribute("aria-pressed", "false");
    savePlayerPrefs({ subtitleLang: "" });
    return;
  }

  const sub = state.subtitles[state.activeSubtitleIndex];
  dom.ccToggleBtn.setAttribute("aria-pressed", "true");
  savePlayerPrefs({ subtitleLang: sub.lang });

  let trackUrl = sub.url;
  if (!sub.isLocal) {
    try {
      const resolved = await resolveSubtitleTrackUrl(sub.url, state.subtitleAbort.signal);
      if (resolved.isBlob) state.blobUrls.push(resolved.url);
      trackUrl = resolved.url;
    } catch (err) {
      if (err.name === "AbortError") return;
      trackUrl = sub.url; // fallback to direct URL
    }
  }

  const trackEl = el("track", {
    kind: "subtitles",
    label: sub.label,
    srclang: sub.lang,
    src: trackUrl,
    default: true,
  });

  dom.video.appendChild(trackEl);
  if (dom.video.textTracks[0]) {
    dom.video.textTracks[0].mode = "showing";
  }
}

/* ---------- Custom Player UI & Progress Persistence ---------- */

function bindPlayerEvents() {
  const v = dom.video;

  v.addEventListener("play", updatePlayStateUi);
  v.addEventListener("pause", () => {
    updatePlayStateUi();
    persistProgress(true);
    revealControls();
  });

  v.addEventListener("waiting", () => showLoading("Buffering..."));
  v.addEventListener("canplay", () => {
    hideLoading();
    hideError();
  });
  v.addEventListener("playing", () => {
    hideLoading();
    hideError();
    scheduleControlsAutoHide();
  });

  v.addEventListener("loadedmetadata", () => {
    updateTimeAndSeekUi();
    persistProgress(true);
  });

  v.addEventListener("timeupdate", () => {
    if (!state.isSeeking) updateTimeAndSeekUi();
    persistProgress(false);
  });

  v.addEventListener("progress", updateBufferedBar);
  v.addEventListener("seeked", () => persistProgress(true));

  v.addEventListener("volumechange", () => {
    updateVolumeUi();
    savePlayerPrefs({ volume: v.volume, muted: v.muted });
  });

  v.addEventListener("ratechange", () => {
    savePlayerPrefs({ playbackRate: v.playbackRate });
  });

  v.addEventListener("ended", () => {
    persistProgress(true);
    revealControls();
    const next = findNextEpisodeTarget();
    if (next) {
      showOsd(`Up next: S${next.season} E${next.episode}`);
    }
  });

  v.addEventListener("error", () => {
    if (!v.getAttribute("src") && !state.hls) return;
    hideLoading();
    showError("The video stream encountered a decoding or network error.", state.extractData?.servers || []);
  });

  // Click / Double-click on video surface
  v.addEventListener("click", () => {
    togglePlayPause();
    revealControls();
  });

  v.addEventListener("dblclick", toggleFullscreen);

  // Controls visibility
  dom.playerShell.addEventListener("pointermove", revealControls);
  dom.playerShell.addEventListener("focusin", revealControls);
  dom.playerShell.addEventListener("mouseleave", () => {
    if (!v.paused) scheduleControlsAutoHide();
  });

  // Control buttons
  dom.playPauseBtn.addEventListener("click", togglePlayPause);
  dom.skipBackBtn.addEventListener("click", () => seekBy(-10));
  dom.skipForwardBtn.addEventListener("click", () => seekBy(10));
  dom.muteBtn.addEventListener("click", toggleMute);

  dom.volumeSlider.addEventListener("input", () => {
    v.volume = Number(dom.volumeSlider.value);
    if (v.volume > 0 && v.muted) v.muted = false;
  });

  dom.seekSlider.addEventListener("input", () => {
    state.isSeeking = true;
    const pct = Number(dom.seekSlider.value);
    dom.seekSlider.style.setProperty("--seek-progress", `${pct}%`);
    if (Number.isFinite(v.duration) && v.duration > 0) {
      const previewTime = (pct / 100) * v.duration;
      dom.timeDisplay.textContent = `${formatDurationClock(previewTime)} / ${formatDurationClock(v.duration)}`;
    }
  });

  dom.seekSlider.addEventListener("change", () => {
    if (Number.isFinite(v.duration) && v.duration > 0) {
      v.currentTime = (Number(dom.seekSlider.value) / 100) * v.duration;
    }
    state.isSeeking = false;
  });

  dom.speedSelect.addEventListener("change", () => {
    v.playbackRate = Number(dom.speedSelect.value) || 1;
    showOsd(`${v.playbackRate}× speed`);
  });

  dom.ccToggleBtn.addEventListener("click", () => {
    if (state.activeSubtitleIndex >= 0) {
      state.lastSubtitleIndex = state.activeSubtitleIndex;
      activateSubtitleTrack(-1);
      showOsd("Subtitles Off");
    } else if (state.subtitles.length > 0) {
      const targetIdx =
        typeof state.lastSubtitleIndex === "number" && state.subtitles[state.lastSubtitleIndex]
          ? state.lastSubtitleIndex
          : 0;
      activateSubtitleTrack(targetIdx);
      showOsd(`Subtitles: ${state.subtitles[targetIdx].label}`);
    } else {
      showOsd("No subtitle tracks available");
    }
  });

  dom.pipBtn.addEventListener("click", async () => {
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else {
        await v.requestPictureInPicture();
      }
    } catch {
      // Ignore PiP rejection
    }
  });

  dom.fullscreenBtn.addEventListener("click", toggleFullscreen);
  document.addEventListener("fullscreenchange", updateFullscreenUi);

  dom.retryBtn.addEventListener("click", () => {
    const current = dom.video.currentTime;
    if (Number.isFinite(current) && current > 2) state.pendingSeekTime = current;
    state.pendingResumePlay = true;
    fetchAndPlayStream({ server: state.activeServer, nocache: true });
  });

  // Persist on page exit / tab background
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") persistProgress(true);
  });
  window.addEventListener("pagehide", () => {
    persistProgress(true);
    state.blobUrls.forEach((u) => URL.revokeObjectURL(u));
    state.blobUrls = [];
  });
}

function bindDeckEvents() {
  dom.sourceSelect.addEventListener("change", () => {
    state.activeSourceIndex = Number(dom.sourceSelect.value) || 0;
    state.activeQualityValue = "auto";
    state.pendingSeekTime = dom.video.currentTime || 0;
    state.pendingResumePlay = !dom.video.paused;
    populateQualityOptionsForSource(state.extractData?.sources?.[state.activeSourceIndex]);
    loadActiveSourcePlayback();
  });

  dom.qualitySelect.addEventListener("change", () => {
    const val = dom.qualitySelect.value;
    state.activeQualityValue = val;
    const source = state.extractData?.sources?.[state.activeSourceIndex];
    if (!source) return;

    if (val === "auto") {
      if (state.hls && state.loadedStreamUrl === source.stream) {
        state.hls.currentLevel = -1;
        showOsd("Quality: Auto");
      } else {
        state.pendingSeekTime = dom.video.currentTime || 0;
        state.pendingResumePlay = !dom.video.paused;
        loadActiveSourcePlayback(source.stream);
      }
      return;
    }

    if (val.startsWith("hls:") && state.hls) {
      const levelIdx = Number(val.split(":")[1]);
      state.hls.currentLevel = levelIdx;
      const lvl = state.hls.levels[levelIdx];
      showOsd(`Quality: ${lvl?.height ? `${lvl.height}p` : "Manual"}`);
      return;
    }

    if (val.startsWith("variant:")) {
      const vIdx = Number(val.split(":")[1]);
      const variant = source.variants?.[vIdx];
      if (!variant) return;

      // If hls.js already parsed matching height level, switch seamlessly without reload
      if (state.hls && Array.isArray(state.hls.levels) && variant.height) {
        const matchLevel = state.hls.levels.findIndex((l) => l.height === variant.height);
        if (matchLevel >= 0) {
          state.hls.currentLevel = matchLevel;
          showOsd(`Quality: ${variant.label}`);
          return;
        }
      }

      state.pendingSeekTime = dom.video.currentTime || 0;
      state.pendingResumePlay = !dom.video.paused;
      showOsd(`Quality: ${variant.label}`);
      loadActiveSourcePlayback(variant.stream);
      return;
    }

    if (val.startsWith("source:")) {
      const sIdx = Number(val.split(":")[1]);
      state.activeSourceIndex = sIdx;
      state.pendingSeekTime = dom.video.currentTime || 0;
      state.pendingResumePlay = !dom.video.paused;
      loadActiveSourcePlayback();
    }
  });

  dom.subtitleSelect.addEventListener("change", () => {
    activateSubtitleTrack(Number(dom.subtitleSelect.value));
  });

  dom.subtitleUpload.addEventListener("change", async () => {
    const file = dom.subtitleUpload.files?.[0];
    if (!file) return;
    try {
      const rawText = await file.text();
      const vttText = srtToVtt(rawText);
      const blobUrl = URL.createObjectURL(new Blob([vttText], { type: "text/vtt;charset=utf-8" }));
      state.blobUrls.push(blobUrl);

      const newIdx = state.subtitles.length;
      state.subtitles.push({
        id: `local:${Date.now()}`,
        lang: "und",
        label: `Local: ${file.name}`,
        url: blobUrl,
        isLocal: true,
      });
      renderSubtitleOptions();
      await activateSubtitleTrack(newIdx);
      showOsd(`Loaded ${file.name}`);
    } catch {
      showOsd("Could not parse subtitle file");
    } finally {
      dom.subtitleUpload.value = "";
    }
  });

  dom.seasonSelect.addEventListener("change", () => {
    const chosenSeason = Number(dom.seasonSelect.value);
    if (Number.isFinite(chosenSeason)) {
      loadSeasonEpisodes(chosenSeason);
    }
  });

  dom.nextEpisodeBtn.addEventListener("click", () => {
    const next = findNextEpisodeTarget();
    if (next) switchEpisode(next.season, next.episode);
  });
}

function bindKeyboardShortcuts() {
  document.addEventListener("keydown", (e) => {
    const target = e.target;
    if (
      target instanceof HTMLElement &&
      (target.matches("input, textarea, select") || target.isContentEditable)
    ) {
      return;
    }
    if (document.querySelector("dialog[open]")) return;

    const key = e.key.toLowerCase();

    if (e.code === "Space" || key === "k") {
      // Allow native Space activation when user focused an interactive button/link outside player surface
      if (e.code === "Space" && target instanceof HTMLElement && target.closest("button, a")) {
        if (!target.closest("#player-shell")) return;
      }
      e.preventDefault();
      togglePlayPause();
      revealControls();
    } else if (key === "f") {
      e.preventDefault();
      toggleFullscreen();
    } else if (key === "m") {
      e.preventDefault();
      toggleMute();
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      seekBy(-10);
      revealControls();
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      seekBy(10);
      revealControls();
    } else if (key === "c") {
      e.preventDefault();
      dom.ccToggleBtn.click();
    }
  });
}

/* ---------- Player Helper Actions ---------- */

function togglePlayPause() {
  if (dom.video.paused || dom.video.ended) {
    dom.video.play().catch(() => {});
  } else {
    dom.video.pause();
  }
}

function seekBy(seconds) {
  if (!Number.isFinite(dom.video.duration)) return;
  const next = Math.min(Math.max(0, dom.video.currentTime + seconds), dom.video.duration);
  dom.video.currentTime = next;
  showOsd(seconds > 0 ? `+${seconds}s` : `${seconds}s`);
}

function toggleMute() {
  dom.video.muted = !dom.video.muted;
  showOsd(dom.video.muted ? "Muted" : "Unmuted");
}

async function toggleFullscreen() {
  try {
    if (document.fullscreenElement) {
      await document.exitFullscreen();
    } else {
      await dom.playerShell.requestFullscreen();
    }
  } catch {
    // Fallback for iOS Safari native video fullscreen
    if (typeof dom.video.webkitEnterFullscreen === "function") {
      dom.video.webkitEnterFullscreen();
    }
  }
}

function updatePlayStateUi() {
  const paused = dom.video.paused || dom.video.ended;
  dom.playPauseBtn.replaceChildren(svgIcon(paused ? "play" : "pause", { size: 18 }));
  dom.playPauseBtn.setAttribute("aria-label", paused ? "Play" : "Pause");
}

function updateVolumeUi() {
  const muted = dom.video.muted || dom.video.volume === 0;
  dom.muteBtn.replaceChildren(svgIcon(muted ? "mute" : "volume", { size: 18 }));
  dom.muteBtn.setAttribute("aria-label", muted ? "Unmute audio" : "Mute audio");
  dom.volumeSlider.value = muted ? "0" : String(dom.video.volume);
}

function updateFullscreenUi() {
  const isFs = Boolean(document.fullscreenElement);
  dom.fullscreenBtn.replaceChildren(svgIcon(isFs ? "exit-fullscreen" : "fullscreen", { size: 17 }));
  dom.fullscreenBtn.setAttribute("aria-label", isFs ? "Exit fullscreen" : "Enter fullscreen");
}

function updateTimeAndSeekUi() {
  const duration = Number.isFinite(dom.video.duration) ? dom.video.duration : 0;
  const current = Number.isFinite(dom.video.currentTime) ? dom.video.currentTime : 0;
  const pct = duration > 0 ? (current / duration) * 100 : 0;

  dom.seekSlider.value = String(pct);
  dom.seekSlider.style.setProperty("--seek-progress", `${pct}%`);
  dom.timeDisplay.textContent = `${formatDurationClock(current)} / ${formatDurationClock(duration)}`;
}

function updateBufferedBar() {
  const duration = Number.isFinite(dom.video.duration) ? dom.video.duration : 0;
  if (duration <= 0 || dom.video.buffered.length === 0) return;
  const bufferedEnd = dom.video.buffered.end(dom.video.buffered.length - 1);
  const pct = Math.min(100, (bufferedEnd / duration) * 100);
  dom.seekSlider.style.setProperty("--seek-buffered", `${pct}%`);
}

function revealControls() {
  dom.playerShell.classList.remove("is-controls-hidden");
  scheduleControlsAutoHide();
}

function scheduleControlsAutoHide() {
  window.clearTimeout(state.controlsTimer);
  if (dom.video.paused || dom.video.ended || !dom.loadingOverlay.hidden || !dom.errorOverlay.hidden) {
    return;
  }
  state.controlsTimer = window.setTimeout(() => {
    if (!dom.video.paused && !dom.controlsBar.matches(":hover, :focus-within")) {
      dom.playerShell.classList.add("is-controls-hidden");
    }
  }, 3000);
}

function showOsd(message) {
  dom.osdToast.textContent = message;
  dom.osdToast.classList.add("is-visible");
  window.clearTimeout(state.osdTimer);
  state.osdTimer = window.setTimeout(() => {
    dom.osdToast.classList.remove("is-visible");
  }, 1100);
}

function showLoading(message) {
  dom.loadingText.textContent = message || "Loading...";
  dom.loadingOverlay.hidden = false;
  dom.playerShell.classList.remove("is-controls-hidden");
}

function hideLoading() {
  dom.loadingOverlay.hidden = true;
}

function showError(message, servers = []) {
  dom.errorText.textContent = message;
  if (servers.length > 0) {
    renderServerPills(servers, state.activeServer);
  }
  dom.errorOverlay.hidden = false;
  dom.playerShell.classList.remove("is-controls-hidden");
}

function hideError() {
  dom.errorOverlay.hidden = true;
}

function showFatalPageError(message) {
  hideLoading();
  showError(message);
  dom.watchTitle.textContent = "Invalid Title";
  dom.watchOverview.textContent = message;
}

function persistProgress(force = false) {
  const now = Date.now();
  if (!force && now - state.lastSavedAt < 5000) return;

  const current = dom.video.currentTime;
  const duration = dom.video.duration;
  if (!Number.isFinite(current) || current < 2 || !Number.isFinite(duration) || duration <= 0) {
    return;
  }

  state.lastSavedAt = now;
  const details = state.details;
  const date = details?.release_date || details?.first_air_date || "";
  const ep =
    state.type === "tv"
      ? state.seasonData?.episodes?.find((e) => Number(e.episode_number) === state.episode)
      : null;

  saveWatchProgress({
    id: Number(state.id),
    type: state.type,
    title: details?.title || details?.name || `Title #${state.id}`,
    poster_path: details?.poster_path || null,
    backdrop_path: details?.backdrop_path || null,
    vote_average: details?.vote_average || 0,
    year: date ? date.slice(0, 4) : "",
    season: state.type === "tv" ? state.season : 1,
    episode: state.type === "tv" ? state.episode : 1,
    episodeTitle: ep?.name || "",
    currentTime: current,
    duration,
  });
}

init();
