import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { gunzipSync } from "node:zlib";
import { createCatalogue, serveCatalogue } from "./catalogue.mjs";

const id = n => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const tick = () => new Promise(resolve => setImmediate(resolve));

function service() {
  const fixtures = {
    time: 0, calls: [], version: id(1), down: false, during: undefined,
    books: [{ id: id(17), titre: "Livre A", secret: "masqué", couverture_url: "https://covers.openlibrary.org/b/id/13-L.jpg" },
      { id: id(23), titre: "Livre B", couverture_url: null }],
  };
  fixtures.api = createCatalogue(async path => {
    fixtures.calls.push(path);
    if (fixtures.down) throw Error("indisponible");
    if (path === "rpc/bibli_public_version") return fixtures.version;
    if (path.startsWith("bibli_public_settings?")) return [
      { key: "library_hours", value: "{}", extra: "masqué" },
      { key: "private_setting", value: "masqué" },
    ];
    assert(path.startsWith("bibli_public_livres?select="));
    const after = path.split("&id=gt.")[1] || "";
    const page = fixtures.books.filter(b => b.id > after).slice(0, 1);
    fixtures.during?.();
    return page;
  }, () => fixtures.time);
  return fixtures;
}

class Client extends EventEmitter {
  headers = {};
  messages = [];
  setHeader(key, value) { this.headers[key] = value; }
  writeHead(status, headers) { this.status = status; Object.assign(this.headers, headers); }
  write(s) { this.messages.push(s); return !this.slow; }
  end(body) { this.body = body; this.emit("close"); this.finished = true; }
  destroy() { this.destroyed = true; this.emit("close"); }
}

test("500 arrivées simultanées partagent les mêmes lectures, même si les pages sont petites", async () => {
  const f = service();
  const snapshots = await Promise.all(Array.from({ length: 500 }, () => f.api.read()));
  assert(snapshots.every(v => v === snapshots[0]));
  const { body, zipped, covers } = snapshots[0];
  assert.deepEqual(gunzipSync(zipped), body);
  assert(!body.toString().includes("masqué"));
  const value = JSON.parse(body);
  assert.deepEqual(value.books.map(b => b.titre), ["Livre A", "Livre B"]);
  assert.deepEqual(value.settings, [{ key: "library_hours", value: "{}" }]);
  assert.deepEqual([...covers], ["/covers/v1/ol/13.webp"]);
  assert.equal(f.calls.length, 6);
  f.time = 1999;
  assert.equal(await f.api.read(), snapshots[0]);
  f.time++;
  assert.equal(await f.api.read(), snapshots[0]);
  assert.equal(f.calls.length, 7);
  f.time += 60_000;
  assert.notEqual(await f.api.read(), snapshots[0]);
  assert.equal(f.calls.length, 13);
});

test("une modification pendant la pagination écarte les données mélangées", async () => {
  const f = service();
  f.during = () => {
    f.during = undefined;
    f.version = id(2);
    f.books = [{ id: id(18), titre: "Livre de la version 2" }];
  };
  const page = await f.api.read();
  assert.equal(page.version, id(2));
  assert.deepEqual(JSON.parse(page.body).books.map(b => b.id), [id(18)]);
  assert.equal(page.covers.size, 0);
});

test("révision instable ou invalide, pagination invalide et retour du serveur", async () => {
  const f = service();
  let rev = 1;
  f.during = () => { f.version = id(++rev); };
  await assert.rejects(f.api.read(), /modification/);
  const calls = f.calls.length;
  await assert.rejects(f.api.read(), /plus tard/);
  assert.equal(f.calls.length, calls);
  f.during = undefined;
  f.time += 2001;
  f.version = "pas de version";
  await assert.rejects(f.api.read(), /invalide/);
  f.time += 2001;
  f.version = id(3);
  assert.equal((await f.api.read()).version, id(3));
  const outOfOrder = createCatalogue(async path => path.includes("version") ? id(1)
    : path.includes("settings") ? [] : [{ id: id(2) }, { id: id(1) }]);
  await assert.rejects(outOfOrder.read(), /Pagination/);
});

test("une version publique permet gzip, HEAD et revalidation conditionnelle", async () => {
  const data = await service().api.read();
  function response(method, headers) {
    const client = new Client();
    serveCatalogue({ method, headers }, client, data);
    return client;
  }
  for (const [encoding, gzip] of [["gzip, br", true], ["gzip;q=0", false], ["gzip;q=0.1", true], ["gzip;q=0.00", false], ["identity", false]]) {
    const r = response("GET", { "accept-encoding": encoding });
    assert.equal(r.status, 200);
    assert.equal(r.headers.Vary, "Accept-Encoding");
    assert.equal(r.headers["Content-Encoding"], gzip ? "gzip" : undefined);
    assert.equal(r.body, gzip ? data.zipped : data.body);
    assert.equal(r.headers["Content-Length"], r.body.length);
  }
  const head = response("HEAD", {});
  assert.equal(head.body, undefined);
  const hit = response("GET", { "if-none-match": head.headers.ETag });
  assert.equal(hit.status, 304);
  assert.equal(hit.body, undefined);
});

test("le flux envoie une seule révision, libère les clients fermés ou lents et s’arrête en cas de panne", async () => {
  const f = service();
  await f.api.read();
  const c = new Client(), slow = new Client();
  slow.slow = true;
  f.api.subscribe(c, f.version);
  f.api.subscribe(slow, f.version);
  assert.equal(slow.destroyed, true);
  assert.equal(c.status, 200);
  assert.equal(c.headers["Cache-Control"], "no-store");
  f.time += 2100;
  f.version = id(2);
  await f.api.read();
  f.time += 2100;
  await f.api.read();
  assert.deepEqual(c.messages, ["retry: 10000\ndata: " + id(1) + "\n\n", "data: " + id(2) + "\n\n"]);
  f.api.heartbeat();
  assert.equal(c.messages.at(-1), ": ok\n\n");
  f.down = true;
  f.time += 2100;
  f.api.poll();
  await tick();
  assert(c.finished);
  f.time += 2100;
  const calls = f.calls.length;
  f.api.poll();
  await tick();
  assert.equal(f.calls.length, calls);
});
