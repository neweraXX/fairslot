# Build context is the repository root:  docker build -f relay/Dockerfile .
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package*.json tsconfig.json ./
RUN npm ci --ignore-scripts
COPY sdk ./sdk
COPY relay ./relay
COPY cli ./cli
RUN npx tsc -p tsconfig.json

FROM node:22-bookworm-slim
ENV NODE_ENV=production PORT=8080
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev --ignore-scripts && mkdir -p relay/data && chown -R node:node relay
COPY --from=build /app/dist ./dist
USER node
EXPOSE 8080
CMD ["node", "dist/relay/server.js"]
