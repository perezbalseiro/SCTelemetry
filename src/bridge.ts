// SC Telemetry Panel bridge: runs on the gaming PC, talks to the game's telemetry service on
// localhost, and serves the touch panel to your phone or tablet over the local network.
//
//   npm start -- [--passphrase X] [--game 127.0.0.1:2942] [--port 8420] [--game-dir "D:\\...\\LIVE"]
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import qrcode from "qrcode-terminal";
import { WebSocketServer, WebSocket } from "ws";
import { GameLink } from "./game-link.js";
import { findGamePassphrase } from "./passphrase.js";
import { DEFAULT_GAME_ADDR } from "./proto.js";

const { values: args } = parseArgs({
  options: {
    passphrase: { type: "string" },
    game: { type: "string", default: process.env.SC_TELEMETRY_ADDR ?? DEFAULT_GAME_ADDR },
    port: { type: "string", default: process.env.PANEL_PORT ?? "8420" },
    "game-dir": { type: "string", multiple: true, default: [] },
    "new-token": { type: "boolean", default: false },
  },
});

const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "web");
const configFile = path.join(os.homedir(), ".sc-telemetry-panel.json");

// ---- Pairing token: the phone must present it, so nobody else on the network can press keys.
function loadToken(): string {
  let cfg: { token?: string } = {};
  try {
    cfg = JSON.parse(fs.readFileSync(configFile, "utf8"));
  } catch {}
  if (!cfg.token || args["new-token"]) {
    cfg.token = crypto.randomBytes(12).toString("base64url");
    fs.writeFileSync(configFile, JSON.stringify(cfg, null, 2), { mode: 0o600 });
  }
  return cfg.token;
}
const token = loadToken();

// ---- Passphrase: argument, environment, then the game's profile.
function resolvePassphrase(): string {
  const given = args.passphrase ?? process.env.SC_TELEMETRY_PASSPHRASE;
  if (given) return given.trim();
  const found = findGamePassphrase(args["game-dir"]);
  if (found) {
    console.log(`Passphrase leída del perfil del juego (${found.file}).`);
    return found.passphrase;
  }
  console.warn(
    "No encuentro la passphrase. Cópiala en el juego (Opciones > Comms, FOIP, VR & Head Tracking > Game Telemetry Passphrase)\n" +
      'y arranca con:  npm start -- --passphrase "TU_PASSPHRASE"',
  );
  return "";
}

const link = new GameLink(args.game!, resolvePassphrase());

// ---- HTTP: static files of the web app.
const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};

const server = http.createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://x");
  let file = path.normalize(path.join(webRoot, decodeURIComponent(url.pathname)));
  if (!file.startsWith(webRoot)) {
    res.writeHead(403).end();
    return;
  }
  if (url.pathname === "/" || !path.extname(file)) file = path.join(webRoot, "index.html");
  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404).end("Not found");
      return;
    }
    res.writeHead(200, { "Content-Type": MIME[path.extname(file)] ?? "application/octet-stream", "Cache-Control": "no-cache" });
    res.end(data);
  });
});

// ---- WebSocket: frames out, button presses in.
const wss = new WebSocketServer({ noServer: true });

server.on("upgrade", (req, socket, head) => {
  const url = new URL(req.url ?? "/", "http://x");
  const given = url.searchParams.get("token") ?? "";
  const ok =
    url.pathname === "/ws" &&
    given.length === token.length &&
    crypto.timingSafeEqual(Buffer.from(given), Buffer.from(token));
  if (!ok) {
    socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
});

function send(ws: WebSocket, msg: unknown) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}
function broadcast(msg: unknown, skipIfBusy = false) {
  const data = JSON.stringify(msg);
  for (const ws of wss.clients) {
    if (ws.readyState !== WebSocket.OPEN) continue;
    if (skipIfBusy && ws.bufferedAmount > 256 * 1024) continue; // slow phone: drop this frame
    ws.send(data);
  }
}

let lastFrame: unknown = null;
link.on("frame", (frame) => {
  lastFrame = frame;
  broadcast({ t: "frame", f: frame }, true);
});
link.on("status", (status, detail) => {
  console.log(`[juego] ${status}${detail ? ` — ${detail}` : ""}`);
  broadcast({ t: "status", status, detail });
});
link.on("actions", (actions) => broadcast({ t: "actions", actions }));

wss.on("connection", (ws, req) => {
  console.log(`[panel] conectado ${req.socket.remoteAddress}`);
  send(ws, { t: "status", status: link.status, detail: link.detail });
  send(ws, { t: "actions", actions: link.actions });
  if (lastFrame) send(ws, { t: "frame", f: lastFrame });

  let recent: number[] = [];
  ws.on("message", async (raw) => {
    let msg: any;
    try {
      msg = JSON.parse(String(raw));
    } catch {
      return;
    }
    if (msg?.t !== "action" || typeof msg.name !== "string") return;

    // A button press on the panel. Keep a sane per-device rate.
    const now = Date.now();
    recent = recent.filter((t) => now - t < 1000);
    if (recent.length >= 10) return send(ws, { t: "result", id: msg.id, status: "RATE_LIMITED", message: "Demasiadas pulsaciones" });
    recent.push(now);

    const known = link.actions.length === 0 || link.actions.some((a) => a.action_name === msg.name);
    if (!known) return send(ws, { t: "result", id: msg.id, status: "UNKNOWN_ACTION", message: msg.name });

    const result = await link.trigger(msg.name, typeof msg.holdMs === "number" ? msg.holdMs : undefined);
    send(ws, { t: "result", id: msg.id, name: msg.name, ...result });
  });
  ws.on("close", () => console.log(`[panel] desconectado ${req.socket.remoteAddress}`));
});

// ---- Start
function lanAddresses(): string[] {
  const out: string[] = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list ?? []) if (a.family === "IPv4" && !a.internal) out.push(a.address);
  }
  return out;
}

const port = Number(args.port);
server.listen(port, "0.0.0.0", () => {
  link.start();
  const ips = lanAddresses();
  const urls = (ips.length ? ips : ["localhost"]).map((ip) => `http://${ip}:${port}/#token=${token}`);
  console.log("\nSC Telemetry Panel (no oficial)");
  console.log(`Juego: ${args.game}`);
  console.log("Abre esta dirección en el móvil o tablet (misma red Wi-Fi):");
  for (const u of urls) console.log(`  ${u}`);
  qrcode.generate(urls[0], { small: true }, (q: string) => console.log(q));
  console.log("Usa --new-token para invalidar los dispositivos emparejados.\n");
});

process.on("SIGINT", () => {
  link.stop();
  process.exit(0);
});
