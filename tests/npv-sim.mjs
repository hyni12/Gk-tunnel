// Simulates NPV Tunnel SSH-Payload: send HTTP payload, read the HTTP reply, then speak raw bytes (used as an ssh ProxyCommand).
import net from "node:net";
const [host, port, path = "/ws"] = process.argv.slice(2);
const s = net.connect(Number(port), host);
let buf = Buffer.alloc(0), open = false;
s.on("connect", () => s.write(`GET ${path} HTTP/1.1\r\nHost: gktunnel.duckdns.org\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n`));
s.on("data", (d) => {
  if (open) return void process.stdout.write(d);
  buf = Buffer.concat([buf, d]); const i = buf.indexOf("\r\n\r\n"); if (i < 0) return;
  if (!buf.subarray(0, 40).toString().startsWith("HTTP/1.1 101")) { process.stderr.write("handshake refused: " + buf.subarray(0, 30).toString().split("\r\n")[0] + "\n"); process.exit(3); }
  open = true; process.stdin.pipe(s); const rest = buf.subarray(i + 4); if (rest.length) process.stdout.write(rest);
});
s.on("close", () => process.exit(0)); s.on("error", () => process.exit(4));
