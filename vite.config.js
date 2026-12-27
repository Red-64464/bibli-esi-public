import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { VitePWA } from "vite-plugin-pwa";

// Les cookies d'une autre application locale peuvent partager le même hôte.
// Ne relayer que les lectures et les en-têtes utiles au catalogue anonyme.
const publicHeaders = new Set(["accept", "accept-encoding", "if-none-match", "if-modified-since"]);
function publicProxy() {
  return {
    target: "https://bibliesi-public.75.119.140.201.nip.io",
    changeOrigin: true,
    secure: true,
    bypass(request) {
      if (!["GET", "HEAD"].includes(request.method) ||
          request.headers["transfer-encoding"] ||
          (request.headers["content-length"] && request.headers["content-length"] !== "0")) return false;
      for (const name of Object.keys(request.headers)) {
        if (!publicHeaders.has(name.toLowerCase())) delete request.headers[name];
      }
    },
    configure(proxy) {
      proxy.on("proxyRes", upstream => { delete upstream.headers["set-cookie"]; });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), {
    name: "bibli-catalogue-start",
    apply: "build",
    transformIndexHtml(_, { bundle }) {
      // Même URL que l’import du catalogue. Le navigateur n’exécute le module
      // qu’une fois, même lorsque sa réponse HTTP exige une revalidation.
      const entry = Object.values(bundle).find(item => item.type === "chunk" && item.name === "catalogue-start");
      if (!entry) throw new Error("Module de lecture du catalogue manquant");
      return [{ tag: "script", injectTo: "head-prepend",
        attrs: { type: "module", async: true, crossorigin: true, src: "/" + entry.fileName } }];
    },
  }, VitePWA({
    strategies: "injectManifest",
    srcDir: "src",
    filename: "sw.js",
    manifest: false,
    injectRegister: false,
    registerType: "prompt",
    injectManifest: { globPatterns: ["**/*.{js,css,html,png,webp,svg,ico,json,woff2}"], globIgnores: ["images/brand/*.png", "logo.png", "**/vite.svg"] },
  })],
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          vendor: ["react", "react-dom"],
          "catalogue-start": ["./src/lib/publicFetch.js"],
        },
      },
    },
  },
  server: {
    host: "127.0.0.1",
    proxy: {
      "/covers/v1/": publicProxy(),
      "/api/v1/": publicProxy(),
    },
  },
});
