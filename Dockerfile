# syntax=docker/dockerfile:1
# Imagen única: API + pantallas compiladas. Node 22 (Prisma 7 y npm 11+ lo prefieren).
FROM node:22-slim AS build
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json tsconfig.base.json ./
COPY shared/package.json shared/
COPY backend/package.json backend/
COPY frontend/package.json frontend/
RUN npm ci
COPY shared shared
COPY backend backend
COPY frontend frontend
# El cliente de Prisma se genera con una URL de relleno (no conecta a nada al compilar).
RUN DATABASE_URL="postgresql://x:x@localhost:5432/x" npm run db:generate && npm run build

FROM node:22-slim
ENV NODE_ENV=production PORT=3000 TRUST_PROXY=1 FRONTEND_DIST=/app/frontend/dist UPLOADS_DIR=/data/uploads
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
# Se copia todo node_modules: incluye el CLI de Prisma (migraciones) y tsx (seed de demostración opcional).
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/package.json ./
COPY --from=build /app/shared shared
COPY --from=build /app/backend backend
COPY --from=build /app/frontend/dist frontend/dist
COPY --from=build /app/frontend/public frontend/public
COPY docker-entrypoint.sh /usr/local/bin/
RUN chmod +x /usr/local/bin/docker-entrypoint.sh && mkdir -p /data/uploads && chown -R node:node /data /app/backend
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["docker-entrypoint.sh"]
