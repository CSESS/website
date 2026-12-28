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
const PUBLICATION_IMAGE_QUALITY = 90;
const HOME_IMAGE_WIDTH = 1000;
const HOME_IMAGE_MIN_BYTES = 32 * 1024;
const STREAM_MIN_BYTES = 16 * 1024 * 1024;
const PDF_CACHE_PREFIX = "_pdf_cache/";
const PDF_PENDING_PREFIX = "_pdf_pending/";
const PDF_OPT_MIN_BYTES = 1024 * 1024;
const PDF_OPT_COOLDOWN_MS = 60 * 1000;
const PDF_OPT_POLL_ATTEMPTS = 4;
const PDF_OPT_POLL_INTERVAL_MS = 5000;
const SHORTPIXEL_API = "https://api.shortpixel.com/v2/reducer.php";
const SHORTPIXEL_CLIENT = "CSW01";
const PDF_LOSSY_LEVELS = { lossless: 0, lossy: 1, glossy: 2 };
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

async function deleteObject(env, key) {
  try {
    await env.home.delete(key);
  } catch (e) {
    console.error("r2 delete", key, e);
  }
}

async function serveHomeObject(cache, cacheKey, obj, contentType, varyAccept) {
  if (obj.size >= STREAM_MIN_BYTES) {
    return new Response(obj.body, {
      headers: headersFor(contentType, IMMUTABLE, varyAccept),
    });
  }
  return serveBody(
    cache,
    cacheKey,
    await obj.arrayBuffer(),
    contentType,
    IMMUTABLE,
    varyAccept,
  );
}

function servePdfObject(obj, contentType, cacheControl) {
  return new Response(obj.body, {
    headers: headersFor(contentType, cacheControl, true),
  });
}

function pdfLossyLevel(env) {
  const level = String(env.PDF_OPT_LEVEL || "glossy").toLowerCase();
  return level in PDF_LOSSY_LEVELS ? PDF_LOSSY_LEVELS[level] : 2;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function requestShortPixelPdf(env, sourceUrl, lossy, refresh = 0) {
  try {
    const res = await fetch(SHORTPIXEL_API, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        key: env.SHORTPIXEL_API_KEY,
        plugin_version: SHORTPIXEL_CLIENT,
        lossy,
        wait: 0,
        refresh,
        urllist: [sourceUrl],
      }),
    });
    if (!res.ok) {
      console.error("shortpixel http", res.status);
      return { type: "retry" };
    }
    const data = await res.json();
    const item = Array.isArray(data) ? data[0] : data;
    const code = Number(item?.Status?.Code);
    const message = item?.Status?.Message || "";
    if (code === 2) {
      const urlField = lossy > 0 ? "LossyURL" : "LosslessURL";
      const sizeField = lossy > 0 ? "LossySize" : "LosslessSize";
      const optUrl = item?.[urlField];
      const optSize = Number(item?.[sizeField]);
      if (
        !optUrl ||
        optUrl === "NA" ||
        optUrl === "NC" ||
        optUrl === item?.OriginalURL ||
        !Number.isFinite(optSize) ||
        optSize <= 0
      ) {
        return { type: "unchanged", message };
      }
      return { type: "done", url: optUrl, size: optSize, message };
    }
    if (code === 1) return { type: "pending", message };
    if ([-111, -201, -202, -206].includes(code)) {
      return { type: "unsupported", code, message };
    }
    return { type: "retry", code, message };
  } catch (e) {
    console.error("shortpixel request failed", e?.message || e);
    return { type: "retry" };
  }
}

async function markPdfOptimizationSkipped(
  env,
  optKey,
  pendingKey,
  obj,
  lossy,
  reason,
) {
  await putObject(env, optKey, "", "application/octet-stream", {
    mode: "skip",
    sourceEtag: obj.etag,
    lossy: String(lossy),
    reason: String(reason || ""),
  });
  await deleteObject(env, pendingKey);
}

async function storeShortPixelPdf(env, optKey, pendingKey, obj, result, lossy) {
  if (result.size >= obj.size) {
    await markPdfOptimizationSkipped(
      env,
      optKey,
      pendingKey,
      obj,
      lossy,
      "no_gain",
    );
    return null;
  }
  try {
    const res = await fetch(result.url);
    const type = (res.headers.get("content-type") || "").toLowerCase();
    if (
      !res.ok ||
      !res.body ||
      (type &&
        !type.includes("pdf") &&
        !type.startsWith("application/octet-stream"))
    ) {
      console.error("shortpixel download failed", res.status, type);
      return null;
    }
    await env.home.put(optKey, res.body, {
      httpMetadata: { contentType: "application/pdf" },
      customMetadata: {
        mode: "opt",
        sourceEtag: obj.etag,
        lossy: String(lossy),
        sourceSize: String(obj.size),
        optimizedSize: String(result.size),
      },
    });
    await deleteObject(env, pendingKey);
    console.log("pdf optimized", optKey, obj.size, "->", result.size);
    return { size: result.size };
  } catch (e) {
    console.error("shortpixel store failed", e?.message || e);
    return null;
  }
}

async function applyShortPixelResult(
  env,
  optKey,
  pendingKey,
  obj,
  result,
  lossy,
) {
  if (result.type === "done") {
    return storeShortPixelPdf(env, optKey, pendingKey, obj, result, lossy);
  }
  if (result.type === "unchanged" || result.type === "unsupported") {
    await markPdfOptimizationSkipped(
      env,
      optKey,
      pendingKey,
      obj,
      lossy,
      result.code || result.type,
    );
    return null;
  }
  if (result.type === "retry") {
    console.error("shortpixel retry", result.code, result.message);
  }
  await putObject(env, pendingKey, "1", "text/plain", {
    t: String(Date.now()),
    sourceEtag: obj.etag,
    lossy: String(lossy),
  });
  return null;
}

async function pollShortPixelPdf(
  env,
  optKey,
  pendingKey,
  obj,
  sourceUrl,
  lossy,
) {
  for (let i = 0; i < PDF_OPT_POLL_ATTEMPTS; i++) {
    await sleep(PDF_OPT_POLL_INTERVAL_MS);
    const result = await requestShortPixelPdf(env, sourceUrl, lossy);
    if (!result || result.type === "retry") return;
    if (result.type === "pending") continue;
    await applyShortPixelResult(env, optKey, pendingKey, obj, result, lossy);
    return;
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
      if (format) {
        homeUrl.searchParams.set("to", format);
        if (url.pathname.startsWith("/home/publication/")) {
          homeUrl.searchParams.set("q", String(PUBLICATION_IMAGE_QUALITY));
        }
      }
      const homeCacheKey = new Request(homeUrl.toString(), { method: "GET" });

      const hit = await cache.match(homeCacheKey);
      const isPdfPath = url.pathname.toLowerCase().endsWith(".pdf");
      const hitType = (hit?.headers.get("content-type") || "").toLowerCase();
      if (hit && !isPdfPath && !hitType.startsWith("application/pdf")) {
        return hit;
      }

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
        const isPdf =
          baseType === "application/pdf" || name.toLowerCase().endsWith(".pdf");
        const isRaw = url.searchParams.get("raw") === "1";
        if (isPdf) {
          if (isRaw) return servePdfObject(obj, contentType, "no-store");
          const lossy = pdfLossyLevel(env);
          const optKey = `${PDF_CACHE_PREFIX}${name}`;
          const pendingKey = `${PDF_PENDING_PREFIX}${name}`;
          const cached = await getObject(env, optKey);
          const cachedMeta = cached?.customMetadata || {};
          const cachedLevel =
            cachedMeta.lossy === undefined ? lossy : Number(cachedMeta.lossy);
          const cacheCurrent =
            Boolean(cached) &&
            cachedMeta.sourceEtag === obj.etag &&
            cachedLevel === lossy;
          if (cacheCurrent) {
            if (cachedMeta.mode === "skip") {
              return servePdfObject(obj, contentType, IMMUTABLE);
            }
            const cachedType =
              cached.httpMetadata?.contentType ?? "application/pdf";
            return servePdfObject(cached, cachedType, IMMUTABLE);
          }
          if (!env.SHORTPIXEL_API_KEY || obj.size < PDF_OPT_MIN_BYTES) {
            return servePdfObject(obj, contentType, IMMUTABLE);
          }
          const pending = await getObject(env, pendingKey);
          const pendingMeta = pending?.customMetadata || {};
          const pendingFresh =
            pendingMeta.sourceEtag === obj.etag &&
            Number(pendingMeta.lossy) === lossy;
          const recentlyPolled =
            pendingFresh &&
            Date.now() - Number(pendingMeta.t || 0) < PDF_OPT_COOLDOWN_MS;
          if (!recentlyPolled) {
            const rawUrl = new URL(url.pathname, url.origin);
            rawUrl.searchParams.set("raw", "1");
            rawUrl.searchParams.set("v", obj.etag || "");
            const sourceUrl = rawUrl.toString();
            const refresh = !pendingFresh && cached && !cacheCurrent ? 1 : 0;
            const result = await requestShortPixelPdf(
              env,
              sourceUrl,
              lossy,
              refresh,
            );
            if (result?.type === "done") {
              const stored = await applyShortPixelResult(
                env,
                optKey,
                pendingKey,
                obj,
                result,
                lossy,
              );
              if (stored) {
                const optimized = await getObject(env, optKey);
                if (optimized) {
                  return servePdfObject(
                    optimized,
                    "application/pdf",
                    IMMUTABLE,
                  );
                }
              }
            } else if (result) {
              await applyShortPixelResult(
                env,
                optKey,
                pendingKey,
                obj,
                result,
                lossy,
              );
              if (result.type === "pending") {
                ctx.waitUntil(
                  pollShortPixelPdf(
                    env,
                    optKey,
                    pendingKey,
                    obj,
                    sourceUrl,
                    lossy,
                  ),
                );
              }
            }
          }
          return servePdfObject(obj, contentType, "no-store");
        }
        if (
          format &&
          OPTIMIZABLE_TYPES.has(baseType) &&
          obj.size >= HOME_IMAGE_MIN_BYTES
        ) {
          const isPublicationImage = name.startsWith("publication/");
          const imageQuality = isPublicationImage
            ? PUBLICATION_IMAGE_QUALITY
            : DEFAULT_QUALITY;
          const cacheQuality = isPublicationImage ? `&q=${imageQuality}` : "";
          const optKey = `${CACHE_PREFIX}${url.pathname}?to=${format}${cacheQuality}`;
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
            imageQuality,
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

        return serveHomeObject(cache, homeCacheKey, obj, contentType, true);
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
