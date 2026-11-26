# One service = website + API + live sync. Works on Railway, Render, Fly.io or any VPS with Docker.
# See DEPLOY.md for the settings each host needs.

FROM node:24-slim AS build
WORKDIR /app
COPY frontend/package.json frontend/package-lock.json frontend/
COPY backend/package.json backend/package-lock.json backend/
RUN npm --prefix frontend ci && npm --prefix backend ci
COPY frontend frontend
COPY backend backend
RUN npm --prefix frontend run build \
 && npm --prefix backend run build \
 && npm --prefix backend prune --omit=dev

FROM node:24-slim
# All restaurant data (orders, staff logins, HR, store, uploads) lives in /data: attach a persistent
# disk/volume there, otherwise it is wiped on every redeploy.
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3001 \
    TRUST_PROXY=1 \
    FRONTEND_DIST=/app/frontend/dist \
    ORDER_DATABASE_PATH=/data/orders.sqlite \
    STAFF_DATABASE_PATH=/data/staff.sqlite \
    HR_DATABASE_PATH=/data/hr.sqlite \
    STORE_DATABASE_PATH=/data/store.sqlite \
    STORE_UPLOAD_PATH=/data/store-uploads
WORKDIR /app/backend
COPY --from=build /app/backend/package.json ./
COPY --from=build /app/backend/node_modules ./node_modules
COPY --from=build /app/backend/dist ./dist
COPY --from=build /app/frontend/dist /app/frontend/dist
EXPOSE 3001
CMD ["node", "dist/server.js"]
