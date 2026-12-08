import { PageHeader } from "@/components/page-header";
import { RepairButton } from "@/components/sessions-actions";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { accountService } from "@/lib/server/accounts";
import { requireAdmin } from "@/lib/server/session";
import { getSshProvider } from "@/lib/server/ssh";

export const metadata = { title: "Server sync" };
export const dynamic = "force-dynamic";

export default async function SyncPage() {
  await requireAdmin();
  const report = getSshProvider().live ? await accountService().syncReport().catch(() => null) : null;
  const clean = report && report.missingOnServer.length === 0 && report.drift.length === 0 && report.notInDashboard.length === 0;
  return (
    <>
      <PageHeader title="Server sync" description="Compares the accounts recorded in this dashboard with the accounts that really exist on the server. Nothing changes until you press a button." />
      {report === null ? (
        <Card><CardContent className="py-6 text-sm text-muted-foreground">The server could not be read, so no comparison is possible.</CardContent></Card>
      ) : (
        <div className="space-y-4">
          <p className="text-sm text-muted-foreground" data-testid="sync-summary">{clean ? `All ${report.checked} accounts match the server.` : `Checked ${report.checked} dashboard accounts. Differences found:`}</p>
          {report.missingOnServer.length > 0 && (
            <Card><CardHeader><CardTitle>In the dashboard, missing on the server</CardTitle><CardDescription>These customers cannot log in. Typical cause: records made before real accounts existed. Remove the record, then create the account again to give the customer a working login.</CardDescription></CardHeader>
              <CardContent className="space-y-2">{report.missingOnServer.map((u) => <div key={u} className="flex items-center justify-between gap-3"><span className="font-mono text-sm">{u}</span><RepairButton username={u} action="forget" label="Remove record" danger /></div>)}</CardContent></Card>
          )}
          {report.drift.length > 0 && (
            <Card><CardHeader><CardTitle>Settings differ</CardTitle><CardDescription>The dashboard record wins: pressing the button applies its expiry, limit and suspension to the server.</CardDescription></CardHeader>
              <CardContent className="space-y-3">{report.drift.map((d) => <div key={d.username} className="flex items-start justify-between gap-3"><div><span className="font-mono text-sm">{d.username}</span><ul className="text-xs text-muted-foreground">{d.problems.map((p) => <li key={p}>{p}</li>)}</ul></div><RepairButton username={d.username} action="push" label="Apply dashboard settings" /></div>)}</CardContent></Card>
          )}
          {report.notInDashboard.length > 0 && (
            <Card><CardHeader><CardTitle>On the server, not in the dashboard</CardTitle><CardDescription>Accounts in the managed group that this dashboard does not know about. Only accounts in that group are ever listed or removed.</CardDescription></CardHeader>
              <CardContent className="space-y-2">{report.notInDashboard.map((u) => <div key={u} className="flex items-center justify-between gap-3"><span className="font-mono text-sm">{u}</span><RepairButton username={u} action="remove-from-server" label="Remove from server" danger /></div>)}</CardContent></Card>
          )}
        </div>
      )}
    </>
  );
}
