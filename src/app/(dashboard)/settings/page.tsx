import type { ReactNode } from "react";
import { LocalTime } from "@/components/local-time";
import { PageHeader } from "@/components/page-header";
import { ThemeSelector } from "@/components/theme-selector";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { cookieSecure, MAX_ATTEMPTS_PER_IP, RATE_WINDOW_MS, SESSION_IDLE_MS, SESSION_MAX_AGE_MS } from "@/lib/server/config";
import { requireAdmin } from "@/lib/server/session";
import { getSshProvider } from "@/lib/server/ssh";
import pkg from "../../../../package.json";
import { PasswordForm, ProfileForm } from "./forms";

export const metadata = { title: "Settings" };

function Section({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  return <Card><CardHeader><CardTitle>{title}</CardTitle><CardDescription>{description}</CardDescription></CardHeader><CardContent>{children}</CardContent></Card>;
}

function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="divide-y text-sm">
      {rows.map(([term, value]) => (
        <div key={term} className="flex flex-wrap justify-between gap-x-4 gap-y-1 py-2.5 first:pt-0 last:pb-0">
          <dt className="text-muted-foreground">{term}</dt><dd className="font-mono text-xs leading-5">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export default async function SettingsPage() {
  const admin = await requireAdmin();
  const secure = cookieSecure();
  return (
    <>
      <PageHeader title="Settings" description="Appearance, your administrator account and application details." />
      <div className="space-y-3">
        <Section title="Theme" description="Saved to your account and applied when you sign in."><ThemeSelector labelled /></Section>
        <Section title="Administrator profile" description="This installation has exactly one administrator.">
          <ProfileForm username={admin.username} displayName={admin.displayName} />
          <div className="mt-5 border-t pt-4"><Facts rows={[
            ["Created", <LocalTime key="c" iso={admin.createdAt.toISOString()} />],
            ["Password last changed", <LocalTime key="p" iso={admin.passwordChangedAt.toISOString()} />],
          ]} /></div>
        </Section>
        <Section title="Change password" description="Changing it signs out every other session."><PasswordForm /></Section>
        <div className="grid gap-3 lg:grid-cols-2">
          <Section title="Application" description="Build information.">
            <Facts rows={[["Name", "GK Tunnel"], ["Version", pkg.version], ["Phase", "2 · SSH accounts"]]} />
          </Section>
          <Section title="System configuration" description="Read only. Set through environment variables on the server.">
            <Facts rows={[
              ["Mode", process.env.NODE_ENV],
              ["Node.js", process.version],
              ["Database", "SQLite"],
              ["SSH provider", getSshProvider().name === "mock" ? "Mock (simulation, no server changes)" : "Disabled (changes refused)"],
              ["Secure cookies", secure ? "On" : "Off (local testing only)"],
              ["Trusted proxy", process.env.TRUST_PROXY === "true" ? "On" : "Off"],
              ["Session limit", `${SESSION_MAX_AGE_MS / 3_600_000} h, ${SESSION_IDLE_MS / 3_600_000} h idle`],
              ["Sign-in limit", `${MAX_ATTEMPTS_PER_IP} per ${RATE_WINDOW_MS / 60_000} min`],
            ]} />
          </Section>
        </div>
      </div>
    </>
  );
}
