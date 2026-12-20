# Headless image: Node.js + ffmpeg, no graphical libraries, non-root user.
FROM node:22-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json tsconfig.json tsconfig.build.json ./
RUN npm ci
COPY src ./src
COPY web ./web
RUN npm run build && npm prune --omit=dev
USER node
ENTRYPOINT ["node", "/app/dist/cli/bin.js"]
