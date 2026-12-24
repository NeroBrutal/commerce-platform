# One image for every app of ours: the API, the worker, the dashboard and the store differ only in the command they run.
FROM node:24-alpine AS packages
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/core/package.json packages/core/
COPY packages/ui/package.json packages/ui/
COPY modules/package.json modules/
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY apps/dashboard/package.json apps/dashboard/
COPY apps/storefront/package.json apps/storefront/

FROM packages AS build
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build

FROM packages AS production
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

FROM node:24-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY --from=production /app ./
COPY --from=build /app/packages/core/dist packages/core/dist
COPY packages/core/migrations packages/core/migrations
COPY packages/core/assets packages/core/assets
COPY --from=build /app/modules modules
COPY --from=build /app/apps/api/dist apps/api/dist
COPY apps/api/assets apps/api/assets
COPY --from=build /app/apps/worker/dist apps/worker/dist
COPY --from=build /app/apps/dashboard/dist apps/dashboard/dist
COPY --from=build /app/apps/storefront/dist apps/storefront/dist
USER node
CMD ["node", "apps/api/dist/main.js"]
