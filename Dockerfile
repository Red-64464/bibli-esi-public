FROM node:22-alpine@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400 AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY index.html vite.config.js ./
COPY src ./src
COPY public ./public
COPY image-service/cover-url.mjs ./image-service/cover-url.mjs
RUN npm run build && chmod -R u=rwX,go=rX dist

RUN node -e "const fs = require('node:fs'); for (const f of fs.readdirSync('dist', { recursive: true })) { if (/\\.(css|js|html|json|svg)$/.test(f)) { const p = 'dist/' + f, b = fs.readFileSync(p); if (b.length > 1024) fs.writeFileSync(p + '.gz',require('node:zlib').gzipSync(b, {level: 9})); } }"

FROM nginx:1.30.9-alpine@sha256:f0727776f9401cbf050049551a438f4a5343b007220b14c9432af54a0bb9a849
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
