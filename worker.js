const VIDLY_ORIGIN = "https://vidly.pro";
const VIDLY_REFERER = "https://vidly.pro/";
const EXTRACT_CACHE_TTL = 1200; // 20 minutes
const TMDB_CACHE_TTL = 1800; // 30 minutes
const DEFAULT_SERVER_IDS = [
  "singularity",
  "prism",
  "zephyr",
  "comet",
  "nimbus",
  "flux",
  "citadel",
  "ember",
];

const DEFAULT_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const SAFE_MEDIA_EXACT = new Set([
  "application/octet-stream",
  "application/mp4",
  "application/vnd.apple.mpegurl",
  "application/x-mpegurl",
  "image/png",
  "image/jpeg",
  "image/webp",
  "text/vtt",
]);

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const cors = buildCorsHeaders(request, env);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors });
    }

    try {
      if (url.pathname === "/health" || url.pathname === "/api/health") {
        const extractorUrl = (env.EXTRACTOR_URL || "").trim().replace(/\/+$/, "");
        const relaySecret = (env.RELAY_SECRET || "").trim();
        return jsonResponse(
          {
            ok: true,
            provider: "vidly",
            runtime: "cloudflare-worker",
            secretConfigured: Boolean(env.PROXY_SECRET && env.PROXY_SECRET.length >= 16),
            tmdbConfigured: Boolean(env.TMDB_API_KEY),
            vidlySecretConfigured: Boolean(env.VIDLY_SECRET && env.VIDLY_SECRET.trim().length > 0),
            relayConfigured: Boolean(extractorUrl && relaySecret),
          },
          200,
          cors
        );
      }

      if (url.pathname.startsWith("/api/tmdb/")) {
        return await handleTmdbProxy(url, env, ctx, cors);
      }

      if (url.pathname === "/extract" || url.pathname === "/api/extract") {
        return await handleExtract(request, url, env, ctx, cors);
      }

      if (url.pathname === "/media" || url.pathname === "/api/media") {
        return await handleMedia(request, url, env, cors);
      }

      // Serve static frontend files from ./frontend via Cloudflare ASSETS
      if (env.ASSETS) {
        return await env.ASSETS.fetch(request);
      }

      return jsonResponse({ ok: false, error: "Not found" }, 404, cors);
    } catch (err) {
      return jsonResponse(
        { ok: false, error: err?.message || "Internal worker error" },
        500,
        cors
      );
    }
  },
};

function buildCorsHeaders(request, env) {
  const allowed = (env.ALLOWED_ORIGIN || "*").trim();
  const reqOrigin = request.headers.get("Origin") || "*";
  const originHeader = allowed === "*" ? "*" : reqOrigin === allowed ? allowed : allowed;

  return {
    "Access-Control-Allow-Origin": originHeader,
    "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
    "Access-Control-Allow-Headers": "Range, Content-Type",
    "Access-Control-Expose-Headers": "Content-Length, Content-Range, Accept-Ranges, Content-Type",
    "Access-Control-Max-Age": "86400",
  };
}

function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...extraHeaders,
    },
  });
}

// ---------- TMDB Secure Proxy (/api/tmdb/*) ----------
async function handleTmdbProxy(url, env, ctx, cors) {
  const apiKey = (env.TMDB_API_KEY || "").trim();
  if (!apiKey) {
    return jsonResponse({ ok: false, error: "TMDB_API_KEY is not configured in Worker Secrets" }, 500, cors);
  }

  const tmdbPath = url.pathname.replace(/^\/api\/tmdb/, "");
  if (!/^\/[a-zA-Z0-9_/-]+$/.test(tmdbPath)) {
    return jsonResponse({ ok: false, error: "Invalid TMDB path" }, 400, cors);
  }

  const upstreamUrl = new URL(`https://api.themoviedb.org/3${tmdbPath}`);
  url.searchParams.forEach((val, key) => {
    if (key !== "api_key") upstreamUrl.searchParams.set(key, val);
  });
  upstreamUrl.searchParams.set("api_key", apiKey);

  const cache = caches.default;
  const cacheKey = new Request(`${url.origin}/__cache/tmdb${tmdbPath}?${upstreamUrl.searchParams.toString()}`);
  const cached = await cache.match(cacheKey);
  if (cached) {
    return new Response(await cached.text(), {
      status: 200,
      headers: { "Content-Type": "application/json; charset=utf-8", "X-Cache": "HIT", ...cors },
    });
  }

  const resp = await fetch(upstreamUrl.toString(), {
    headers: { "User-Agent": DEFAULT_UA, Accept: "application/json" },
  });
  const body = await resp.text();

  if (resp.ok) {
    ctx.waitUntil(
      cache.put(
        cacheKey,
        new Response(body, {
          status: 200,
          headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": `public, max-age=${TMDB_CACHE_TTL}`,
          },
        })
      )
    );
  }

  return new Response(body, {
    status: resp.status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...cors },
  });
}

// ---------- URL & Safety Helpers ----------
function parseTargetParams(url) {
  const typeParam = (url.searchParams.get("type") || "").trim().toLowerCase();
  const idParam = (url.searchParams.get("id") || "").trim();

  if ((typeParam === "movie" || typeParam === "tv") && /^\d+$/.test(idParam)) {
    const season = Math.max(1, parseInt(url.searchParams.get("season") || "1", 10) || 1);
    const episode = Math.max(1, parseInt(url.searchParams.get("episode") || "1", 10) || 1);
    return { type: typeParam, id: idParam, season: String(season), episode: String(episode) };
  }

  const raw = (url.searchParams.get("url") || "").trim();
  if (!raw) throw new Error("Provide ?type=movie&id=<tmdb_id> or ?url=<id_or_link>");
  if (/^\d+$/.test(raw)) return { type: "movie", id: raw, season: "1", episode: "1" };

  const parsed = new URL(raw.includes("://") ? raw : `https://${raw}`);
  const parts = parsed.pathname.split("/").filter(Boolean);
  for (let i = 0; i < parts.length; i++) {
    const seg = parts[i].toLowerCase();
    if (seg === "movie" && /^\d+$/.test(parts[i + 1] || "")) {
      return { type: "movie", id: parts[i + 1], season: "1", episode: "1" };
    }
    if (seg === "tv" && /^\d+$/.test(parts[i + 1] || "")) {
      const s = /^\d+$/.test(parts[i + 2] || "") ? parts[i + 2] : "1";
      const e = /^\d+$/.test(parts[i + 3] || "") ? parts[i + 3] : "1";
      return { type: "tv", id: parts[i + 1], season: s, episode: e };
    }
  }
  throw new Error("Unsupported format. Use ?type=movie&id=1010581 or ?type=tv&id=1399&season=1&episode=1");
}

function isSafePublicHttpUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== "http:" && u.protocol !== "https:") return false;
    const host = u.hostname.toLowerCase();
    if (!host || host === "localhost" || host.endsWith(".local")) return false;
    if (/^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(host)) return false;
    if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) return false;
    if (host === "[::1]" || host.startsWith("[fc") || host.startsWith("[fd")) return false;
    return true;
  } catch {
    return false;
  }
}

function safeMediaContentType(rawCt) {
  const base = (rawCt || "").split(";")[0].trim().toLowerCase();
  if (base.startsWith("video/") || base.startsWith("audio/") || SAFE_MEDIA_EXACT.has(base)) {
    return base;
  }
  return "application/octet-stream";
}

// ---------- Vidly.pro Decryption (FNV-1a + sfc32) ----------
function decryptVidlyPayload(sealed, env) {
  const vidlySecret = (env?.VIDLY_SECRET || "").trim();
  if (!vidlySecret) {
    throw new Error("VIDLY_SECRET is not configured in Worker Secrets");
  }

  if (typeof sealed !== "string" || !sealed.startsWith("v1.")) {
    throw new Error("Invalid vidly payload prefix");
  }

  const b64 = sealed.slice(3).replace(/-/g, "+").replace(/_/g, "/");
  const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
  const bin = atob(padded);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  if (bytes.length < 12) throw new Error("Truncated vidly payload");

  const nonce = bytes.subarray(0, 12);
  const cipher = bytes.slice(12);

  const state = [];
  for (let i = 0; i < 4; i++) {
    let h = (0x811c9dc5 ^ Math.imul(0x9e3779b9, i)) >>> 0;
    for (let j = 0; j < vidlySecret.length; j++) {
      h = Math.imul(h ^ vidlySecret.charCodeAt(j), 0x01000193) >>> 0;
    }
    for (let j = 0; j < nonce.length; j++) {
      h = Math.imul(h ^ nonce[j], 0x01000193) >>> 0;
    }
    state.push(h);
  }

  let [n0, n1, n2, n3] = state;
  let r = 0;
  for (let i = 0; i < cipher.length; i++) {
    if ((i & 3) === 0) {
      n2 >>>= 0;
      n3 >>>= 0;
      let e = ((n0 >>>= 0) + (n1 >>>= 0)) | 0;
      n0 = n1 ^ (n1 >>> 9);
      n1 = (n2 + (n2 << 3)) | 0;
      n2 = (((n2 << 21) | (n2 >>> 11)) + (e = (e + (n3 = (n3 + 1) | 0)) | 0)) | 0;
      r = e >>> 0;
    }
    cipher[i] ^= (r >>> ((i & 3) * 8)) & 255;
  }

  return JSON.parse(new TextDecoder().decode(cipher));
}

// ---------- AES-256-GCM Token Helpers ----------
async function getCryptoKey(env) {
  const secret = (env.PROXY_SECRET || "").trim();
  if (secret.length < 16) {
    throw new Error("PROXY_SECRET must be configured (at least 16 chars) in Worker Secrets");
  }
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret));
  return crypto.subtle.importKey("raw", digest, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

async function encryptToken(payload, env) {
  const key = await getCryptoKey(env);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(JSON.stringify(payload));
  const encrypted = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, encoded));

  const combined = new Uint8Array(iv.length + encrypted.length);
  combined.set(iv, 0);
  combined.set(encrypted, iv.length);

  let binary = "";
  for (let i = 0; i < combined.length; i++) binary += String.fromCharCode(combined[i]);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function decryptToken(token, env) {
  const key = await getCryptoKey(env);
  const b64 = token.replace(/-/g, "+").replace(/_/g, "/");
  const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
  const binary = atob(padded);
  if (binary.length < 28) throw new Error("Malformed token");

  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);

  const iv = bytes.subarray(0, 12);
  const ciphertext = bytes.subarray(12);
  const decrypted = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ciphertext);
  const data = JSON.parse(new TextDecoder().decode(decrypted));

  if (Math.floor(Date.now() / 1000) > (data.e || 0)) {
    throw new Error("Stream token expired");
  }
  return data;
}

// ---------- Stream Probing & Master M3U8 Parsing ----------
async function readProbeBody(resp, isBinaryCandidate) {
  if (!resp.body) {
    return {
      kind: isBinaryCandidate ? "mp4" : "unknown",
      playlistText: null,
      truncated: false,
    };
  }

  const reader = resp.body.getReader();
  const chunks = [];
  let totalBytes = 0;
  let headChecked = false;
  let isHls = false;
  const MAX_PROBE_BYTES = 512 * 1024;
  const decoder = new TextDecoder();

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;

      chunks.push(value);
      totalBytes += value.byteLength;

      if (!headChecked) {
        const preview = decoder.decode(concatChunks(chunks, 256)).trimStart();
        if (preview.length >= 7 || totalBytes >= 256) {
          headChecked = true;
          isHls = preview.startsWith("#EXTM3U");

          if (!isHls) {
            await reader.cancel().catch(() => {});
            return {
              kind: isBinaryCandidate ? "mp4" : "unknown",
              playlistText: null,
              truncated: false,
            };
          }
        }
      }

      if (totalBytes >= MAX_PROBE_BYTES) {
        await reader.cancel().catch(() => {});
        break;
      }
    }
  } catch {
    await reader.cancel().catch(() => {});
    return { kind: "unknown", playlistText: null, truncated: false };
  }

  if (totalBytes === 0) {
    return {
      kind: isBinaryCandidate ? "mp4" : "unknown",
      playlistText: null,
      truncated: false,
    };
  }

  const text = decoder.decode(concatChunks(chunks, totalBytes));
  if (text.trimStart().startsWith("#EXTM3U")) {
    const contentRange = resp.headers.get("Content-Range") || "";
    const rangeMatch = contentRange.match(/bytes\s+\d+-(\d+)\/(\d+|\*)/i);
    const truncated =
      resp.status === 206 &&
      Boolean(
        rangeMatch &&
          (rangeMatch[2] === "*" ? totalBytes >= 2048 : parseInt(rangeMatch[2], 10) > totalBytes)
      );
    return { kind: "hls", playlistText: text, truncated };
  }

  return {
    kind: isBinaryCandidate ? "mp4" : "unknown",
    playlistText: null,
    truncated: false,
  };
}

function concatChunks(chunks, limit) {
  const total = Math.min(
    limit,
    chunks.reduce((sum, c) => sum + c.byteLength, 0)
  );
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    if (offset >= total) break;
    const slice = chunk.subarray(0, total - offset);
    out.set(slice, offset);
    offset += slice.byteLength;
  }
  return out;
}

function extractCustomHeaders(rawHeaders) {
  const out = {};
  if (!rawHeaders || typeof rawHeaders !== "object" || Array.isArray(rawHeaders)) {
    return out;
  }
  for (const [k, v] of Object.entries(rawHeaders)) {
    if (typeof k === "string" && typeof v === "string" && k.trim()) {
      const key = k.trim().toLowerCase() === "referer" ? "Referer" : k.trim();
      out[key] = v;
    }
  }
  return out;
}

function buildFallbackServerIds(servers, alreadyTriedId = "") {
  const triedLower = String(alreadyTriedId || "").trim().toLowerCase();
  const seen = new Set();
  const ordered = [];

  for (const srv of Array.isArray(servers) ? servers : []) {
    const id = (srv?.id || "").trim();
    const lower = id.toLowerCase();
    if (!id || lower === triedLower || seen.has(lower)) continue;
    seen.add(lower);
    ordered.push(id);
  }

  for (const id of DEFAULT_SERVER_IDS) {
    const lower = id.toLowerCase();
    if (lower === triedLower || seen.has(lower)) continue;
    seen.add(lower);
    ordered.push(id);
  }

  return ordered;
}

async function inspectProbeResponse(resp, fallbackUrl, fetchFullPlaylist, viaRelay, headers) {
  const rawFinalUrl = (viaRelay ? resp.headers.get("X-Final-Url") : "") || (!viaRelay ? resp.url : "") || fallbackUrl;
  let finalUrl = fallbackUrl;
  try {
    finalUrl = new URL(rawFinalUrl, fallbackUrl).toString();
  } catch {
    finalUrl = fallbackUrl;
  }

  const ct = (resp.headers.get("Content-Type") || "").toLowerCase();
  const pathname = new URL(finalUrl).pathname.toLowerCase();
  const isBinaryCandidate =
    ct.includes("video/") ||
    ct.includes("application/octet-stream") ||
    ct.includes("binary/octet-stream") ||
    /\.(mp4|mkv|webm)$/i.test(pathname);

  const inspected = await readProbeBody(resp, isBinaryCandidate);

  if (inspected.kind === "hls") {
    let playlistText = inspected.playlistText;
    if (inspected.truncated && typeof fetchFullPlaylist === "function") {
      try {
        const fullResp = await fetchFullPlaylist();
        if (fullResp.ok) {
          const fullText = await fullResp.text();
          if (fullText.trimStart().startsWith("#EXTM3U")) {
            playlistText = fullText;
          }
        } else {
          await fullResp.body?.cancel();
        }
      } catch {
        // Keep initial prefix playlist if full re-fetch fails
      }
    }
    return {
      ok: true,
      status: resp.status,
      headers,
      viaRelay,
      media: "hls",
      playlistText,
      baseUrl: finalUrl,
    };
  }

  if (inspected.kind === "mp4") {
    return {
      ok: true,
      status: resp.status,
      headers,
      viaRelay,
      media: "mp4",
      playlistText: null,
      baseUrl: finalUrl,
    };
  }

  return null;
}

async function probeStream(streamObj, env) {
  const streamUrl = typeof streamObj === "string" ? streamObj : streamObj?.url;
  const customHeaders = extractCustomHeaders(
    typeof streamObj === "object" && streamObj ? streamObj.headers : null
  );
  const mergedHeaders = { Referer: VIDLY_REFERER, ...customHeaders };
  let lastStatus = 0;

  // Call 1: Direct Worker edge fetch
  try {
    const resp = await fetch(streamUrl, {
      headers: {
        "User-Agent": DEFAULT_UA,
        Accept: "*/*",
        ...mergedHeaders,
        Range: "bytes=0-2047",
      },
      redirect: "follow",
    });
    lastStatus = resp.status;

    if (resp.ok || resp.status === 206) {
      const result = await inspectProbeResponse(
        resp,
        streamUrl,
        () =>
          fetch(streamUrl, {
            headers: { "User-Agent": DEFAULT_UA, Accept: "*/*", ...mergedHeaders },
            redirect: "follow",
          }),
        false,
        mergedHeaders
      );
      if (result) return result;
    } else {
      await resp.body?.cancel();
    }
  } catch {
    // Fall through to relay fallback
  }

  // Call 2: Relay Media Fallback when direct Worker fetch fails
  const extractorUrl = (env?.EXTRACTOR_URL || "").trim().replace(/\/+$/, "");
  const relaySecret = (env?.RELAY_SECRET || "").trim();

  if (extractorUrl && relaySecret) {
    const proxyEndpoint = `${extractorUrl}/proxy?url=${encodeURIComponent(streamUrl)}`;
    const relayHeaders = {
      "X-Relay-Secret": relaySecret,
      "X-Upstream-Headers": JSON.stringify(mergedHeaders),
    };
    try {
      const relayResp = await fetch(proxyEndpoint, {
        headers: { ...relayHeaders, Range: "bytes=0-2047" },
        redirect: "follow",
      });
      lastStatus = relayResp.status;

      if (relayResp.ok || relayResp.status === 206) {
        const result = await inspectProbeResponse(
          relayResp,
          streamUrl,
          () =>
            fetch(proxyEndpoint, {
              headers: relayHeaders,
              redirect: "follow",
            }),
          true,
          mergedHeaders
        );
        if (result) return result;
      } else {
        await relayResp.body?.cancel();
      }
    } catch {
      // Keep lastStatus from prior attempt
    }
  }

  return { ok: false, status: lastStatus };
}

async function parseMasterVariants(text, masterUrl, headers, viaRelay, exp, env) {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const variants = [];
  const seen = new Set();

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.toUpperCase().startsWith("#EXT-X-STREAM-INF:")) continue;

    const resMatch = line.match(/RESOLUTION=(\d+)x(\d+)/i);
    const bwMatch = line.match(/BANDWIDTH=(\d+)/i);
    const width = resMatch ? parseInt(resMatch[1], 10) : 0;
    const height = resMatch ? parseInt(resMatch[2], 10) : 0;
    const bandwidth = bwMatch ? parseInt(bwMatch[1], 10) : 0;

    let nextUri = "";
    for (let j = i + 1; j < lines.length; j++) {
      if (!lines[j].startsWith("#")) {
        nextUri = lines[j];
        i = j;
        break;
      }
    }

    if (nextUri) {
      const fullUrl = new URL(nextUri, masterUrl).toString();
      if (isSafePublicHttpUrl(fullUrl) && !seen.has(fullUrl)) {
        seen.add(fullUrl);
        const label = height ? `${height}p` : bandwidth ? `${Math.round(bandwidth / 1000)} kbps` : "Stream";
        const tok = await encryptToken(
          { u: fullUrl, h: headers, r: viaRelay ? 1 : 0, e: exp },
          env
        );
        variants.push({ label, width, height, bandwidth, stream: `/api/media?t=${tok}` });
      }
    }
  }

  variants.sort((a, b) => b.height - a.height || b.bandwidth - a.bandwidth);
  return variants;
}

async function formatPlayableSources(rawStreams, exp, env) {
  const playable = [];
  const probeStatuses = [];
  const streamsToProbe = Array.isArray(rawStreams) ? rawStreams.slice(0, 2) : [];

  for (let i = 0; i < streamsToProbe.length; i++) {
    const src = streamsToProbe[i];
    if (!src || typeof src.url !== "string" || !isSafePublicHttpUrl(src.url)) {
      probeStatuses.push("invalid_url");
      continue;
    }

    const probe = await probeStream(src, env);
    probeStatuses.push(probe.ok ? probe.status || 200 : probe.status ?? 0);
    if (!probe.ok) continue;

    const viaRelay = Boolean(probe.viaRelay);
    const tok = await encryptToken(
      { u: src.url, h: probe.headers, r: viaRelay ? 1 : 0, e: exp },
      env
    );
    const variants =
      probe.media === "hls" && probe.playlistText
        ? await parseMasterVariants(
            probe.playlistText,
            probe.baseUrl,
            probe.headers,
            viaRelay,
            exp,
            env
          )
        : [];

    const subtitles = [];
    if (Array.isArray(src.subtitles)) {
      for (const sub of src.subtitles) {
        if (!sub || typeof sub.url !== "string" || !isSafePublicHttpUrl(sub.url)) continue;
        const subTok = await encryptToken({ u: sub.url, h: probe.headers, e: exp }, env);
        subtitles.push({
          lang: sub.lang || "und",
          label: sub.label || sub.lang || "Subtitles",
          url: `/api/media?t=${subTok}`,
        });
      }
    }

    let label = src.quality || src.label || `Source ${i + 1}`;
    if (src.language) label = `${label} (${src.language})`;

    playable.push({
      quality: label,
      language: src.language || "",
      media: probe.media,
      stream: `/api/media?t=${tok}`,
      variants,
      subtitles,
    });
  }

  return { playable, probeStatuses };
}

// ---------- /api/extract Route ----------
async function handleExtract(request, url, env, ctx, cors) {
  let target;
  try {
    target = parseTargetParams(url);
  } catch (err) {
    return jsonResponse({ ok: false, error: err.message }, 400, cors);
  }

  const preferredServer = (url.searchParams.get("server") || "").trim().toLowerCase();
  const bypassCache = url.searchParams.get("nocache") === "1";

  const cache = caches.default;
  const cacheKey = new Request(
    `${url.origin}/__cache/extract/${target.type}/${target.id}/${target.season}/${target.episode}/${preferredServer || "auto"}`
  );

  if (!bypassCache) {
    const cached = await cache.match(cacheKey);
    if (cached) {
      return new Response(await cached.text(), {
        status: 200,
        headers: { "Content-Type": "application/json; charset=utf-8", "X-Cache": "HIT", ...cors },
      });
    }
  }

  const extractorUrl = (env.EXTRACTOR_URL || "").trim().replace(/\/+$/, "");
  const relaySecret = (env.RELAY_SECRET || "").trim();
  const exp = Math.floor(Date.now() / 1000) + 3600;

  let servers = [];
  let chosenServer = "";
  let playable = [];
  const diagnostics = [];

  if (extractorUrl) {
    const fetchViaRelay = async (serverId = "") => {
      const relayEndpoint =
        `${extractorUrl}/extract?type=${target.type}&id=${target.id}&season=${target.season}&episode=${target.episode}&server=${encodeURIComponent(serverId)}`;
      try {
        const resp = await fetch(relayEndpoint, {
          headers: {
            Accept: "application/json",
            "X-Relay-Secret": relaySecret,
          },
        });
        let data = null;
        try {
          data = await resp.json();
        } catch {
          data = null;
        }
        if (!resp.ok || !data || typeof data !== "object") {
          return {
            ok: false,
            status: resp.status,
            error: data?.error || `Relay returned HTTP ${resp.status}`,
            servers: Array.isArray(data?.servers) ? data.servers : [],
          };
        }
        return data;
      } catch (err) {
        return {
          ok: false,
          status: 0,
          error: err?.message || "Failed to connect to extraction relay",
          servers: [],
        };
      }
    };

    const firstResult = await fetchViaRelay(preferredServer);
    if (!firstResult?.ok && (preferredServer || !Array.isArray(firstResult?.servers) || firstResult.servers.length === 0)) {
      const errBody = {
        ok: false,
        error: firstResult?.error || "Relay extraction failed",
      };
      if (Array.isArray(firstResult?.servers) && firstResult.servers.length > 0) {
        errBody.servers = firstResult.servers.map((s) => ({ id: s.id, label: s.label || s.id }));
      }
      return jsonResponse(errBody, 502, cors);
    }

    servers = Array.isArray(firstResult.servers) ? firstResult.servers : [];
    const initialServer = (firstResult.server || preferredServer || "").trim();

    if (firstResult?.ok) {
      const initialStreams = Array.isArray(firstResult.streams) ? firstResult.streams : [];
      const firstFormatted = await formatPlayableSources(initialStreams, exp, env);
      diagnostics.push({
        server: initialServer || preferredServer || "default",
        rawCount: initialStreams.length,
        probeStatuses: firstFormatted.probeStatuses,
      });
      playable = firstFormatted.playable;
      if (playable.length > 0) {
        chosenServer = initialServer;
      }
    } else {
      diagnostics.push({
        server: initialServer || "default",
        rawCount: 0,
        probeStatuses: [firstResult?.status ?? "relay_error"],
      });
    }

    if (playable.length === 0 && !preferredServer) {
      const fallbackServerIds = buildFallbackServerIds(servers, initialServer);
      for (const srvId of fallbackServerIds) {
        try {
          const srvResult = await fetchViaRelay(srvId);
          if (!srvResult?.ok) {
            diagnostics.push({
              server: srvId,
              rawCount: 0,
              probeStatuses: [srvResult?.status ?? "relay_error"],
            });
            continue;
          }

          const srvStreams = Array.isArray(srvResult.streams) ? srvResult.streams : [];
          const srvFormatted = await formatPlayableSources(srvStreams, exp, env);
          const resolvedSrvId = (srvResult.server || srvId).trim();
          diagnostics.push({
            server: resolvedSrvId,
            rawCount: srvStreams.length,
            probeStatuses: srvFormatted.probeStatuses,
          });
          playable = srvFormatted.playable;
          if (playable.length > 0) {
            chosenServer = resolvedSrvId;
            break;
          }
        } catch {
          diagnostics.push({
            server: srvId,
            rawCount: 0,
            probeStatuses: ["error"],
          });
          continue;
        }
      }
    }
  } else {
    const pageUrl =
      target.type === "movie"
        ? `${VIDLY_ORIGIN}/movie/${target.id}`
        : `${VIDLY_ORIGIN}/tv/${target.id}/${target.season}/${target.episode}`;

    const pageResp = await fetch(pageUrl, {
      headers: {
        "User-Agent": DEFAULT_UA,
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        Referer: VIDLY_REFERER,
      },
    });

    if (!pageResp.ok) {
      return jsonResponse({ ok: false, error: `Vidly page returned HTTP ${pageResp.status}` }, 502, cors);
    }

    const html = await pageResp.text();
    const sealedMatch = html.match(/\\?"sealed\\?"\s*:\s*\\?"(v1\.[A-Za-z0-9_-]+)\\?"/);
    const tokenMatch = html.match(/\\?"token\\?"\s*:\s*\\?"([a-z0-9]+\.[A-Za-z0-9_-]+)\\?"/);

    if (!sealedMatch) {
      return jsonResponse({ ok: false, error: "Could not locate stream payload on Vidly page" }, 502, cors);
    }

    let initData;
    try {
      initData = decryptVidlyPayload(sealedMatch[1], env);
    } catch (err) {
      return jsonResponse({ ok: false, error: `Decryption failed: ${err.message}` }, 502, cors);
    }

    const token = tokenMatch ? tokenMatch[1] : "";
    const initProvider = ((initData.provider && initData.provider.id) || "default").trim();
    servers = Array.isArray(initData.servers) ? initData.servers : [];

    if (!preferredServer || preferredServer === initProvider.toLowerCase()) {
      const initStreams = Array.isArray(initData.streams) ? initData.streams : [];
      const initFormatted = await formatPlayableSources(initStreams, exp, env);
      diagnostics.push({
        server: initProvider,
        rawCount: initStreams.length,
        probeStatuses: initFormatted.probeStatuses,
      });
      playable = initFormatted.playable;
      if (playable.length > 0) chosenServer = initProvider;
    }

    if (playable.length === 0 && token) {
      const orderedServerIds = preferredServer
        ? servers
            .filter((s) => (s?.id || "").toLowerCase() === preferredServer)
            .map((s) => (s.id || "").trim())
            .filter(Boolean)
        : buildFallbackServerIds(servers, initProvider);

      for (const srvId of orderedServerIds) {
        if (!srvId) continue;

        const qs = new URLSearchParams({
          kind: target.type,
          provider: srvId,
          t: token,
          tmdb: target.id,
        });
        if (target.type === "tv") {
          qs.set("s", target.season);
          qs.set("e", target.episode);
        }

        try {
          const srcResp = await fetch(`${VIDLY_ORIGIN}/api/sources?${qs.toString()}`, {
            headers: { "User-Agent": DEFAULT_UA, Origin: VIDLY_ORIGIN, Referer: VIDLY_REFERER },
          });
          if (!srcResp.ok) {
            diagnostics.push({ server: srvId, rawCount: 0, probeStatuses: [srcResp.status] });
            continue;
          }

          const cipherText = (await srcResp.text()).trim();
          if (!cipherText.startsWith("v1.")) {
            diagnostics.push({ server: srvId, rawCount: 0, probeStatuses: ["invalid_cipher"] });
            continue;
          }

          const srvData = decryptVidlyPayload(cipherText, env);
          const srvStreams = Array.isArray(srvData.streams) ? srvData.streams : [];
          const srvFormatted = await formatPlayableSources(srvStreams, exp, env);
          diagnostics.push({
            server: srvId,
            rawCount: srvStreams.length,
            probeStatuses: srvFormatted.probeStatuses,
          });
          playable = srvFormatted.playable;
          if (playable.length > 0) {
            chosenServer = srvId;
            break;
          }
        } catch {
          diagnostics.push({ server: srvId, rawCount: 0, probeStatuses: ["error"] });
          continue;
        }
      }
    }
  }

  if (playable.length === 0) {
    return jsonResponse(
      {
        ok: false,
        error: "No playable stream found across available Vidly servers",
        servers: servers.map((s) => ({ id: s.id, label: s.label || s.id })),
        diagnostics,
      },
      502,
      cors
    );
  }

  const payload = {
    ok: true,
    provider: "vidly",
    server: chosenServer,
    servers: servers.map((s) => ({ id: s.id, label: s.label || s.id })),
    expiresAt: exp,
    sources: playable,
  };

  const jsonBody = JSON.stringify(payload);
  ctx.waitUntil(
    cache.put(
      cacheKey,
      new Response(jsonBody, {
        status: 200,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": `public, max-age=${EXTRACT_CACHE_TTL}`,
        },
      })
    )
  );

  return new Response(jsonBody, {
    status: 200,
    headers: { "Content-Type": "application/json; charset=utf-8", "X-Cache": "MISS", ...cors },
  });
}

// ---------- M3U8 Rewriter ----------
async function rewriteM3u8(text, baseUrl, headers, viaRelay, exp, env) {
  const lines = text.split(/\r?\n/);
  const out = [];
  const relayFlag = viaRelay ? 1 : 0;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      out.push(line);
      continue;
    }

    if (trimmed.startsWith("#")) {
      if (/uri="/i.test(trimmed)) {
        const matches = [...trimmed.matchAll(/URI="([^"]+)"/gi)];
        let rewrittenLine = line;
        for (const m of matches) {
          const absUrl = new URL(m[1], baseUrl).toString();
          if (isSafePublicHttpUrl(absUrl)) {
            const tok = await encryptToken(
              { u: absUrl, h: headers, r: relayFlag, e: exp },
              env
            );
            rewrittenLine = rewrittenLine.replace(m[0], `URI="/api/media?t=${tok}"`);
          }
        }
        out.push(rewrittenLine);
      } else {
        out.push(line);
      }
      continue;
    }

    const absUrl = new URL(trimmed, baseUrl).toString();
    if (!isSafePublicHttpUrl(absUrl)) continue;
    const tok = await encryptToken({ u: absUrl, h: headers, r: relayFlag, e: exp }, env);
    out.push(`/api/media?t=${tok}`);
  }

  return out.join("\n") + "\n";
}

// ---------- /api/media Stream Proxy Route ----------
async function handleMedia(request, url, env, cors) {
  const token = url.searchParams.get("t") || "";
  if (!token) return new Response("Missing stream token", { status: 400, headers: cors });

  let payload;
  try {
    payload = await decryptToken(token, env);
  } catch (err) {
    return new Response(`Token error: ${err.message}`, { status: 403, headers: cors });
  }

  const targetUrl = payload.u;
  if (!isSafePublicHttpUrl(targetUrl)) {
    return new Response("Blocked destination URL", { status: 403, headers: cors });
  }

  let customHeaders = payload.h || {};
  const exp = payload.e;
  const useRelay = payload.r === 1;
  const rangeHeader = request.headers.get("Range");

  const extractorUrl = (env.EXTRACTOR_URL || "").trim().replace(/\/+$/, "");
  const relaySecret = (env.RELAY_SECRET || "").trim();

  let upstream;
  if (useRelay) {
    if (!extractorUrl || !relaySecret) {
      return new Response("Relay is not configured for relayed stream", { status: 502, headers: cors });
    }
    const relayUrl = `${extractorUrl}/proxy?url=${encodeURIComponent(targetUrl)}`;
    const makeRelayFetch = (hdrs) => {
      const reqHeaders = {
        "X-Relay-Secret": relaySecret,
        "X-Upstream-Headers": JSON.stringify(hdrs),
      };
      if (rangeHeader) reqHeaders["Range"] = rangeHeader;
      return fetch(relayUrl, { headers: reqHeaders, redirect: "follow" });
    };

    upstream = await makeRelayFetch(customHeaders);
    if (upstream.status === 403 && Object.keys(customHeaders).length > 0) {
      await upstream.body?.cancel();
      upstream = await makeRelayFetch({});
      if (upstream.ok || upstream.status === 206) customHeaders = {};
    }
  } else {
    const makeFetch = (hdrs) => {
      const reqHeaders = { "User-Agent": DEFAULT_UA, Accept: "*/*", ...hdrs };
      if (rangeHeader) reqHeaders["Range"] = rangeHeader;
      return fetch(targetUrl, { headers: reqHeaders, redirect: "follow" });
    };

    upstream = await makeFetch(customHeaders);

    if (upstream.status === 403 && Object.keys(customHeaders).length > 0) {
      await upstream.body?.cancel();
      upstream = await makeFetch({});
      if (upstream.ok || upstream.status === 206) customHeaders = {};
    }
  }

  if (!upstream.ok && upstream.status !== 206) {
    await upstream.body?.cancel();
    return new Response(`Upstream HTTP ${upstream.status}`, { status: 502, headers: cors });
  }

  const rawFinalUrl = (useRelay ? upstream.headers.get("X-Final-Url") : "") || (!useRelay ? upstream.url : "") || targetUrl;
  let finalUrl = targetUrl;
  try {
    finalUrl = new URL(rawFinalUrl, targetUrl).toString();
  } catch {
    finalUrl = targetUrl;
  }

  const ct = (upstream.headers.get("Content-Type") || "").toLowerCase();
  const isPlaylist =
    ct.includes("mpegurl") || new URL(finalUrl).pathname.toLowerCase().endsWith(".m3u8");

  if (isPlaylist) {
    const text = await upstream.text();
    if (text.trimStart().startsWith("#EXTM3U")) {
      const rewritten = await rewriteM3u8(text, finalUrl, customHeaders, useRelay, exp, env);
      return new Response(rewritten, {
        status: 200,
        headers: {
          "Content-Type": "application/vnd.apple.mpegurl",
          "Cache-Control": "no-store",
          ...cors,
        },
      });
    }
    return new Response(text, {
      status: 200,
      headers: { "Content-Type": safeMediaContentType(ct), ...cors },
    });
  }

  const outHeaders = new Headers({
    "Content-Type": safeMediaContentType(upstream.headers.get("Content-Type") || "video/mp2t"),
    "Cache-Control": "public, max-age=3600",
    ...cors,
  });

  for (const h of ["Content-Length", "Content-Range", "Accept-Ranges"]) {
    const val = upstream.headers.get(h);
    if (val) outHeaders.set(h, val);
  }

  return new Response(upstream.body, {
    status: upstream.status,
    headers: outHeaders,
  });
}