# ─── Stage 1: Dependencies ───────────────────────────────────────────────────
FROM node:20-alpine AS deps

# Install libc compatibility for native modules (bcryptjs, etc.)
RUN apk add --no-cache libc6-compat

WORKDIR /app

# Copy package files and install production + dev deps
COPY package.json package-lock.json ./
RUN npm ci

# ─── Stage 2: Builder ────────────────────────────────────────────────────────
FROM node:20-alpine AS builder

RUN apk add --no-cache libc6-compat

WORKDIR /app

# Bring in installed node_modules from deps stage
COPY --from=deps /app/node_modules ./node_modules

# Copy the rest of the source
COPY . .

# Set NODE_ENV to production for the build step.
# All NEXT_PUBLIC_ vars that are baked into the client bundle at build time
# must be provided here as build args.
ARG NEXT_PUBLIC_BASE_URL
ARG NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY
ARG NEXT_PUBLIC_RAZORPAY_KEY_ID
ARG NEXT_PUBLIC_GOOGLE_MAPS_API_KEY

ENV NEXT_PUBLIC_BASE_URL=$NEXT_PUBLIC_BASE_URL
ENV NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=$NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY
ENV NEXT_PUBLIC_RAZORPAY_KEY_ID=$NEXT_PUBLIC_RAZORPAY_KEY_ID
ENV NEXT_PUBLIC_GOOGLE_MAPS_API_KEY=$NEXT_PUBLIC_GOOGLE_MAPS_API_KEY
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1

# Build the Next.js application
RUN npm run build

# Ensure standalone output contains pg, drizzle-orm, and their lockfile-pinned
# transitive runtime dependencies required by scripts/migrate.js.
RUN node -e "\
  const fs = require('fs'); \
  const path = require('path'); \
  const srcRoot = path.join('/app', 'node_modules'); \
  const dstRoot = path.join('/app', '.next', 'standalone', 'node_modules'); \
  const seen = new Set(); \
  function copyPkg(pkg) { \
  if (seen.has(pkg)) return; \
  const pkgJsonPath = path.join(srcRoot, pkg, 'package.json'); \
  if (!fs.existsSync(pkgJsonPath)) return; \
  seen.add(pkg); \
  const dst = path.join(dstRoot, pkg); \
  if (!fs.existsSync(dst)) { \
  fs.mkdirSync(path.dirname(dst), { recursive: true }); \
  fs.cpSync(path.join(srcRoot, pkg), dst, { recursive: true }); \
  } \
  const meta = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8')); \
  for (const dep of Object.keys(meta.dependencies || {})) copyPkg(dep); \
  } \
  copyPkg('pg'); \
  copyPkg('drizzle-orm'); \
  console.log('Copied/verified migrator deps:', seen.size); \
  " && node -e "\
  const fs = require('fs'); \
  const path = require('path'); \
  const dstRoot = '/app/.next/standalone/node_modules'; \
  for (const pkg of ['pg', 'drizzle-orm']) { \
  if (!fs.existsSync(path.join(dstRoot, pkg, 'package.json'))) { \
  throw new Error('Missing in standalone node_modules: ' + pkg); \
  } \
  } \
  if (!fs.existsSync(path.join(dstRoot, 'drizzle-orm/node-postgres/migrator.cjs'))) { \
  throw new Error('Missing drizzle-orm/node-postgres/migrator.cjs in standalone'); \
  } \
  console.log('Standalone migrator files verified OK.'); \
  "

# ─── Stage 3: Runner ─────────────────────────────────────────────────────────
FROM node:20-alpine AS runner

RUN apk upgrade --no-cache \
  && apk add --no-cache libc6-compat \
  && rm -rf /usr/local/lib/node_modules/npm \
  /usr/local/lib/node_modules/corepack \
  /usr/local/bin/npm \
  /usr/local/bin/npx \
  /usr/local/bin/corepack \
  /usr/local/bin/yarn \
  /usr/local/bin/yarnpkg \
  /opt/yarn*

WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1

# Create a non-root user for security
RUN addgroup --system --gid 1001 nodejs \
  && adduser  --system --uid 1001 nextjs

# Copy only the files needed to run the server
COPY --from=builder /app/public         ./public
COPY --from=builder /app/next.config.mjs ./next.config.mjs
COPY --from=builder /app/package.json    ./package.json

# Copy the standalone output and static assets produced by next build
# NOTE: This requires output: 'standalone' in next.config.mjs.
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static     ./.next/static
COPY --from=builder --chown=nextjs:nodejs /app/drizzle          ./drizzle
COPY --from=builder --chown=nextjs:nodejs /app/scripts/migrate.js ./scripts/migrate.js
COPY --from=builder --chown=nextjs:nodejs /app/docker-entrypoint.sh ./docker-entrypoint.sh

# Guarantee LF line endings, ownership, and execute bit (safe for Windows checkouts)
RUN sed -i 's/\r$//' /app/docker-entrypoint.sh \
  && chown nextjs:nodejs /app/docker-entrypoint.sh \
  && chmod 755 /app/docker-entrypoint.sh

USER nextjs

# Next.js application port (exposed internally through Docker)
EXPOSE 3000

ENV PORT=3000
ENV HOSTNAME="0.0.0.0"

# Container healthcheck used by Docker Compose / deploy job health wait loop.
# Allows 60s start period for startup PostgreSQL migrations + Next.js boot.
HEALTHCHECK --interval=15s --timeout=5s --start-period=60s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/maintenance/status').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

# Run pending PostgreSQL migrations (with advisory lock) before starting Next.js.
# Set SKIP_DB_MIGRATE=true to bypass migrations in an emergency.
ENTRYPOINT ["./docker-entrypoint.sh"]
CMD ["node", "server.js"]
