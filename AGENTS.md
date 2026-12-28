# AGENTS.md

Project context for agents working in this repository.

## Overview

The official website of the Computer Science and Engineering Students' Society, HKUSTSU. It is a client-side React single-page app (React 19, React Router 7, Vite 6) deployed at `https://csess.su.hkust.edu.hk`. Static assets, publication PDFs/covers, and legacy flipbook HTML are served from R2 by a Cloudflare Worker at `https://assets.csess.workers.dev`. The legacy host still runs the PHP/MySQL API used by the site.

## Commands

Requires Node.js and pnpm.

- `pnpm install` — install dependencies
- `pnpm dev` — Vite dev server
- `pnpm build` — production build into `build/`
- `pnpm preview` — serve the production build
- `pnpm format` — run Prettier

The production frontend is deployed to the legacy host over SFTP: run `pnpm build`, then `rclone copy build csess:public_html` using the `csess:` remote, and verify the live site/assets afterward. The Cloudflare Worker is deployed separately (`worker/worker.js`).

There is no lint or test script wired up runnable out of the box; `package.json` has an old CRA `jest`/`eslintConfig` block that is not used by the Vite toolchain.

## Layout

- `src/index.jsx` — entry point
- `src/App.jsx` — shell: `NavBar`, `Main`, `Footer`
- `src/components/main.jsx` — all routes (see below)
- `src/components/pages/` — one folder per page, plus `index.js` barrel
- `src/components/` — shared components (`navbar`, `header`, `footer`, `loader`, `select`, `table`) and their CSS
- `src/const.js` — `TITLE` and current session string (e.g. `"2026-2027"`)
- `src/assets/` — bundled images, icons, and `Baron_Neue.otf`
- `public/` — PWA manifest, icons, splash screens
- `worker/worker.js` — Cloudflare Worker source (not bundled by Vite)
- `vite.config.js` — Vite with `@vitejs/plugin-legacy` (modern polyfills, no legacy chunks) and `vite-plugin-pwa` (auto-updating service worker, navigate fallback `/^\/assets/`)

## Routes

Defined in `src/components/main.jsx`:

| Path                        | Page component          |
| --------------------------- | ----------------------- |
| `/`                         | `indexPage`             |
| `/activity/`                | `currentActivitiesPage` |
| `/activity/past`            | `pastActivityPage`      |
| `/activity/:id`             | `activityPage`          |
| `/about/`                   | `aboutPage`             |
| `/about/exco/`              | `excoPage`              |
| `/about/document/`          | `docPage`               |
| `/about/honorary-member/`   | `honMemPage`            |
| `/about/faq/`               | `faqPage`               |
| `/sports/`                  | `sportPage`             |
| `/welfare/`                 | `societyProductPage`    |
| `/welfare/welfare-product/` | `welfareProductPage`    |
| `/welfare/publications/`    | `publicationPage`       |
| `/welfare/shops/`           | `shopDiscountPage`      |
| `/link/`                    | `linkPage`              |
| `*`                         | `notFoundPage`          |

## Conventions

- Prettier (3.5.3) is the formatter; run `pnpm format` before committing. `.prettierignore` excludes `build` output and similar.
- Pages and shared components are mostly class components in `.jsx` with co-located `.css` files; `table.tsx` and `select.tsx` are TypeScript.
- Images referenced by the site generally live in R2 under `images/` and are served via `https://assets.csess.workers.dev/home/images/...` (or the origin `/home/images/...`, which the worker mirrors). Optimized variants use the worker's `/images/<params>/<source-url>` endpoint.
- Current session is tracked via `SESSION` in `src/const.js` and appears in dynamic content (exco, activities, etc).

## Publications and legacy SFTP

- Publication metadata lives in the `publications` table of the legacy MySQL DB, exposed by `https://csess.su.hkust.edu.hk/api/publications.php` (`id, title, session, cover, path`). All `cover` and `path` URLs referencing `publication/` point to `https://assets.csess.workers.dev/home/publication/...`; Medium-hosted newsletter paths and the miro.medium cover remain external.
- Publication files live in R2 bucket `csess` under `publication/<path>` and are served by the Worker at `/home/publication/<path>`. Upload new publication files to R2, not to the legacy server.
- The legacy SFTP server (`sftp.su.hkust.edu.hk`, rclone remote `csess:`, path `public_html/home/publication/`) has a 1 GB quota and keeps only small files (<1 MiB, plus notes). Files ≥1 MiB were deleted after migration and each affected folder contains `README_MOVED_TO_R2.txt` listing the removed files and their Worker URLs.
- The DB is not exposed remotely; the SFTP `csess:` remote can read `public_html/api/*.php` (DB config in `public_html/api/config/config.php`).

## PDF optimization (Cloudflare Worker)

PDFs served from `/home/<path>` (at least 1 MiB, `PDF_OPT_MIN_BYTES`) are optimized on demand by the Worker through the ShortPixel Reducer API and cached permanently in R2. PDFs are streamed directly from R2 rather than stored in `caches.default` so previously cached original PDFs cannot mask optimized copies.

### Configuration

- Worker secret `SHORTPIXEL_API_KEY` (required; without it PDFs are served unchanged).
- Optional Worker variable `PDF_OPT_LEVEL`: `lossless` (0), `lossy` (1) or `glossy` (2, default).

### Flow and cache keys

- `_pdf_cache/<path>` holds the optimized PDF (`customMetadata.mode = "opt"`, `sourceEtag`, `lossy`, `sourceSize`, `optimizedSize`). It is served with `Cache-Control: public, max-age=31536000, immutable` when its `sourceEtag` and `lossy` level match the original R2 object; otherwise optimization is triggered again.
- If the ShortPixel result is not smaller, `unchanged` (missing/`NA`/`NC` optimized URL, optimized URL same as original, or no positive size), or permanently unsupported (`-111` too big, `-201`/`-202` unsupported, `-206` password-protected), an empty `_pdf_cache/<path>` object with `customMetadata.mode = "skip"` and a `reason` is stored and the original is served with immutable caching. Delete that object to retry optimization.
- While optimization is pending or the API fails, the original PDF is streamed with `Cache-Control: no-store` so browsers do not retain an unoptimized copy. `_pdf_pending/<path>` (`t`, `sourceEtag`, `lossy`) throttles API calls to one per 60 seconds (`PDF_OPT_COOLDOWN_MS`); pending results are also polled in the background up to 4 times at 5-second intervals per request (`PDF_OPT_POLL_ATTEMPTS`, `PDF_OPT_POLL_INTERVAL_MS`).
- The Worker sends ShortPixel the public original URL `.../home/<path>?raw=1&v=<etag>` (`raw=1` bypasses lookup and optimization entirely, preventing recursion; `v` makes a changed source a distinct ShortPixel URL). ShortPixel returns `LossyURL`/`LossySize` for `lossy`/`glossy` and `LosslessURL`/`LosslessSize` for `lossless`; the Worker downloads the result and stores it in `_pdf_cache/`. `refresh=1` is sent only for the initial request when a stale `_pdf_cache/` entry exists and no fresh `_pdf_pending/` marker is present; background polling and later polls send `refresh=0` so ShortPixel completes the existing job instead of restarting it.
- ShortPixel's input limit can be below the 121.5 MB 2025-2026 journal; it returns `-111` and gets a skip marker, so the original is served. Glossy conversions may also return `unchanged` (as of the initial rollout: 2023-24 journal, 2024-25 journal, and 2017-18 newsletter 1), which fall back to the original full-quality PDF. To clear old `caches.default` entries from before PDF optimization existed, delete the cached `/home/publication/*` entries or purge the zone cache after deployment.

## Image pipeline (Cloudflare Worker)

The Worker source is [`worker/worker.js`](worker/worker.js), deployed as the `assets` Worker (`assets.csess.workers.dev`). It is independent of the React build — deploying the site over SFTP does not update the Worker. Deploy by pasting `worker/worker.js` into the Cloudflare dashboard quick editor for `assets` and clicking Deploy (or use Wrangler when authenticated to the CSESS account).

### Bindings and settings

- R2 bucket binding `home` → bucket `csess`
- Images binding `IMAGES`
- Compatibility date `2025-05-14`
- ShortPixel secret `SHORTPIXEL_API_KEY` and optional var `PDF_OPT_LEVEL` (see PDF optimization above)

Equivalent `wrangler.toml` (for `wrangler deploy` from `worker/`):

```toml
name = "assets"
main = "worker.js"
compatibility_date = "2025-05-14"

[vars]
PDF_OPT_LEVEL = "glossy"

[[r2_buckets]]
binding = "home"
bucket_name = "csess"

[images]
binding = "IMAGES"
```

`SHORTPIXEL_API_KEY` is a secret and must be set with `wrangler secret put SHORTPIXEL_API_KEY` (or in the dashboard); do not commit it. `PDF_OPT_LEVEL` may be omitted, since the Worker defaults to `glossy`.

The Images binding works on the Cloudflare Images free plan (5,000 unique transformations per month); this site uses far fewer.

### Endpoints

- `/home/<path>` serves files from the `csess` R2 bucket. Image files under `/home/images/...` that are missing from the bucket are mirrored on demand from `https://csess.su.hkust.edu.hk/home/images/...`. Legacy publications stored in the bucket (for example `/home/publication/1617/journal/index.html`) are served directly from R2; the bucket's r2.dev endpoint is retired. PDF objects stream directly from `obj.body` (never `arrayBuffer()` or `caches.default`) and are optimized via ShortPixel when configured; see PDF optimization above. Other objects of at least 16 MiB (`STREAM_MIN_BYTES`) are also streamed directly from `obj.body` instead of being buffered with `arrayBuffer()` or stored in `caches.default`, keeping large files within the Worker's memory limit.
- Images served from `/home/...` (JPEG, PNG, WebP, at least 32 KB) are optimized automatically based on the request's `Accept` header: browsers that accept AVIF or WebP get that format at up to 1000 px wide (aspect ratio preserved, quality 80; publication images under `publication/` use glossy quality 90 via `PUBLICATION_IMAGE_QUALITY`); other clients and transform failures get the original. Optimized files are cached in R2 under `_img_cache/` (`?to=<format>`, plus `&q=90` for publication images) and the response carries `Vary: Accept`; edge cache keys for `/home/publication/...` image requests also include `q=90` so older quality-80 entries are bypassed. This shrinks the legacy flipbook pages (for example `/home/publication/1617/newsletter1/pages/2.jpg`, 2.6 MB → ~304 KB AVIF at quality 90); small thumbnails/icons under 32 KB are served unchanged. Publication cover variants on the publication page request `/images/...` with `q_90` explicitly.
- `/images/<params>/<source-url>` returns an optimized version of a source image.
- Any other path redirects (301) to `https://csess.su.hkust.edu.hk`.

Example:

```
https://assets.csess.workers.dev/images/h_500,w_500,to_avif/https://csess.su.hkust.edu.hk/home/images/2026-2027/26-27_CSE_Annual_Dinner.jpeg
```

`<params>` is a comma- or slash-separated list of options (order does not matter):

| Option                                                         | Meaning                           |
| -------------------------------------------------------------- | --------------------------------- |
| `w_<n>`                                                        | Output width in pixels (1–12000)  |
| `h_<n>`                                                        | Output height in pixels (1–12000) |
| `to_avif`, `to_webp`, `to_jpg` / `to_jpeg`, `to_png`, `to_gif` | Output format (required)          |
| `q_<n>`                                                        | Quality 1–100 (default 80)        |

When both width and height are given, the image is center-cropped to fill the box (`fit: "cover"`); otherwise its aspect ratio is preserved. Invalid parameters return `400`; sources other than `https://csess.su.hkust.edu.hk/home/`, `https://assets.csess.workers.dev/home/` and `https://miro.medium.com/` return `403`. The Medium origin is pass-through (not mirrored to R2, only the transformed output is cached).

### Caching and failure handling

- Optimization uses the Cloudflare Images binding. Results are cached at the edge (`caches.default`) and permanently in R2 under `_img_cache/`.
- If a transform fails (for example, the free-tier transformation quota is reached), the original image is served and cached as a fallback (1 hour TTL), and the transform is retried after 6 hours.
- Large `/home/<path>` objects (≥16 MiB) bypass `caches.default` and stream from `obj.body`; do not revert to `arrayBuffer()` for them, or the Worker fails with `error code: 1102` on the 121.5 MB journal PDF.
- PDF responses bypass `caches.default` entirely so old cached originals do not mask ShortPixel-optimized copies; browser caching comes from `Cache-Control` on the streamed response.
- To force an image variant to be regenerated, delete its object under `_img_cache/` in the `csess` bucket. As a shortcut, requesting any URL whose path contains `Van.jpg` purges that variant from both cache layers before re-fetching it.
