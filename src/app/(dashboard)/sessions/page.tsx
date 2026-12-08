import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { DisconnectButton } from "@/components/sessions-actions";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { accountService } from "@/lib/server/accounts";
import { formatUptime } from "@/lib/server/monitor";
import { requireAdmin } from "@/lib/server/session";
import { getSshProvider } from "@/lib/server/ssh";

export const metadata = { title: "Connections" };
export const dynamic = "force-dynamic";

export default async function SessionsPage() {
  await requireAdmin();
  const live = getSshProvider().live;
  const rows = live ? await accountService().sessions().catch(() => null) : null;
  return (
    <>
      <PageHeader title="Connections" description="Users connected to the SSH server right now. Measured on the server each time this page loads." />
      {rows === null ? (
        <Card><CardContent className="py-6 text-sm text-muted-foreground">Connections cannot be read: the account helper is not connected. Nothing is shown rather than a guess.</CardContent></Card>
      ) : rows.length === 0 ? (
        <Card><CardContent className="py-6 text-sm text-muted-foreground" data-testid="no-sessions">Nobody is connected right now.</CardContent></Card>
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full text-sm" data-testid="sessions-table">
            <thead><tr className="text-left text-xs text-muted-foreground"><th className="px-5 py-3">User</th><th className="px-5 py-3">Connections</th><th className="px-5 py-3">Connected for</th><th className="px-5 py-3" /></tr></thead>
            <tbody className="divide-y">
              {rows.map((r) => (
                <tr key={r.username}>
                  <td className="px-5 py-3 font-mono">{r.inDashboard ? <Link className="underline-offset-4 hover:underline" href={`/accounts?q=${r.username}`}>{r.username}</Link> : r.username}{!r.inDashboard && <Badge className="ml-2 border-dashed">Not in dashboard</Badge>}</td>
                  <td className="px-5 py-3">{r.connections}</td>
                  <td className="px-5 py-3">{formatUptime(r.longestSeconds)}</td>
                  <td className="px-5 py-3 text-right"><DisconnectButton username={r.username} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </>
  );
}
