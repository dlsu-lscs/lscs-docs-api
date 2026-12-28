FROM node:26-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts

# Node.js runs the TypeScript files directly, so there is no build step.
# Only made-up pages are included. The real ones are read from the private content repo.
FROM node:26-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=deps /app/node_modules node_modules
COPY package.json ./
COPY src src
COPY drizzle drizzle
COPY sample-content sample-content
USER node
EXPOSE 4100
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||4100)+'/api/v1/health/live').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
# Run "node src/db/migrate.ts" before starting a new version.
CMD ["node", "src/server.ts"]
