import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { AccountActions } from "@/components/accounts/actions";
import { LimitBadge, StatusBadge } from "@/components/accounts/parts";
import { ResetUsageButton } from "@/components/accounts/reset-usage";
import { LocalTime } from "@/components/local-time";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatAllowance, formatBytes, todayUtc } from "@/lib/accounts";
import { AccountError } from "@/lib/server/account-service";
import { accountService, parseId } from "@/lib/server/accounts";
import { requireAdmin } from "@/lib/server/session";
import { ExpiryForm, LimitsForm, ResetPasswordForm } from "./forms";

export const metadata = { title: "Account details" };

const unavailable = <Badge className="border-dashed">Not available</Badge>;

function Section({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  return <Card><CardHeader><CardTitle>{title}</CardTitle><CardDescription>{description}</CardDescription></CardHeader><CardContent>{children}</CardContent></Card>;
}

function nextDay(date: string) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

export default async function AccountPage({ params }: { params: Promise<{ id: string }> }) {
  await requireAdmin();
  const id = parseId((await params).id);
  if (!id) notFound();
  const account = await accountService().get(id).catch((error) => {
    if (error instanceof AccountError && error.status === 404) notFound();
    throw error;
  });
  const later = nextDay(account.expiryDate);
  const minExtension = later > todayUtc() ? later : todayUtc();

  const facts: [string, ReactNode][] = [
    ["Username", account.username],
    ["Status", <span key="s"><StatusBadge status={account.status} /><LimitBadge show={account.overLimit} /></span>],
    ["Created", <LocalTime key="c" iso={account.createdAt} />],
    ["Expiry date", `${account.expiryDate} (end of day, UTC)${account.expired ? " · passed" : ""}`],
    ["Bandwidth allowance", formatAllowance(account.bandwidthLimitGb)],
    ["Current usage", account.bandwidthUsedBytes === null ? unavailable : <span key="u" className="flex flex-wrap items-center gap-3">{formatBytes(account.bandwidthUsedBytes)}<ResetUsageButton id={account.id} username={account.username} /></span>],
    ["Maximum simultaneous connections", account.maxConnections],
    ["Current connections", account.currentConnections ?? unavailable],
    ["Password last set", <LocalTime key="p" iso={account.passwordChangedAt} />],
  ];

  return (
    <>
      <Link href="/accounts" className="mb-3 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4" />All accounts</Link>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h1 className="break-all font-mono text-xl font-semibold">{account.username}</h1>
        <AccountActions id={account.id} username={account.username} suspended={account.status === "suspended"} afterDelete="/accounts" />
      </div>
      <div className="grid items-start gap-3 lg:grid-cols-2">
        <Card className="lg:col-span-2">
          <CardHeader><CardTitle>Details</CardTitle></CardHeader>
          <CardContent>
            <dl className="divide-y text-sm">
              {facts.map(([k, v]) => <div key={k} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5"><dt className="text-muted-foreground">{k}</dt><dd className="break-all">{v}</dd></div>)}
            </dl>
            {account.description && <p className="mt-3 whitespace-pre-wrap break-words border-t pt-3 text-sm">{account.description}</p>}
          </CardContent>
        </Card>
        <Section title="Allowance, connections and notes" description="Change this account's limits.">
          <LimitsForm key={`${account.bandwidthLimitGb}-${account.maxConnections}-${account.description}`} account={account} />
        </Section>
        <div className="space-y-3">
          <Section title="Extend expiry" description="Choose a date later than the current expiry."><ExpiryForm id={account.id} min={minExtension} /></Section>
          <Section title="Reset password" description="Replaces the current password."><ResetPasswordForm id={account.id} /></Section>
        </div>
      </div>
    </>
  );
}
