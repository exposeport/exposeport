# Build context: the repository root.
#   docker build -f apps/web/Dockerfile .
FROM node:22-alpine AS build
RUN corepack enable
WORKDIR /repo
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/protocol/package.json packages/protocol/
COPY packages/exposeport/package.json packages/exposeport/
COPY packages/mcp/package.json packages/mcp/
COPY packages/skill/package.json packages/skill/
COPY apps/relay/package.json apps/relay/
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile --filter "@exposeport/web..."
COPY packages/protocol packages/protocol
COPY apps/web apps/web
ENV NEXT_TELEMETRY_DISABLED=1
# No secrets are needed at build time: configuration is read on first use.
RUN pnpm --filter @exposeport/protocol build && pnpm --filter @exposeport/web build
# The migration runner is bundled into one file so the slim runtime image needs no extra node_modules.
RUN cd apps/web && pnpm exec esbuild scripts/migrate.mjs --bundle --platform=node --format=esm \
      --banner:js="import{createRequire}from'module';const require=createRequire(import.meta.url);" \
      --outfile=/repo/migrate.bundle.mjs \
 && pnpm exec esbuild scripts/suspend.mjs --bundle --platform=node --format=esm \
      --banner:js="import{createRequire}from'module';const require=createRequire(import.meta.url);" \
      --outfile=/repo/suspend.bundle.mjs \
 && pnpm exec esbuild scripts/admin.mjs --bundle --platform=node --format=esm \
      --banner:js="import{createRequire}from'module';const require=createRequire(import.meta.url);" \
      --outfile=/repo/admin.bundle.mjs

FROM node:22-alpine
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
WORKDIR /app
COPY --from=build /repo/apps/web/.next/standalone ./
COPY --from=build /repo/apps/web/.next/static ./apps/web/.next/static
COPY --from=build /repo/apps/web/public ./apps/web/public
COPY --from=build /repo/apps/web/drizzle ./apps/web/drizzle
# migrate.mjs resolves ../drizzle relative to itself.
COPY --from=build /repo/migrate.bundle.mjs ./apps/web/scripts/migrate.mjs
# Abuse response: `docker exec <web container> node apps/web/scripts/suspend.mjs <email> "<reason>"`
COPY --from=build /repo/suspend.bundle.mjs ./apps/web/scripts/suspend.mjs
# First administrator: `docker exec <web container> node apps/web/scripts/admin.mjs grant <email>`
COPY --from=build /repo/admin.bundle.mjs ./apps/web/scripts/admin.mjs
USER node
EXPOSE 3000
CMD ["sh", "-c", "node apps/web/scripts/migrate.mjs && node apps/web/server.js"]
