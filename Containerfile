# Base image: Node 24 (Remix 3 needs >= 24.3) plus ffmpeg and video drivers for hardware encoding
# through /dev/dri: Intel (non-free, PCs only) and Mesa (AMD and others); Mesa's Vulkan for libplacebo's HDR tone
# mapping (SDR copies). Built for PCs (amd64)
# and Raspberry Pis (arm64); without a usable driver, TMS encodes on the CPU.
FROM docker.io/library/node:24-trixie-slim AS base
RUN sed -i 's/^Components: main$/Components: main non-free non-free-firmware/' /etc/apt/sources.list.d/debian.sources \
 && apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg mesa-va-drivers mesa-vulkan-drivers vainfo \
 && if [ "$(dpkg --print-architecture)" = amd64 ]; then apt-get install -y --no-install-recommends intel-media-va-driver-non-free; fi \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app

# Production image: app code baked in. Media, database and processed files are mounted at runtime.
FROM base AS prod
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY . .
# Which build this is (the commit), shown in Manage and used to tell when an update came in.
ARG TMS_VERSION=dev
ENV TMS_VERSION=$TMS_VERSION
# Mount each media folder at the same path it has on the server (e.g. -v /srv/media:/srv/media:ro),
# so the paths typed in Manage > Libraries are the real ones.
ENV PORT=4100 TMS_DATA_DIR=/data
EXPOSE 4100
# Not through npm: it doesn't pass on the signal to stop, and TMS was killed instead of closing down.
CMD ["node", "--import", "remix/node-tsx", "server.ts"]
