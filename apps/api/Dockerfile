FROM node:22-bookworm-slim AS dependencies
WORKDIR /app
COPY . .
RUN npm ci --include=dev --no-audit --no-fund

FROM oven/bun:1.5
WORKDIR /app
COPY --from=dependencies /app /app
ENV NODE_ENV=production
EXPOSE 3001
CMD ["bun", "apps/api/src/index.ts"]
