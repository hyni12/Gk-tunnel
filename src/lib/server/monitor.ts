import "server-only";
import { execFile } from "node:child_process";
import { readFile, statfs } from "node:fs/promises";
import { promisify } from "node:util";

const run = promisify(execFile);

export type ServerStats = {
  cpuPercent: number | null;
  load1: number | null;
  memUsedBytes: number | null;
  memTotalBytes: number | null;
  swapUsedBytes: number | null;
  diskUsedBytes: number | null;
  diskTotalBytes: number | null;
  uptimeSeconds: number | null;
};
export type ServiceState = { name: string; label: string; state: "active" | "inactive" | "failed" | "unknown" };

/** The services the customer path depends on. Names are fixed; nothing is taken from a request. */
export const WATCHED_SERVICES = [
  { name: "nginx", label: "Nginx (port 80/443)" },
  { name: "gk-tunnel-ws", label: "WebSocket gateway" },
  { name: "gktunnel-sshd", label: "Customer SSH (port 2222)" },
  { name: "gk-tunnel", label: "Dashboard" },
  { name: "gk-tunnel-helper", label: "Account helper" },
] as const;

async function cpuSample(): Promise<{ idle: number; total: number } | null> {
  try {
    const line = (await readFile("/proc/stat", "utf8")).split("\n")[0].trim().split(/\s+/).slice(1).map(Number);
    if (line.length < 5 || line.some(Number.isNaN)) return null;
    const idle = line[3] + (line[4] ?? 0);
    return { idle, total: line.reduce((a, b) => a + b, 0) };
  } catch { return null; }
}

/** Real figures from /proc and the file system; any value that cannot be read stays null (never guessed). */
export async function readServerStats(): Promise<ServerStats> {
  const out: ServerStats = { cpuPercent: null, load1: null, memUsedBytes: null, memTotalBytes: null, swapUsedBytes: null, diskUsedBytes: null, diskTotalBytes: null, uptimeSeconds: null };
  try {
    const a = await cpuSample(); await new Promise((r) => setTimeout(r, 250)); const b = await cpuSample();
    if (a && b && b.total > a.total) out.cpuPercent = Math.round((1 - (b.idle - a.idle) / (b.total - a.total)) * 1000) / 10;
  } catch {}
  try { out.load1 = Number((await readFile("/proc/loadavg", "utf8")).split(" ")[0]); } catch {}
  try {
    const m = Object.fromEntries((await readFile("/proc/meminfo", "utf8")).split("\n").filter(Boolean).map((l) => { const [k, v] = l.split(":"); return [k, Number.parseInt(v, 10) * 1024]; }));
    if (m.MemTotal && m.MemAvailable !== undefined) { out.memTotalBytes = m.MemTotal; out.memUsedBytes = m.MemTotal - m.MemAvailable; }
    if (m.SwapTotal !== undefined && m.SwapFree !== undefined) out.swapUsedBytes = m.SwapTotal - m.SwapFree;
  } catch {}
  try { const s = await statfs("/"); out.diskTotalBytes = s.blocks * s.bsize; out.diskUsedBytes = (s.blocks - s.bfree) * s.bsize; } catch {}
  try { out.uptimeSeconds = Math.floor(Number((await readFile("/proc/uptime", "utf8")).split(" ")[0])); } catch {}
  for (const k of Object.keys(out) as (keyof ServerStats)[]) if (typeof out[k] === "number" && !Number.isFinite(out[k] as number)) out[k] = null;
  return out;
}

export async function readServiceStates(): Promise<ServiceState[]> {
  return Promise.all(WATCHED_SERVICES.map(async ({ name, label }) => {
    try {
      const { stdout } = await run("systemctl", ["is-active", `${name}.service`], { timeout: 3000 });
      const s = stdout.trim();
      return { name, label, state: s === "active" ? "active" : s === "failed" ? "failed" : "inactive" } as ServiceState;
    } catch (e) {
      const s = String((e as { stdout?: string }).stdout ?? "").trim();
      if (s === "inactive" || s === "failed" || s === "activating" || s === "deactivating") return { name, label, state: s === "failed" ? "failed" : "inactive" } as ServiceState;
      return { name, label, state: "unknown" } as ServiceState;
    }
  }));
}

export function formatBytes(n: number): string {
  const u = ["B", "KB", "MB", "GB", "TB"]; let i = 0; let v = n;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return `${v.toFixed(i === 0 ? 0 : 1)} ${u[i]}`;
}
export function formatUptime(s: number): string {
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  return d > 0 ? `${d}d ${h}h` : h > 0 ? `${h}h ${m}m` : `${m}m`;
}
