# AGENTS.md

Project context for agents working in this repository.

## Overview

The official website of the Computer Science and Engineering Students' Society, HKUSTSU. It is a client-side React single-page app (React 19, React Router 7, Vite 6) deployed at `https://csess.su.hkust.edu.hk`. Static assets and legacy publication images (including flipbook HTML stored in R2) are served by a Cloudflare Worker at `https://assets.csess.workers.dev`.

## Commands

Requires Node.js and pnpm.

- `pnpm install` — install dependencies
- `pnpm dev` — Vite dev server
- `pnpm build` — production build into `build/`
- `pnpm preview` — serve the production build
- `pnpm format` — run Prettier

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
- Images referenced by the site generally live in R2 under `home/` and are served via `https://assets.csess.workers.dev/home/images/...` (or the origin `/home/images/...`, which the worker mirrors). Optimized variants use the worker's `/images/<params>/<source-url>` endpoint.
- Current session is tracked via `SESSION` in `src/const.js` and appears in dynamic content (exco, activities, etc).

## Image pipeline (Cloudflare Worker)

The Worker source is [`worker/worker.js`](worker/worker.js), deployed as the `assets` Worker (`assets.csess.workers.dev`). It is independent of the React build — deploy via Wrangler when changes are made.

### Bindings and settings

- R2 bucket binding `home` → bucket `csess`
- Images binding `IMAGES`
- Compatibility date `2025-05-14`

Equivalent `wrangler.toml` (for `wrangler deploy` from `worker/`):

```toml
name = "assets"
main = "worker.js"
compatibility_date = "2025-05-14"

[[r2_buckets]]
binding = "home"
bucket_name = "csess"

[images]
binding = "IMAGES"
```

The Images binding works on the Cloudflare Images free plan (5,000 unique transformations per month); this site uses far fewer.

### Endpoints

- `/home/<path>` serves files from the `csess` R2 bucket. Image files under `/home/images/...` that are missing from the bucket are mirrored on demand from `https://csess.su.hkust.edu.hk/home/images/...`. Legacy publications stored in the bucket (for example `/home/publication/1617/journal/index.html`) are served directly from R2; the bucket's r2.dev endpoint is retired.
- Images served from `/home/...` (JPEG, PNG, WebP, at least 32 KB) are optimized automatically based on the request's `Accept` header: browsers that accept AVIF or WebP get that format at up to 1000 px wide (aspect ratio preserved, quality 80); other clients and transform failures get the original. Optimized files are cached in R2 under `_img_cache/` and the response carries `Vary: Accept`. This is what shrinks the legacy flipbook pages (for example `/home/publication/1617/journal/pages/2.jpg`, ~3 MB → ~250 KB).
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
- To force an image variant to be regenerated, delete its object under `_img_cache/` in the `csess` bucket. As a shortcut, requesting any URL whose path contains `Van.jpg` purges that variant from both cache layers before re-fetching it.
