# One service: builds the React app, then runs the API which also serves the built app.
FROM node:22-bookworm-slim AS web
WORKDIR /web
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY index.html vite.config.ts tsconfig.json tsconfig.app.json tsconfig.node.json tailwind.config.ts postcss.config.js components.json ./
COPY public ./public
COPY src ./src
RUN npm run build

FROM node:22-bookworm-slim
# postgresql is the fallback database used when DATABASE_URL is not set.
# Railway builds sometimes fail reaching deb.debian.org over IPv6, so prefer IPv4.
RUN printf 'Acquire::ForceIPv4 "true";\n' > /etc/apt/apt.conf.d/99force-ipv4 \
  && apt-get update -y \
  && apt-get install -y --no-install-recommends openssl ca-certificates postgresql \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app/server
# devDependencies are needed at runtime for the Prisma CLI and tsx, so install before NODE_ENV=production.
COPY server/package.json server/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY server/prisma.config.ts ./
COPY server/prisma ./prisma
RUN npx prisma generate
COPY server/tsconfig.json ./
COPY server/src ./src
COPY server/scripts ./scripts
RUN sed -i 's/\r$//' scripts/docker-start.sh
COPY --from=web /web/dist /app/dist

ENV NODE_ENV=production
# Fee due dates are built from local midnight and stored as DATE columns, so keep the server on UTC.
ENV TZ=UTC
EXPOSE 4000
CMD ["sh", "scripts/docker-start.sh"]
