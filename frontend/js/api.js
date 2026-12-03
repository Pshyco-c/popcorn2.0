/**
 * Same-origin API client for TMDB proxy (/api/tmdb/*) and stream extraction (/api/extract).
 */

export const TMDB_POSTER_BASE = "https://image.tmdb.org/t/p/w500";
export const TMDB_BACKDROP_BASE = "https://image.tmdb.org/t/p/w1280";

/**
 * Error subclass carrying HTTP status and parsed response payload.
 */
export class ApiError extends Error {
  constructor(message, { status = 0, payload = null, cause } = {}) {
    super(message, cause ? { cause } : undefined);
    this.name = "ApiError";
    this.status = status;
    this.payload = payload;
  }
}

/**
 * Builds a poster image URL (w500) or returns null when absent.
 */
export function posterUrl(path) {
  return path ? `${TMDB_POSTER_BASE}${path}` : null;
}

/**
 * Builds a backdrop/still image URL (w1280) or w500 variant when absent.
 */
export function backdropUrl(path, size = "w1280") {
  if (!path) return null;
  const base = size === "w500" ? TMDB_POSTER_BASE : TMDB_BACKDROP_BASE;
  return `${base}${path}`;
}

/**
 * Combines an optional caller AbortSignal with a timeout AbortSignal.
 */
function buildSignal(userSignal, timeoutMs) {
  const hasTimeout = typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function";
  const hasAny = typeof AbortSignal !== "undefined" && typeof AbortSignal.any === "function";

  if (userSignal && hasTimeout && hasAny) {
    return AbortSignal.any([userSignal, AbortSignal.timeout(timeoutMs)]);
  }
  if (!userSignal && hasTimeout) {
    return AbortSignal.timeout(timeoutMs);
  }
  return userSignal;
}

/**
 * Performs a JSON fetch against same-origin endpoints with timeout & structured error reporting.
 */
export async function fetchJson(url, { signal, timeoutMs = 15000 } = {}) {
  const combinedSignal = buildSignal(signal, timeoutMs);
  let response;

  try {
    response = await fetch(url, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: combinedSignal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "TimeoutError") {
      throw new ApiError("Request timed out. Please try again.", { status: 408, cause: err });
    }
    if (err instanceof DOMException && err.name === "AbortError") {
      throw err;
    }
    throw new ApiError("Network error while reaching the server.", { cause: err });
  }

  let payload = null;
  const text = await response.text();
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }

  if (!response.ok) {
    const msg =
      payload?.error ||
      payload?.status_message ||
      `Server responded with HTTP ${response.status}`;
    throw new ApiError(msg, { status: response.status, payload });
  }

  if (payload === null) {
    throw new ApiError("Invalid JSON response from server.", { status: response.status });
  }

  return payload;
}

/**
 * Normalizes a TMDB movie or TV item into a consistent shape.
 */
export function normalizeMediaItem(raw, fallbackType = null) {
  if (!raw || typeof raw !== "object") return null;
  const mediaType = raw.media_type || fallbackType || (raw.first_air_date ? "tv" : "movie");
  if (mediaType !== "movie" && mediaType !== "tv") return null;

  const title = raw.title || raw.name || raw.original_title || raw.original_name || "Untitled";
  const date = raw.release_date || raw.first_air_date || "";
  const year = date ? date.slice(0, 4) : "";

  return {
    id: raw.id,
    type: mediaType,
    title,
    overview: raw.overview || "",
    poster_path: raw.poster_path || null,
    backdrop_path: raw.backdrop_path || null,
    vote_average: typeof raw.vote_average === "number" ? raw.vote_average : 0,
    genre_ids: Array.isArray(raw.genre_ids)
      ? raw.genre_ids
      : Array.isArray(raw.genres)
        ? raw.genres.map((g) => g.id)
        : [],
    genres: Array.isArray(raw.genres) ? raw.genres : [],
    release_date: date,
    year,
    runtime: raw.runtime || (Array.isArray(raw.episode_run_time) ? raw.episode_run_time[0] : null),
    number_of_seasons: raw.number_of_seasons || null,
    popularity: raw.popularity || 0,
  };
}

/* ---------- TMDB Endpoints (/api/tmdb/*) ---------- */

export async function getTrendingAll(page = 1, signal) {
  const qs = new URLSearchParams({ page: String(page) });
  const data = await fetchJson(`/api/tmdb/trending/all/week?${qs}`, { signal });
  return {
    ...data,
    results: (data.results || []).map((item) => normalizeMediaItem(item)).filter(Boolean),
  };
}

export async function getPopularMovies(page = 1, signal) {
  const qs = new URLSearchParams({ page: String(page) });
  const data = await fetchJson(`/api/tmdb/movie/popular?${qs}`, { signal });
  return {
    ...data,
    results: (data.results || []).map((item) => normalizeMediaItem(item, "movie")).filter(Boolean),
  };
}

export async function getTopRatedMovies(page = 1, signal) {
  const qs = new URLSearchParams({ page: String(page) });
  const data = await fetchJson(`/api/tmdb/movie/top_rated?${qs}`, { signal });
  return {
    ...data,
    results: (data.results || []).map((item) => normalizeMediaItem(item, "movie")).filter(Boolean),
  };
}

export async function getPopularTv(page = 1, signal) {
  const qs = new URLSearchParams({ page: String(page) });
  const data = await fetchJson(`/api/tmdb/tv/popular?${qs}`, { signal });
  return {
    ...data,
    results: (data.results || []).map((item) => normalizeMediaItem(item, "tv")).filter(Boolean),
  };
}

export async function discoverMedia(type = "movie", { page = 1, genreId = "", sortBy = "popularity.desc" } = {}, signal) {
  const endpoint = type === "tv" ? "discover/tv" : "discover/movie";
  const qs = new URLSearchParams({
    page: String(page),
    sort_by: sortBy,
    include_adult: "false",
  });
  if (sortBy === "vote_average.desc") {
    qs.set("vote_count.gte", "200");
  }
  if (genreId) {
    qs.set("with_genres", String(genreId));
  }
  const data = await fetchJson(`/api/tmdb/${endpoint}?${qs}`, { signal });
  return {
    ...data,
    results: (data.results || []).map((item) => normalizeMediaItem(item, type)).filter(Boolean),
  };
}

export async function getGenres(type = "movie", signal) {
  const kind = type === "tv" ? "tv" : "movie";
  const data = await fetchJson(`/api/tmdb/genre/${kind}/list`, { signal });
  return Array.isArray(data.genres) ? data.genres : [];
}

export async function searchMulti(query, page = 1, signal) {
  const qs = new URLSearchParams({
    query: query.trim(),
    page: String(page),
    include_adult: "false",
  });
  const data = await fetchJson(`/api/tmdb/search/multi?${qs}`, { signal });
  return {
    ...data,
    results: (data.results || []).map((item) => normalizeMediaItem(item)).filter(Boolean),
  };
}

export async function getMediaDetails(type, id, signal) {
  const kind = type === "tv" ? "tv" : "movie";
  const qs = new URLSearchParams({
    append_to_response: "credits,videos,recommendations",
  });
  return fetchJson(`/api/tmdb/${kind}/${encodeURIComponent(id)}?${qs}`, { signal });
}

export async function getTvSeason(id, seasonNumber, signal) {
  return fetchJson(
    `/api/tmdb/tv/${encodeURIComponent(id)}/season/${encodeURIComponent(seasonNumber)}`,
    { signal }
  );
}

/* ---------- Stream Extraction (/api/extract) ---------- */

export async function extractStream(
  { type, id, season = 1, episode = 1, server = "", nocache = false },
  signal
) {
  const qs = new URLSearchParams({
    type: type === "tv" ? "tv" : "movie",
    id: String(id),
  });

  if (type === "tv") {
    qs.set("season", String(season));
    qs.set("episode", String(episode));
  }
  if (server) {
    qs.set("server", server);
  }
  if (nocache) {
    qs.set("nocache", "1");
  }

  const data = await fetchJson(`/api/extract?${qs}`, { signal, timeoutMs: 25000 });
  if (!data?.ok || !Array.isArray(data.sources) || data.sources.length === 0) {
    throw new ApiError(data?.error || "No playable stream sources returned.", {
      status: 502,
      payload: data,
    });
  }
  return data;
}
