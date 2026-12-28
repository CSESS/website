# Official Website of CSESS

Official website of the Computer Science and Engineering Students' Society, HKUSTSU ([csess.su.hkust.edu.hk](https://csess.su.hkust.edu.hk)).

Built with React and Vite.

## Development

Requires Node.js and pnpm.

```bash
pnpm install
pnpm dev      # start the dev server
pnpm build    # production build
pnpm preview  # preview the production build
pnpm format   # run Prettier
```

## Images

Images are served through a Cloudflare Worker at `https://assets.csess.workers.dev`:

- `/home/<path>` serves files from the `csess` R2 bucket. Image files under `/home/images/...` that are missing from the bucket are mirrored on demand from `https://csess.su.hkust.edu.hk/home/images/...`.
- `/images/<params>/<source-url>` returns an optimized version of a source image.

Example:

```
https://assets.csess.workers.dev/images/h_500,w_500,to_avif/https://csess.su.hkust.edu.hk/home/images/2026-2027/26-27_CSE_Annual_Dinner.jpeg
```

`<params>` is a comma- or slash-separated list of options (order does not matter):

| Option | Meaning |
| --- | --- |
| `w_<n>` | Output width in pixels (1–12000) |
| `h_<n>` | Output height in pixels (1–12000) |
| `to_avif`, `to_webp`, `to_jpg` / `to_jpeg`, `to_png`, `to_gif` | Output format (required) |
| `q_<n>` | Quality 1–100 (default 80) |

When both width and height are given, the image is center-cropped to fill the box (`fit: "cover"`); otherwise its aspect ratio is preserved. Invalid parameters return `400`; sources other than `https://csess.su.hkust.edu.hk/home/` and `https://assets.csess.workers.dev/home/` return `403`.

Optimization uses the Cloudflare Images binding. Results are cached at the edge (`caches.default`) and permanently in R2 under `_img_cache/`. If a transform fails (for example, the free-tier transformation quota is reached), the original image is served and cached as a fallback, and the transform is retried after 6 hours.

### Worker source and deployment

The Worker source is [`worker/worker.js`](worker/worker.js), deployed as the `assets` Worker (`assets.csess.workers.dev`).

Bindings and settings:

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

To force an image variant to be regenerated, delete its object under `_img_cache/` in the `csess` bucket. As a shortcut, requesting any URL whose path contains `Van.jpg` purges that variant from both cache layers before re-fetching it.
