# Popcorn

A fast, responsive movie and TV streaming web application built with zero-build Vanilla HTML, CSS, ES Modules, and Cloudflare Workers Static Assets.

## Features

- **Browse & Discover:** Featured spotlight hero banner, horizontal media carousels (Trending, Popular Movies, Top Rated, Popular TV), and a paginated catalog grid.
- **Search & Filters:** Live debounced search, Movies / TV Shows format switching, sort controls, and dynamic genre filter pills.
- **Continue Watching:** Playback progress and TV episode tracking persisted automatically in `localStorage`.
- **Custom Video Player:** Adaptive HLS and MP4 playback (`hls.js` with native Safari fallback), server & quality switching, keyboard shortcuts (`Space`, `F`, `M`, `C`, `←`/`→`), and remote or local `.vtt` / `.srt` subtitles.
- **TV Series Support:** Season selector, episode list with stills and runtimes, and Next Episode navigation.

## Tech Stack

- **Frontend:** Vanilla HTML5, CSS3, ES Modules JavaScript, [hls.js](https://github.com/video-dev/hls.js)
- **Hosting & Runtime:** Cloudflare Workers + Static Assets (`wrangler`)
- **Catalog Metadata:** TMDB API (proxied server-side)

## Project Structure

```text
.
├── frontend/
│   ├── css/styles.css
│   ├── js/
│   │   ├── api.js
│   │   ├── home.js
│   │   ├── storage.js
│   │   ├── ui.js
│   │   └── watch.js
│   ├── index.html
│   └── watch.html
├── worker.js
├── wrangler.toml
├── .dev.vars.example
└── .gitignore
```

## Local Development

1. Install [Node.js](https://nodejs.org/) and the Cloudflare [Wrangler CLI](https://developers.cloudflare.com/workers/wrangler/).
2. Copy `.dev.vars.example` to `.dev.vars` and fill in your required environment variables (never commit `.dev.vars`):
   ```bash
   cp .dev.vars.example .dev.vars
   ```
3. Start the local dev server:
   ```bash
   npx wrangler dev
   ```

## Deployment

Configure the required secrets in Cloudflare Workers before deploying:

```bash
npx wrangler secret put TMDB_API_KEY
npx wrangler secret put PROXY_SECRET
npx wrangler deploy
```

*(Ensure all variables listed in `.dev.vars.example` are configured in your Cloudflare Worker secrets before deploying to production.)*
