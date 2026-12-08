// GK Tunnel gateway: HTTP "101 Switching Protocols" handshake, then a raw byte pipe to the customer sshd.
// NPV Tunnel (SSH-Payload) sends an HTTP payload, reads the HTTP reply, then speaks raw SSH on the same socket.
// This is NOT a general proxy: the destination is fixed to 127.0.0.1:2222 and cannot be chosen by the client.
// No dependencies. Never logs request bodies or tunnelled data.
import http from "node:http";
import net from "node:net";
import crypto from "node:crypto";

const env = process.env;
const LISTEN_HOST = env.GK_GW_HOST ?? "127.0.0.1";
const LISTEN_PORT = Number(env.GK_GW_PORT ?? 8080);
const TARGET_HOST = "127.0.0.1"; // fixed on purpose
const TARGET_PORT = Number(env.GK_TARGET_PORT ?? 2222); // overridable only for tests
const PATH = "/ws";
const MAX_CONN = Number(env.GK_GW_MAX_CONN ?? 100);
const CONNECT_MS = Number(env.GK_GW_CONNECT_MS ?? 5000);
const IDLE_MS = Number(env.GK_GW_IDLE_MS ?? 15 * 60_000);
const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

let active = 0;
const log = (m) => console.log(`${new Date().toISOString()} ${m}`);

const server = http.createServer((req, res) => {
  res.writeHead(404, { "Content-Type": "text/plain", Connection: "close" });
  res.end("Not found\n");
});
server.headersTimeout = 10_000;
server.requestTimeout = 10_000;
server.maxHeadersCount = 50;
server.maxRequestsPerSocket = 1;

server.on("upgrade", (req, socket, head) => {
  const who = String(req.headers["x-real-ip"] ?? socket.remoteAddress ?? "?").slice(0, 45);
  const refuse = (code, text) => { socket.end(`HTTP/1.1 ${code} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`); };
  const path = (req.url ?? "").split("?")[0];
  if (path !== PATH || String(req.headers.upgrade ?? "").toLowerCase() !== "websocket") { log(`refused ${who} path/upgrade`); return refuse(404, "Not Found"); }
  if (active >= MAX_CONN) { log(`refused ${who} busy`); return refuse(503, "Service Unavailable"); }
  active++;
  const started = Date.now();
  let up = 0, down = 0, done = false, opened = false;
  const upstream = net.connect({ host: TARGET_HOST, port: TARGET_PORT });
  upstream.setNoDelay(true); socket.setNoDelay(true);
  const finish = (why) => {
    if (done) return; done = true; active--;
    socket.destroy(); upstream.destroy();
    log(`closed ${who} after ${Math.round((Date.now() - started) / 1000)}s up=${up}B down=${down}B (${why})`);
  };
  const connectTimer = setTimeout(() => { if (!opened) { if (!socket.destroyed) refuse(502, "Bad Gateway"); finish("target connect timeout"); } }, CONNECT_MS);
  upstream.once("connect", () => {
    opened = true; clearTimeout(connectTimer);
    if (done) return;
    const key = req.headers["sec-websocket-key"];
    const accept = typeof key === "string" ? `Sec-WebSocket-Accept: ${crypto.createHash("sha1").update(key + GUID).digest("base64")}\r\n` : "";
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n${accept}\r\n`);
    log(`open ${who}`);
    if (head && head.length) { upstream.write(head); up += head.length; }
    socket.on("data", (d) => (up += d.length)); upstream.on("data", (d) => (down += d.length));
    socket.pipe(upstream); upstream.pipe(socket);
    socket.setTimeout(IDLE_MS); upstream.setTimeout(IDLE_MS);
    socket.on("timeout", () => finish("idle timeout")); upstream.on("timeout", () => finish("idle timeout"));
  });
  upstream.on("error", (e) => { clearTimeout(connectTimer); if (!opened && !socket.destroyed) refuse(502, "Bad Gateway"); finish(`target error ${e.code ?? ""}`); });
  upstream.on("close", () => { clearTimeout(connectTimer); finish("target closed"); });
  socket.on("error", () => finish("client error"));
  socket.on("close", () => { clearTimeout(connectTimer); finish("client closed"); });
});
server.on("clientError", (_e, socket) => { if (socket.writable) socket.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n"); });
server.listen(LISTEN_PORT, LISTEN_HOST, () => log(`gateway listening on ${LISTEN_HOST}:${LISTEN_PORT} -> ${TARGET_HOST}:${TARGET_PORT}`));
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => { server.close(); setTimeout(() => process.exit(0), 200).unref(); });
