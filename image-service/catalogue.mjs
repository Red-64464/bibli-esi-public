import { gzip } from "node:zlib";
import { promisify } from "node:util";
import { coverUrl } from "./cover-url.mjs";

const compress = promisify(gzip);
const bookFields = "id,titre,sous_titre,auteur,isbn,editeur,annee,langue,categorie,tags,resume,description,emplacement,exemplaires_total,exemplaires_disponibles,statut,disponible,couverture_url,date_ajout".split(",");
const hourKeys = new Set(["library_hours", "library_is_closed", "library_closed_message"]);
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const maxBytes = 12 * 1024 * 1024;
const pageSize = 500;
const checkEvery = 2_000;

// Aucun jeton ni paramètre fourni par le navigateur ne sort du service.
async function getPublic(path, budget) {
  const res = await fetch("http://api-proxy:8180/" + path, {
    redirect: "error", signal: AbortSignal.any([budget.signal, AbortSignal.timeout(5_000)]),
  });
  if (!res.ok || !res.headers.get("content-type")?.startsWith("application/json")) {
    await res.body?.cancel();
    throw new Error("Catalogue indisponible");
  }
  const chunks = [];
  for await (const chunk of res.body) {
    budget.bytes -= chunk.length;
    if (budget.bytes < 0) throw new Error("Catalogue trop volumineux");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

export function createCatalogue(get = getPublic, now = Date.now) {
  let snapshot, inFlight;
  let checkAt = 0, reloadAt = 0, retryAt = 0;
  const clients = new Set();

  function send(client, event) {
    if (client.destroyed || !client.write(event)) {
      clients.delete(client);
      client.destroy();
    }
  }

  async function refresh() {
    const budget = { bytes: maxBytes, signal: AbortSignal.timeout(12_000) };
    const revision = () => get("rpc/bibli_public_version", budget);
    for (let attempt = 0; attempt < 2; attempt++) {
      const version = await revision();
      if (typeof version !== "string" || !uuid.test(version)) throw new Error("Révision invalide");
      if (snapshot?.version === version && now() < reloadAt) {
        checkAt = now() + checkEvery;
        return snapshot;
      }
      const settings = await get("bibli_public_settings?select=key,value&key=in.(" + [...hourKeys].join(",") + ")", budget);
      if (!Array.isArray(settings)) throw new Error("Horaires invalides");
      const books = [], covers = new Set();
      let after = "";
      // On poursuit même si PostgREST applique une limite inférieure à pageSize.
      for (;;) {
        const page = await get("bibli_public_livres?select=" + bookFields.join(",") +
          "&order=id.asc&limit=" + pageSize + (after ? "&id=gt." + after : ""), budget);
        if (!Array.isArray(page) || page.length > pageSize || books.length + page.length > 10_000) {
          throw new Error("Page invalide");
        }
        if (!page.length) break;
        for (const row of page) {
          if (!uuid.test(row.id) || row.id <= after) throw new Error("Pagination incorrecte");
          after = row.id;
          const book = Object.fromEntries(bookFields.map(field => [field, row[field]]));
          const path = coverUrl(book);
          if (path) covers.add(path);
          books.push(book);
        }
      }
      // Ne jamais assembler des pages de versions différentes.
      if ((await revision()) !== version) continue;
      const body = Buffer.from(JSON.stringify({
        version, books,
        settings: settings.filter(r => hourKeys.has(r.key)).map(({ key, value }) => ({ key, value })),
      }));
      if (body.length > maxBytes) throw new Error("Catalogue trop volumineux");
      const zipped = await compress(body);
      const changed = snapshot?.version !== version;
      snapshot = { body, zipped, version, covers };
      checkAt = now() + checkEvery;
      reloadAt = now() + 60_000;
      if (changed) for (const client of clients) send(client, "data: " + version + "\n\n");
      return snapshot;
    }
    throw new Error("Catalogue en modification");
  }

  function read() {
    if (snapshot && now() < checkAt) return Promise.resolve(snapshot);
    if (now() < retryAt) return Promise.reject(new Error("Réessayer plus tard"));
    inFlight ??= refresh().catch(error => {
      retryAt = now() + checkEvery;
      throw error;
    }).finally(() => { inFlight = undefined; });
    return inFlight;
  }

  function subscribe(res, version) {
    if (clients.size >= 750) {
      res.writeHead(503, { "Retry-After": "30" });
      res.end();
      return;
    }
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-store",
      "X-Accel-Buffering": "no",
    });
    clients.add(res);
    res.on("close", () => clients.delete(res));
    send(res, "retry: 10000\ndata: " + version + "\n\n");
  }

  function poll() {
    if (!clients.size) return;
    read().catch(() => {
      for (const client of clients) client.end();
      clients.clear();
    });
  }
  function heartbeat() {
    for (const client of clients) send(client, ": ok\n\n");
  }
  return { read, subscribe, poll, heartbeat };
}

export function serveCatalogue(request, response, data) {
  const etag = 'W/"' + data.version + '"';
  response.setHeader("Cache-Control", "public, no-cache, must-revalidate");
  response.setHeader("Vary", "Accept-Encoding");
  response.setHeader("ETag", etag);
  if (request.headers["if-none-match"] === etag) {
    response.writeHead(304);
    response.end();
    return;
  }
  const useGzip = (request.headers["accept-encoding"] || "").split(",").some(entry =>
    /^\s*gzip\s*(?:;\s*q=(?:1(?:\.0*)?|0?\.\d*[1-9]\d*)\s*)?$/i.test(entry));
  if (useGzip) response.setHeader("Content-Encoding", "gzip");
  const body = useGzip ? data.zipped : data.body;
  response.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Content-Length": body.length });
  response.end(request.method === "HEAD" ? undefined : body);
}
