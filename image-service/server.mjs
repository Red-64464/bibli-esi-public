import http from "node:http";
import { mkdir, readFile, writeFile, rename, stat, readdir, unlink } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { sourceFor, allowedSource } from "./sources.mjs";

import { createCatalogue, serveCatalogue } from "./catalogue.mjs";

const catalogue = createCatalogue();
// Le contrôle de version dans read() est limité à une lecture toutes les deux secondes.
// Une horloge plus fine évite de rater un cycle lorsque la requête prend quelques ms.
setInterval(catalogue.poll, 500).unref();
setInterval(catalogue.heartbeat, 20_000).unref();

const dir = process.env.CACHE_DIR || "/cache";
const maxBytes = 8 * 1024 * 1024;
const maxCache = 128 * 1024 * 1024;
const positiveTTL = 30 * 86400000;
const negativeTTL = 10 * 60000;
const pending = new Map();
const waiters = [];
let active = 0;
async function acquire() {
  if (active < 4) { active++; return; }
  await new Promise(resolve => waiters.push(resolve));
}
function release() {
  if (waiters.length) waiters.shift()();
  else active--;
}
sharp.concurrency(1);
sharp.cache({ memory: 16, files: 0, items: 32 });
await mkdir(dir, { recursive: true });

function waitForProvider(response) {
  const hint = response?.headers.get("retry-after");
  const seconds = Number(hint) || (Date.parse(hint) - Date.now()) / 1000;
  const delay = Math.max(2, Math.min(negativeTTL / 1000, Math.ceil(seconds) || 2));
  return Object.assign(new Error("Provider temporarily unavailable"), { retry: delay });
}

async function download(value) {
  const signal = AbortSignal.timeout(12000);
  for (let redirects = 0; redirects < 5; redirects++) {
    if (!allowedSource(value)) throw new Error("Untrusted redirect");
    const response = await fetch(value, { redirect: "manual", signal }).catch(() => { throw waitForProvider(); });
    if (response.status === 408 || response.status === 429 || response.status >= 500) {
      await response.body?.cancel().catch(() => {});
      throw waitForProvider(response);
    }
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      await response.body?.cancel();
      if (!location) throw new Error("Missing redirect");
      value = new URL(location, value).href;
      continue;
    }
    if (!response.ok || !/^image\/(jpeg|png|webp|gif|avif)\b/i.test(response.headers.get("content-type") || "") || Number(response.headers.get("content-length")) > maxBytes) {
      await response.body?.cancel();
      throw new Error("Cover unavailable");
    }
    const chunks = [];
    let bytes = 0;
    for await (const chunk of response.body) {
      bytes += chunk.length;
      if (bytes > maxBytes) throw new Error("Image too large");
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  }
  throw new Error("Too many redirects");
}

async function cached(file, ttl) {
  try {
    const info = await stat(file);
    if (Date.now() - info.mtimeMs < ttl) return await readFile(file);
  } catch { /* Cache miss. */ }
  return null;
}

async function load(source) {
  const file = path.join(dir, `${source.key}.webp`);
  const hit = await cached(file, positiveTTL);
  if (hit) return { data: hit, cache: "HIT" };
  const marker = await cached(`${file}.missing`, negativeTTL);
  const retryAt = Number(marker?.toString()) || 0;
  if (marker && (!retryAt || retryAt > Date.now())) {
    const stale = await readFile(file).catch(() => null);
    if (stale) return { data: stale, cache: "STALE" };
    return retryAt ? { retry: Math.ceil((retryAt - Date.now()) / 1000), cache: "RETRY" } : { cache: "NEGATIVE" };
  }
  if (pending.has(source.key)) return pending.get(source.key);
  if (pending.size >= 32) throw new Error("BUSY");
  const promise = (async () => {
    await acquire();
    try {
      let retry = 0;
      for (const url of source.urls) {
        try {
          const input = await download(url);
          const image = sharp(input, { limitInputPixels: 25_000_000 });
          const meta = await image.metadata();
          if (meta.width < 20 || meta.height < 20) continue;
          const data = await image.rotate().resize({ width: 480, height: 720, fit: "inside", withoutEnlargement: true }).webp({ quality: 82, effort: 4 }).toBuffer();
          await writeFile(`${file}.tmp`, data);
          await rename(`${file}.tmp`, file);
          await unlink(`${file}.missing`).catch(() => {});
          return { data, cache: "MISS" };
        } catch (error) {
          if (error.retry) retry = Math.max(retry, error.retry);
          else if (error.name === "TimeoutError" || error.name === "AbortError" || error.cause?.code?.startsWith("UND_ERR_")) {
            retry = Math.max(retry, 2);
          }
        }
      }
      // Keep a previous good copy if the provider becomes temporarily unavailable.
      const stale = await readFile(file).catch(() => null);
      // Une panne passagère ne doit pas masquer une vraie couverture pendant dix minutes.
      const marker = retry ? String(Date.now() + retry * 1000) : "unavailable";
      await writeFile(`${file}.missing`, marker).catch(() => {});
      if (stale) return { data: stale, cache: "STALE" };
      return retry ? { cache: "RETRY", retry } : { cache: "MISS" };
    } finally { release(); }
  })();
  pending.set(source.key, promise);
  try { return await promise; } finally { pending.delete(source.key); }
}

async function prune() {
  const files = await Promise.all((await readdir(dir)).map(async name => ({ file: path.join(dir, name), info: await stat(path.join(dir, name)).catch(() => null) })));
  let total = files.reduce((sum, f) => sum + (f.info?.size || 0), 0);
  for (const f of files.sort((a, b) => (a.info?.mtimeMs || 0) - (b.info?.mtimeMs || 0))) {
    if (!f.info || f.file.endsWith(".tmp")) continue;
    if (total > maxCache || (f.file.endsWith(".missing") && Date.now() - f.info.mtimeMs > negativeTTL)) {
      await unlink(f.file).catch(() => {});
      total -= f.info.size;
    }
  }
}
setInterval(() => prune().catch(() => {}), 60000).unref();

http.createServer(async (request, response) => {
  response.setHeader("X-Content-Type-Options", "nosniff");
  if (request.url === "/health" && request.method === "GET") { response.writeHead(200); response.end("ok"); return; }
  if (!["GET", "HEAD"].includes(request.method)) { response.writeHead(405); response.end(); return; }
  try {
    if (request.url === "/api/v1/catalogue") {
      const current = await catalogue.read();
      return serveCatalogue(request, response, current);
    }
    if (request.url === "/api/v1/events" && request.method === "GET") {
      const current = await catalogue.read();
      if (!response.destroyed) catalogue.subscribe(response, current.version);
      return;
    }
    const source = sourceFor(request.url);
    if (!source || !(await catalogue.read()).covers.has(request.url)) {
      response.writeHead(404);
      response.end();
      return;
    }
    const { data, cache, retry } = await load(source);
    response.setHeader("X-Cover-Cache", cache);
    if (retry) { response.writeHead(503, { "Retry-After": String(Math.max(retry, 1)), "Cache-Control": "no-store" }); response.end(); return; }
    if (!data) { response.writeHead(404, { "Cache-Control": "no-store" }); response.end(); return; }
    response.writeHead(200, { "Content-Type": "image/webp", "Content-Length": data.length, "Cache-Control": cache === "STALE" ? "public, max-age=60" : "public, max-age=2592000, stale-while-revalidate=86400" });
    response.end(request.method === "HEAD" ? undefined : data);
  } catch {
    response.writeHead(503, { "Retry-After": "2", "Cache-Control": "no-store" });
    response.end();
  }
}).listen(3000, "0.0.0.0", () => console.log("Cover service listening on 3000"));
