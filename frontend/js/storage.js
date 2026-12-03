/**
 * Client-side persistence for Continue Watching progress and player preferences.
 */

const CONTINUE_KEY = "popcorn_continue_watching_v1";
const PREFS_KEY = "popcorn_player_prefs_v1";
const MAX_CONTINUE_ITEMS = 20;

function readJsonStorage(key, fallback) {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

function writeJsonStorage(key, value) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota or private-browsing write errors gracefully
  }
}

/**
 * Returns saved Continue Watching items sorted most-recently watched first.
 */
export function getContinueWatchingList() {
  const raw = readJsonStorage(CONTINUE_KEY, []);
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item) => item && item.id && (item.type === "movie" || item.type === "tv"))
    .toSorted((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

/**
 * Finds saved playback state for a title (or specific TV episode).
 */
export function getSavedWatchEntry(type, id, season = null, episode = null) {
  const numId = Number(id);
  const list = getContinueWatchingList();
  const entry = list.find((item) => item.type === type && Number(item.id) === numId);
  if (!entry) return null;

  if (type === "tv" && season !== null && episode !== null) {
    if (Number(entry.season) !== Number(season) || Number(entry.episode) !== Number(episode)) {
      return null;
    }
  }
  return entry;
}

/**
 * Upserts a watch progress record into localStorage.
 */
export function saveWatchProgress(entry) {
  if (!entry || !entry.id || (entry.type !== "movie" && entry.type !== "tv")) return;

  const currentList = getContinueWatchingList();
  const keyMatch = (item) => item.type === entry.type && Number(item.id) === Number(entry.id);
  const existing = currentList.find(keyMatch);
  const filtered = currentList.filter((item) => !keyMatch(item));

  const nextEntry = {
    ...(existing || {}),
    ...entry,
    id: Number(entry.id),
    currentTime: Math.max(0, Number(entry.currentTime) || 0),
    duration: Math.max(0, Number(entry.duration) || 0),
    updatedAt: Date.now(),
  };

  const updated = [nextEntry, ...filtered].slice(0, MAX_CONTINUE_ITEMS);
  writeJsonStorage(CONTINUE_KEY, updated);
}

/**
 * Removes an entry from Continue Watching.
 */
export function removeContinueWatching(type, id) {
  const numId = Number(id);
  const updated = getContinueWatchingList().filter(
    (item) => !(item.type === type && Number(item.id) === numId)
  );
  writeJsonStorage(CONTINUE_KEY, updated);
  return updated;
}

/**
 * Reads saved player preferences (volume, muted, playbackRate, subtitleLang).
 */
export function getPlayerPrefs() {
  const prefs = readJsonStorage(PREFS_KEY, {});
  return {
    volume: typeof prefs.volume === "number" ? Math.min(1, Math.max(0, prefs.volume)) : 1,
    muted: Boolean(prefs.muted),
    playbackRate: typeof prefs.playbackRate === "number" ? prefs.playbackRate : 1,
    subtitleLang: typeof prefs.subtitleLang === "string" ? prefs.subtitleLang : "",
  };
}

/**
 * Merges and saves player preferences.
 */
export function savePlayerPrefs(partial) {
  const current = getPlayerPrefs();
  writeJsonStorage(PREFS_KEY, { ...current, ...partial });
}
