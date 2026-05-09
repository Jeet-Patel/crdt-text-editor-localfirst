FROM oven/bun:1.3-alpine AS builder
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY . .
RUN bun run build

FROM oven/bun:1.3-alpine
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --production --frozen-lockfile
COPY server ./server
COPY --from=builder /app/dist ./dist

ENV PORT=9000
ENV SIGNAL_PATH=/signal
EXPOSE 9000

CMD ["bun", "run", "server/signaling.ts"]
