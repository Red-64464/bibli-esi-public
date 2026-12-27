FROM node:22-alpine@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400
WORKDIR /app
COPY --chmod=0444 package*.json ./
RUN npm ci --omit=dev && mkdir -p /cache && chown node:node /cache
COPY --chmod=0444 server.mjs sources.mjs catalogue.mjs cover-url.mjs ./
USER node
ENV CACHE_DIR=/cache
EXPOSE 3000
CMD ["node", "server.mjs"]
