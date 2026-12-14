# Mehnat HR Portal — production image (API + built frontend in one process)

# ---- 1. Build the frontend ----------------------------------------------------
FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY index.html vite.config.ts tsconfig.json ./
COPY public ./public
COPY src ./src
RUN npm run build

# ---- 2. Runtime ------------------------------------------------------------------
FROM node:24-bookworm-slim
# tzdata: local time (Asia/Tashkent) for attendance, reminders and "today".
# libvips-tools: small JPEG thumbnails of scans (PDF first page included) for the cards.
RUN apt-get update && apt-get install -y --no-install-recommends tzdata libvips-tools && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production \
    TZ=Asia/Tashkent \
    HOST=0.0.0.0 \
    PORT=3001 \
    UPLOAD_DIR=/data/uploads \
    STATIC_DIR=/app/dist
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY server ./server
COPY --from=build /app/dist ./dist
RUN mkdir -p /data/uploads && chown -R node:node /data
USER node
EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3001/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server/src/index.ts"]
