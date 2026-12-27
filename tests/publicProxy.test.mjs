import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { build } from "vite";
import { fileURLToPath } from "node:url";
import config from "../vite.config.js";

for (const path of ["/covers/v1/", "/api/v1/"]) {
  const route = config.server.proxy[path];
  test("Développement · lecture anonyme uniquement sur " + path, () => {
    const allowed = { accept: "application/json", "if-none-match": '"test"', "accept-encoding": "gzip" };
    for (const method of ["GET", "HEAD"]) {
      const headers = { ...allowed, cookie: "essai", authorization: "essai", origin: "essai",
        apikey: "essai", "proxy-authorization": "essai", "x-client-info": "essai", expect: "essai" };
      assert.equal(route.bypass({ method, headers }), undefined);
      assert.deepEqual(headers, allowed);
    }
    for (const method of ["POST", "DELETE", "PATCH", "OPTIONS"]) {
      assert.equal(route.bypass({ method, headers: {} }), false);
    }
    for (const headers of [{ "content-length": "123" }, { "transfer-encoding": "chunked" }]) {
      assert.equal(route.bypass({ method: "GET", headers }), false);
    }
    const proxy = new EventEmitter();
    route.configure(proxy);
    const headers = { "set-cookie": "essai", etag: '"test"' };
    proxy.emit("proxyRes", { headers });
    assert.deepEqual(headers, { etag: '"test"' });
  });
}

test("Le serveur ne transmet ni identifiants ni cookies", () => {
  const nginx = readFileSync(new URL("../nginx.conf", import.meta.url), "utf8");
  assert.match(nginx, /proxy_pass_request_headers off;\s*proxy_hide_header Set-Cookie;/);
});

test("Le navigateur exécute la lecture anticipée une seule fois et réessaie après une erreur", async t => {
  const start = config.plugins.find(plugin => plugin.name === "bibli-catalogue-start");
  const fileName = "assets/catalogue-start-test.js";
  const [script] = start.transformIndexHtml("", { bundle: { test: { name: "catalogue-start", type: "chunk", fileName } } });
  assert.equal(script.attrs.src, "/" + fileName);
  assert.equal(script.attrs.type, "module");
  assert.equal(script.attrs.async, true);
  const [{ output }] = await build({
    configFile: false, publicDir: false, logLevel: "silent",
    build: { write: false, lib: {
      entry: fileURLToPath(new URL("../src/lib/publicFetch.js", import.meta.url)),
      formats: ["es"], fileName: "test-catalogue",
    } },
  });
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    calls.push({ url, opts });
    return calls.length === 2 ? new Response("", { status: 503 }) : Response.json({ version: calls.length });
  });
  const uri = "data:text/javascript;base64," + Buffer.from(output[0].code).toString("base64");
  const { readSnapshot } = await import(uri);
  await import(uri);
  assert.equal(calls.length, 1);
  assert.deepEqual(await readSnapshot(new AbortController().signal), { version: 1 });
  assert.equal(calls.length, 1);
  await assert.rejects(readSnapshot(new AbortController().signal), /indisponible/);
  assert.deepEqual(await readSnapshot(new AbortController().signal), { version: 3 });
  await assert.rejects(readSnapshot(AbortSignal.abort()), { name: "AbortError" });
  assert.equal(calls.length, 3);
  assert(calls.every(call => call.url === "/api/v1/catalogue" && call.opts.credentials === "omit"));
});
