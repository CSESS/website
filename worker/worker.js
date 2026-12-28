const ORIGIN = "https://csess.su.hkust.edu.hk";
const ORIGIN_HOME = `${ORIGIN}/home/`;
const SELF_HOME = "https://assets.csess.workers.dev/home/";
const ORIGIN_MEDIUM = "https://miro.medium.com/";
const PASS_THROUGH_SOURCES = [ORIGIN_MEDIUM];
const IMMUTABLE = "public, max-age=31536000, immutable";
const FALLBACK_MAX_AGE = 3600;
const FALLBACK_RETRY_MS = 6 * 60 * 60 * 1000;
const CACHE_PREFIX = "_img_cache";
const MIN_DIMENSION = 1;
const MAX_DIMENSION = 12000;
const DEFAULT_QUALITY = 80;
const HOME_IMAGE_WIDTH = 1000;
const HOME_IMAGE_MIN_BYTES = 32 * 1024;
const STREAM_MIN_BYTES = 16 * 1024 * 1024;
const OPTIMIZABLE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const FORMAT_BY_NAME = {
  avif: "image/avif",
  webp: "image/webp",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
};

function headersFor(contentType, cacheControl, varyAccept) {
  const headers = {
    "Content-Type": contentType || "application/octet-stream",
    "Cache-Control": cacheControl,
    "Access-Control-Allow-Origin": "*",
  };
  if (varyAccept) headers.Vary = "Accept";
  return headers;
}

function serveBody(
  cache,
  cacheKey,
  body,
  contentType,
  cacheControl,
  varyAccept = false,
) {
  const headers = headersFor(contentType, cacheControl, varyAccept);
  const res = new Response(body, { headers });
  cache
    .put(cacheKey, new Response(body, { headers }))
    .catch((e) => console.error("cache.put", e));
  return res;
}

function preferredImageFormat(accept) {
  if (accept?.includes("image/avif")) return "avif";
  if (accept?.includes("image/webp")) return "webp";
  return null;
}

async function transformImage(env, srcBuf, transformOptions, format, quality) {
  try {
    const output = await env.IMAGES.input(new Blob([srcBuf]).stream())
      .transform(transformOptions)
      .output({ format, quality });
    const imgRes = await output.response();
    const contentType = imgRes.headers.get("content-type") || "";
    if (imgRes.ok && contentType.startsWith("image/")) {
      return { buf: await imgRes.arrayBuffer(), contentType };
    }
    console.error(
      "images transform non-image response",
      imgRes.status,
      contentType,
    );
  } catch (e) {
    console.error(
      "images transform failed",
      transformOptions,
      format,
      quality,
      e?.message || e,
    );
  }
  return null;
}

async function getObject(env, key) {
  try {
    return await env.home.get(key);
  } catch (e) {
    console.error("r2 get", key, e);
    return null;
  }
}

async function putObject(env, key, body, contentType, metadata) {
  try {
    await env.home.put(key, body, {
      httpMetadata: { contentType },
      customMetadata: metadata,
    });
  } catch (e) {
    console.error("r2 put", key, e);
  }
}

// ShortPixel-style path params, e.g. "h_500,w_500,to_avif/" -> Cloudflare Images transform options.
function parseImageParams(paramPath) {
  const tokens = paramPath
    .split(/[,\/]+/)
    .map((t) => t.trim())
    .filter(Boolean);
  const parsed = {
    width: undefined,
    height: undefined,
    format: undefined,
    quality: DEFAULT_QUALITY,
  };
  for (const token of tokens) {
    let m;
    if ((m = /^w_(\d+)$/.exec(token))) {
      const v = Number(m[1]);
      if (parsed.width !== undefined || v < MIN_DIMENSION || v > MAX_DIMENSION)
        return null;
      parsed.width = v;
    } else if ((m = /^h_(\d+)$/.exec(token))) {
      const v = Number(m[1]);
      if (parsed.height !== undefined || v < MIN_DIMENSION || v > MAX_DIMENSION)
        return null;
      parsed.height = v;
    } else if ((m = /^to_([a-z0-9]+)$/.exec(token))) {
      const format = FORMAT_BY_NAME[m[1]];
      if (!format || parsed.format !== undefined) return null;
      parsed.format = format;
    } else if ((m = /^q_(\d+)$/.exec(token))) {
      const v = Number(m[1]);
      if (v < 1 || v > 100) return null;
      parsed.quality = v;
    } else {
      return null;
    }
  }
  if (!parsed.format) return null;
  return parsed;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const cache = caches.default;
    const cacheKey = new Request(url.toString(), { method: "GET" });

    if (url.pathname.startsWith("/home/")) {
      const format = preferredImageFormat(request.headers.get("Accept"));
      const homeUrl = new URL(url);
      if (format) homeUrl.searchParams.set("to", format);
      const homeCacheKey = new Request(homeUrl.toString(), { method: "GET" });

      const hit = await cache.match(homeCacheKey);
      if (hit) return hit;

      const encodedPath = url.pathname.slice("/home/".length);
      let name;
      try {
        name = decodeURI(encodedPath);
      } catch {
        name = encodedPath;
      }

      const obj = await getObject(env, name);
      if (obj) {
        const contentType =
          obj.httpMetadata?.contentType ?? "application/octet-stream";
        const baseType = contentType.split(";")[0].trim().toLowerCase();
        if (
          format &&
          OPTIMIZABLE_TYPES.has(baseType) &&
          obj.size >= HOME_IMAGE_MIN_BYTES
        ) {
          const optKey = `${CACHE_PREFIX}${url.pathname}?to=${format}`;
          const cached = await getObject(env, optKey);
          if (cached) {
            const cachedType =
              cached.httpMetadata?.contentType ?? "application/octet-stream";
            return serveBody(
              cache,
              homeCacheKey,
              await cached.arrayBuffer(),
              cachedType,
              IMMUTABLE,
              true,
            );
          }

          const srcBuf = await obj.arrayBuffer();
          const transformed = await transformImage(
            env,
            srcBuf,
            { width: HOME_IMAGE_WIDTH },
            FORMAT_BY_NAME[format],
            DEFAULT_QUALITY,
          );
          if (transformed) {
            ctx.waitUntil(
              putObject(env, optKey, transformed.buf, transformed.contentType, {
                mode: "opt",
              }),
            );
            return serveBody(
              cache,
              homeCacheKey,
              transformed.buf,
              transformed.contentType,
              IMMUTABLE,
              true,
            );
          }

          return new Response(srcBuf, {
            headers: headersFor(
              contentType,
              `public, max-age=${FALLBACK_MAX_AGE}`,
              true,
            ),
          });
        }

        if (obj.size >= STREAM_MIN_BYTES) {
          return new Response(obj.body, {
            headers: headersFor(contentType, IMMUTABLE, true),
          });
        }

        return serveBody(
          cache,
          homeCacheKey,
          await obj.arrayBuffer(),
          contentType,
          IMMUTABLE,
          true,
        );
      }

      if (name.startsWith("images/")) {
        const originRes = await fetch(ORIGIN_HOME + encodedPath, {
          headers: { Accept: "image/*,*/*;q=0.8" },
        });
        const contentType = originRes.headers.get("content-type") || "";
        if (!originRes.ok || !contentType.startsWith("image/")) {
          return new Response(null, {
            status: originRes.ok ? 404 : originRes.status,
          });
        }
        const body = await originRes.arrayBuffer();
        ctx.waitUntil(putObject(env, name, body, contentType, {}));
        return serveBody(
          cache,
          homeCacheKey,
          body,
          contentType,
          IMMUTABLE,
          true,
        );
      }

      return new Response(null, { status: 404 });
    }

    if (url.pathname.startsWith("/images/")) {
      const rest = url.pathname.slice("/images/".length);
      const srcIdx = rest.indexOf("https://");
      if (srcIdx <= 0) return new Response("bad image path", { status: 400 });
      const params = parseImageParams(rest.slice(0, srcIdx));
      if (!params) return new Response("bad image params", { status: 400 });
      const source = rest.slice(srcIdx);
      if (
        !source.startsWith(ORIGIN_HOME) &&
        !source.startsWith(SELF_HOME) &&
        !PASS_THROUGH_SOURCES.some((prefix) => source.startsWith(prefix))
      ) {
        return new Response("image source not allowed", { status: 403 });
      }

      const r2Key = `${CACHE_PREFIX}${url.pathname}${url.search}`;

      if (url.pathname.includes("Van.jpg")) {
        await cache.delete(cacheKey);
        try {
          await env.home.delete(r2Key);
        } catch (e) {
          console.error("r2 delete", e);
        }
      } else {
        const hit = await cache.match(cacheKey);
        if (hit) return hit;

        const obj = await getObject(env, r2Key);
        if (obj) {
          const mode = obj.customMetadata?.mode || "opt";
          const retryAt = Number(obj.customMetadata?.retryAt || 0);
          const contentType =
            obj.httpMetadata?.contentType ?? "application/octet-stream";
          if (mode === "opt") {
            return serveBody(
              cache,
              cacheKey,
              await obj.arrayBuffer(),
              contentType,
              IMMUTABLE,
            );
          }
          if (Date.now() < retryAt) {
            const remaining = Math.max(
              60,
              Math.ceil((retryAt - Date.now()) / 1000),
            );
            return serveBody(
              cache,
              cacheKey,
              await obj.arrayBuffer(),
              contentType,
              `public, max-age=${remaining}`,
            );
          }
        }
      }

      let srcName = null;
      let srcUrl = source;
      if (source.startsWith(ORIGIN_HOME) || source.startsWith(SELF_HOME)) {
        const sourcePath = source.startsWith(ORIGIN_HOME)
          ? source.slice(ORIGIN_HOME.length)
          : source.slice(SELF_HOME.length);
        srcUrl = ORIGIN_HOME + sourcePath;
        try {
          srcName = decodeURI(sourcePath);
        } catch {
          srcName = sourcePath;
        }
      }

      let srcBuf;
      let srcType;
      const srcObj = srcName === null ? null : await getObject(env, srcName);
      if (srcObj) {
        srcBuf = await srcObj.arrayBuffer();
        srcType =
          srcObj.httpMetadata?.contentType || "application/octet-stream";
      } else {
        const originRes = await fetch(srcUrl, {
          headers: { Accept: "image/*,*/*;q=0.8" },
        });
        srcType = originRes.headers.get("content-type") || "";
        if (!originRes.ok || !srcType.startsWith("image/")) {
          return new Response(null, {
            status: originRes.ok ? 404 : originRes.status,
          });
        }
        srcBuf = await originRes.arrayBuffer();
        if (srcName !== null) {
          ctx.waitUntil(putObject(env, srcName, srcBuf, srcType, {}));
        }
      }

      const transformOptions = {};
      if (params.width !== undefined) transformOptions.width = params.width;
      if (params.height !== undefined) transformOptions.height = params.height;
      if (params.width !== undefined && params.height !== undefined)
        transformOptions.fit = "cover";
      const transformed = await transformImage(
        env,
        srcBuf,
        transformOptions,
        params.format,
        params.quality,
      );
      const outBuf = transformed?.buf;
      const outType = transformed?.contentType;

      if (outBuf) {
        ctx.waitUntil(putObject(env, r2Key, outBuf, outType, { mode: "opt" }));
        return serveBody(cache, cacheKey, outBuf, outType, IMMUTABLE);
      }

      // Transform failed (free-tier quota 9422, unsupported input, etc.): serve the original
      // and retry the transform after FALLBACK_RETRY_MS.
      const retryAt = String(Date.now() + FALLBACK_RETRY_MS);
      ctx.waitUntil(
        putObject(env, r2Key, srcBuf, srcType, { mode: "fallback", retryAt }),
      );
      return serveBody(
        cache,
        cacheKey,
        srcBuf,
        srcType,
        `public, max-age=${FALLBACK_MAX_AGE}`,
      );
    }

    return Response.redirect(ORIGIN, 301);
  },
};
