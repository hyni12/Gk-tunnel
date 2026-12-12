import { Activity, Bell, Clock, Cloud, Cpu, Database, Gauge, HardDrive, MemoryStick, UserCheck, Users, UserX, Wifi } from "lucide-react";
import { LocalTime } from "@/components/local-time";
import { PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { accountService } from "@/lib/server/accounts";
import { AUDIT_LABELS, type AuditAction } from "@/lib/server/audit";
import { db } from "@/lib/server/db";
import { formatBytes, formatUptime, readServerStats, readServiceStates } from "@/lib/server/monitor";
import { getSshProvider } from "@/lib/server/ssh";
import { requireAdmin } from "@/lib/server/session";

export const metadata = { title: "Overview" };

const GROUPS = [
  { title: "Accounts", cards: [
    { label: "Total SSH accounts", icon: Users, note: "Needs the SSH Accounts module" },
    { label: "Active accounts", icon: UserCheck, note: "Needs the SSH Accounts module" },
    { label: "Currently connected users", icon: Wifi, note: "Needs live server integration" },
    { label: "Expired or suspended accounts", icon: UserX, note: "Needs the SSH Accounts module" },
  ] },
  { title: "Traffic", cards: [
    { label: "Total bandwidth consumed", icon: Gauge, note: "Needs the Bandwidth module" },
    { label: "Remaining bandwidth", icon: Database, note: "Needs the Bandwidth module" },
    { label: "CloudFront data transfer", icon: Cloud, note: "Needs the CloudFront module" },
  ] },
  { title: "Server", cards: [
    { label: "Server CPU usage", icon: Cpu, note: "Needs the Server Monitoring module" },
    { label: "Server uptime", icon: Clock, note: "Needs the Server Monitoring module" },
    { label: "RAM usage", icon: MemoryStick, note: "Needs the Server Monitoring module" },
    { label: "Disk usage", icon: HardDrive, note: "Needs the Server Monitoring module" },
  ] },
];

export default async function OverviewPage() {
  await requireAdmin();
  const counts = await accountService().counts();
  // Only figures backed by real records get a value; everything else stays unavailable.
  const known: Record<string, number> = {
    "Total SSH accounts": counts.total, "Active accounts": counts.active, "Expired or suspended accounts": counts.inactive,
  };
  const stats = await readServerStats();
  const services = await readServiceStates();
  const pct = (used: number | null, total: number | null) => (used === null || !total ? null : `${Math.round((used / total) * 100)}%`);
  let connected: number | null = null;
  try { const p = getSshProvider(); if (p.live) connected = (await p.listSessions()).length; } catch {}
  let totalUsed: number | null = null;
  try { const p = getSshProvider(); const u = p.live ? await p.getUsage() : null; if (u) totalUsed = u.reduce((n, x) => n + x.bytes, 0); } catch {}
  const measured: Record<string, { value: string | null; note: string }> = {
    "Currently connected users": { value: connected === null ? null : String(connected), note: "Live SSH sessions counted on the server" },
    "Server CPU usage": { value: stats.cpuPercent === null ? null : `${stats.cpuPercent}%`, note: stats.load1 === null ? "Measured now" : `Measured now. Load average ${stats.load1}` },
    "Total bandwidth consumed": { value: totalUsed === null ? null : formatBytes(totalUsed), note: "Sum of what the server counted for all accounts since each was created or last reset" },
    "Server uptime": { value: stats.uptimeSeconds === null ? null : formatUptime(stats.uptimeSeconds), note: "Time since the server last started" },
    "RAM usage": { value: pct(stats.memUsedBytes, stats.memTotalBytes), note: stats.memUsedBytes === null || stats.memTotalBytes === null ? "" : `${formatBytes(stats.memUsedBytes)} of ${formatBytes(stats.memTotalBytes)}${stats.swapUsedBytes ? `, swap in use ${formatBytes(stats.swapUsedBytes)}` : ""}` },
    "Disk usage": { value: pct(stats.diskUsedBytes, stats.diskTotalBytes), note: stats.diskUsedBytes === null || stats.diskTotalBytes === null ? "" : `${formatBytes(stats.diskUsedBytes)} of ${formatBytes(stats.diskTotalBytes)}` },
  };
  const activity = await db.auditLog.findMany({ orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 8 });

  return (
    <>
      <PageHeader title="Overview" description="A dash means that figure is not measured yet. It does not mean zero." />
      {GROUPS.map((group) => (
        <section key={group.title} className="mb-6">
          <h2 className="mb-3 font-mono text-xs uppercase tracking-wider text-muted-foreground">{group.title}</h2>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {group.cards.map((card) => card.label in known
              ? <StatCard key={card.label} {...card} value={String(known[card.label])} note="Counted from the dashboard database" />
              : card.label in measured && measured[card.label].value !== null
                ? <StatCard key={card.label} {...card} value={measured[card.label].value} note={measured[card.label].note} />
                : <StatCard key={card.label} {...card} value={null} />)}
          </div>
        </section>
      ))}

      <section className="mb-6">
        <h2 className="mb-3 font-mono text-xs uppercase tracking-wider text-muted-foreground">Services</h2>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
          {services.map((sv) => (
            <Card key={sv.name} className="p-4" data-testid="service-card">
              <h3 className="text-sm text-muted-foreground">{sv.label}</h3>
              <p className={`mt-3 font-mono text-lg font-semibold ${sv.state === "active" ? "" : "text-destructive"}`}>{sv.state === "active" ? "Running" : sv.state === "unknown" ? "Unknown" : sv.state === "failed" ? "Failed" : "Stopped"}</p>
              <p className="mt-2 font-mono text-xs text-muted-foreground">{sv.name}</p>
            </Card>
          ))}
        </div>
      </section>

      <div className="grid gap-3 lg:grid-cols-5">
        <Card className="min-w-0 lg:col-span-3">
          <CardHeader><CardTitle>Recent activity</CardTitle><CardDescription>Administrator events recorded by this dashboard.</CardDescription></CardHeader>
          {activity.length === 0 ? (
            <CardContent className="text-sm text-muted-foreground"><Activity className="mb-2 size-5" />No activity recorded yet.</CardContent>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="sr-only"><tr><th>Event</th><th>When</th></tr></thead>
                <tbody className="divide-y">
                  {activity.map((entry) => (
                    <tr key={entry.id}>
                      <td className="px-5 py-3">
                        {AUDIT_LABELS[entry.action as AuditAction] ?? entry.action}
                        {entry.action.startsWith("account.") && entry.detail && <span className="block font-mono text-xs text-muted-foreground">{entry.detail}</span>}
                        {entry.ipAddress && entry.ipAddress !== "direct" && <span className="block font-mono text-xs text-muted-foreground">{entry.ipAddress}</span>}
                      </td>
                      <td className="px-5 py-3 text-right text-xs text-muted-foreground"><LocalTime iso={entry.createdAt.toISOString()} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
        <Card className="lg:col-span-2">
          <CardHeader><CardTitle>System notifications</CardTitle></CardHeader>
          <CardContent className="text-sm text-muted-foreground">
            <Bell className="mb-2 size-5" />Notifications are not active yet. This area is reserved for a future phase, so an empty list here does not mean the server has no problems.
          </CardContent>
        </Card>
      </div>
    </>
  );
}
