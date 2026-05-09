import express from "express";
import { existsSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ExpressPeerServer } from "peer";

const PORT = Number(process.env.PORT ?? 9000);
const SIGNAL_PATH = process.env.SIGNAL_PATH ?? "/signal";

const here = path.dirname(fileURLToPath(import.meta.url));
const STATIC_DIR = process.env.STATIC_DIR ?? path.resolve(here, "..", "dist");
const serveStatic = existsSync(path.join(STATIC_DIR, "index.html"));

const app = express();
const server = http.createServer(app);

const peerjs = ExpressPeerServer(server, {
  path: SIGNAL_PATH,
  allow_discovery: false,
  proxied: true,
});

app.use(peerjs);

if (serveStatic) {
  app.use(
    express.static(STATIC_DIR, {
      index: "index.html",
      maxAge: "1h",
      etag: true,
    }),
  );
}

peerjs.on("connection", (client) => {
  console.log(`[signaling] peer connected: ${client.getId()}`);
});
peerjs.on("disconnect", (client) => {
  console.log(`[signaling] peer disconnected: ${client.getId()}`);
});

server.listen(PORT, "0.0.0.0", () => {
  const wsPath = `${SIGNAL_PATH.replace(/\/$/, "")}/peerjs`;
  console.log(
    `[server] listening :${PORT}  ws=${wsPath}  static=${serveStatic ? STATIC_DIR : "(off — run `bun run build` to enable)"}`,
  );
});
