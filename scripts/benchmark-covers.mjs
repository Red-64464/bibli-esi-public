import { coverUrl } from "../src/lib/covers.js";

const origin = "https://bibliesi-public.75.119.140.201.nip.io";
const sample = process.argv.includes("--sample");
if (process.argv.slice(2).some(arg => arg !== "--sample")) throw new Error("Usage : node scripts/benchmark-covers.mjs [--sample]");

// Les seules destinations sont le catalogue et les miniatures du même site.
// Une origine tierce ne reçoit ni les requêtes de mesure ni une clé d’accès.
async function read(path, type, limit) {
  const url = new URL(path, origin);
  if (url.origin !== origin || (path !== "/api/v1/catalogue" && !url.pathname.startsWith("/covers/v1/"))) {
    throw new Error("Destination inconnue");
  }
  const r = await fetch(url, { credentials: "omit", redirect: "error", signal: AbortSignal.timeout(16000) });
  if (r.status !== 200 || r.headers.get("content-type")?.split(";")[0] !== type) {
    await r.body?.cancel();
    throw new Error("Réponse inattendue (" + r.status + ")");
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of r.body) {
    size += chunk.length;
    if (size > limit) throw new Error("Réponse trop lourde");
    chunks.push(chunk);
  }
  return { body: Buffer.concat(chunks), cache: r.headers.get("x-image-cache") || r.headers.get("x-cover-cache") };
}

const result = await read("/api/v1/catalogue", "application/json", 12 * 1024 * 1024);
const { books } = JSON.parse(result.body.toString("utf8"));
if (!Array.isArray(books) || !books.length || books.length > 10000) throw new Error("Catalogue non mesurable");
const paths = books.filter(book => book.couverture_url).map(coverUrl);
if (!paths.length || paths.some(path => !path)) throw new Error("Couvertures absentes ou chemin non reconnu");
const queue = [...new Set(paths)];
if (sample) queue.splice(8);
const timings = [];
await Promise.all(Array.from({ length: 3 }, async () => {
  while (queue.length) {
    const path = queue.shift();
    const start = performance.now();
    try {
      const { body, cache } = await read(path, "image/webp", 2 * 1024 * 1024);
      if (body.length < 20 || body.toString("ascii", 0, 4) !== "RIFF" ||
          body.toString("ascii", 8, 12) !== "WEBP") throw new Error("Image illisible");
      timings.push({ path, status: 200, ms: Math.round(performance.now() - start), bytes: body.length, cache });
    } catch {
      timings.push({ path, status: "indisponible", ms: Math.round(performance.now() - start), bytes: 0 });
    }
  }
}));
const good = timings.filter(r => r.status === 200).sort((a, b) => a.ms - b.ms);
const elapsed = quantile => good[Math.ceil(good.length * quantile) - 1]?.ms;
console.log(JSON.stringify({
  sample, titles: books.length, withoutCover: books.length - paths.length,
  total: timings.length, available: good.length, failures: timings.filter(r => r.status !== 200),
  medianMs: elapsed(0.5), p95Ms: elapsed(0.95),
  totalBytes: good.reduce((sum, r) => sum + r.bytes, 0), timings,
}, null, 2));
if (!good.length || good.length !== timings.length) process.exitCode = 1;
