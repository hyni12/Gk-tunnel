import { Plus, Search, Users } from "lucide-react";
import Link from "next/link";
import { AccountActions } from "@/components/accounts/actions";
import { LimitBadge, StatusBadge } from "@/components/accounts/parts";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { formatAllowance, formatBytes, STATUSES, type AccountView } from "@/lib/accounts";
import { accountService } from "@/lib/server/accounts";
import { requireAdmin } from "@/lib/server/session";
import { cn } from "@/lib/utils";

export const metadata = { title: "SSH Accounts" };

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

function Name({ account }: { account: AccountView }) {
  return <Link href={`/accounts/${account.id}`} className="break-all font-mono font-medium text-primary hover:underline">{account.username}</Link>;
}

function Actions({ account }: { account: AccountView }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button asChild variant="outline" size="sm"><Link href={`/accounts/${account.id}`} aria-label={`View ${account.username}`}>View</Link></Button>
      <AccountActions id={account.id} username={account.username} suspended={account.status === "suspended"} />
    </div>
  );
}

export default async function AccountsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdmin();
  const params = await searchParams;
  const query = first(params.q).slice(0, 32);
  const status = STATUSES.find((s) => s === first(params.status));
  const accounts = await accountService().list({ query, status });
  const filtered = Boolean(query || status);
  const href = (s?: string) => {
    const p = new URLSearchParams({ ...(query && { q: query }), ...(s && { status: s }) }).toString();
    return p ? `/accounts?${p}` : "/accounts";
  };

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <PageHeader title="SSH Accounts" description="Create and manage SSH accounts and their limits." />
        <Button asChild><Link href="/accounts/new"><Plus />New account</Link></Button>
      </div>
      <div className="mb-3 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <form action="/accounts" className="flex gap-2 lg:w-80" role="search">
          {status && <input type="hidden" name="status" value={status} />}
          <Input key={query} type="search" name="q" defaultValue={query} maxLength={32} placeholder="Search by username" aria-label="Search by username" />
          <Button type="submit" variant="outline" size="icon" aria-label="Search"><Search /></Button>
        </form>
        <nav aria-label="Filter by status" className="flex flex-wrap gap-1">
          {[undefined, ...STATUSES].map((s) => (
            <Link key={s ?? "all"} href={href(s)} aria-current={status === s ? "page" : undefined}
              className={cn("rounded-md border px-3 py-1.5 text-sm capitalize text-muted-foreground hover:bg-muted", status === s && "bg-muted font-medium text-foreground")}>
              {s ?? "all"}
            </Link>
          ))}
        </nav>
      </div>

      {accounts.length === 0 ? (
        <Card className="flex flex-col items-center border-dashed px-6 py-14 text-center text-sm text-muted-foreground">
          <Users className="mb-3 size-7" />
          {filtered ? <p>No accounts match. <Link href="/accounts" className="text-primary underline">Clear filters</Link></p> : <p>No SSH accounts yet.</p>}
        </Card>
      ) : (
        <>
          <Card className="hidden overflow-x-auto xl:block">
            <table className="w-full text-sm">
              <thead className="border-b text-left text-xs text-muted-foreground">
                <tr>{["Username", "Status", "Expiry", "Bandwidth allowance", "Data used", "Connection limit", "Actions"].map((h) => <th key={h} scope="col" className="px-4 py-3 font-medium">{h}</th>)}</tr>
              </thead>
              <tbody className="divide-y">
                {accounts.map((a) => (
                  <tr key={a.id}>
                    <td className="max-w-48 px-4 py-3"><Name account={a} /></td>
                    <td className="px-4 py-3"><StatusBadge status={a.status} /><LimitBadge show={a.overLimit} /></td>
                    <td className="whitespace-nowrap px-4 py-3 font-mono text-xs">{a.expiryDate}</td>
                    <td className="px-4 py-3">{formatAllowance(a.bandwidthLimitGb)}</td>
                    <td className="px-4 py-3 font-mono text-xs">{a.bandwidthUsedBytes === null ? "—" : formatBytes(a.bandwidthUsedBytes)}</td>
                    <td className="px-4 py-3">{a.maxConnections}</td>
                    <td className="px-4 py-3"><Actions account={a} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
          <ul className="grid gap-3 md:grid-cols-2 xl:hidden">
            {accounts.map((a) => (
              <li key={a.id}>
                <Card className="p-4">
                  <div className="flex items-start justify-between gap-2"><Name account={a} /><span><StatusBadge status={a.status} /><LimitBadge show={a.overLimit} /></span></div>
                  <dl className="my-3 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
                    {[["Expiry", a.expiryDate], ["Allowance", formatAllowance(a.bandwidthLimitGb)], ["Used", a.bandwidthUsedBytes === null ? "—" : formatBytes(a.bandwidthUsedBytes)], ["Connections", a.maxConnections]].map(([k, v]) => (
                      <div key={k}><dt className="text-muted-foreground">{k}</dt><dd className="mt-0.5 font-mono">{v}</dd></div>
                    ))}
                  </dl>
                  <Actions account={a} />
                </Card>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
