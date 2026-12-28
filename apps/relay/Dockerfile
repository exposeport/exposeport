# Build context: the repository root (the relay depends on packages/protocol).
#   docker build -f apps/relay/Dockerfile .
FROM node:22-alpine AS build
RUN corepack enable
WORKDIR /repo
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/protocol/package.json packages/protocol/
COPY packages/exposeport/package.json packages/exposeport/
COPY packages/mcp/package.json packages/mcp/
COPY apps/relay/package.json apps/relay/
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile --filter "@exposeport/relay..."
COPY packages/protocol packages/protocol
COPY apps/relay apps/relay
RUN pnpm --filter "@exposeport/relay..." build
# Self-contained production tree: relay dist + its runtime dependencies, no dev tooling.
RUN pnpm --filter @exposeport/relay deploy --prod --legacy /out

FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /out/package.json ./
COPY --from=build /out/node_modules ./node_modules
COPY --from=build /out/dist ./dist
USER node
# 8080: public tunnel traffic (behind the reverse proxy). 8081: private management API, never routed.
EXPOSE 8080 8081
HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.RELAY_MGMT_PORT||8081)+'/internal/health',{headers:{authorization:'Bearer '+process.env.RELAY_MGMT_TOKEN}}).then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "dist/server.js"]
