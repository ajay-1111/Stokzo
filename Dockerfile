# Small, and nothing in it runs as root. The same image runs the app, migrations, backups and restores.
FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts

# The screens, built from React. None of the tools used here reach the final image.
FROM node:22-alpine AS screens
WORKDIR /app
COPY package.json package-lock.json vite.config.js ./
RUN npm ci --ignore-scripts
COPY shared ./shared
COPY web ./web
RUN npm run build

# The PostgreSQL tools that make and restore backups, with the libraries they need.
FROM postgres:16-alpine AS tools
RUN mkdir -p /tools/lib && cp /usr/local/bin/pg_dump /usr/local/bin/pg_restore /usr/local/bin/psql /tools/ && for t in pg_dump pg_restore psql; do ldd /tools/$t; done | awk '/=> \//{print $3}' | sort -u | grep -v musl | xargs -I{} cp -L {} /tools/lib/

FROM node:22-alpine
COPY --from=tools /tools/pg_dump /tools/pg_restore /tools/psql /usr/local/pg/
COPY --from=tools /tools/lib /usr/local/pg/lib
ENV PG_TOOLS=/usr/local/pg
ENV NODE_ENV=production
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY config ./config
COPY migrations ./migrations
COPY legal ./legal
COPY assets ./assets
COPY shared ./shared
COPY --from=screens /app/web/dist ./web/dist
COPY scripts ./scripts
COPY src ./src
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=4s CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.PORT ?? 3000}/healthz`).then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "src/main.js"]
