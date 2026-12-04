import type { ReactNode } from "react";
import { Shell } from "@/components/shell";
import { ThemeSync } from "@/components/theme-provider";
import { requireAdmin } from "@/lib/server/session";
import type { Theme } from "@/lib/validation";

export default async function DashboardLayout({ children }: { children: ReactNode }) {
  const admin = await requireAdmin();
  return (
    <Shell name={admin.displayName}>
      <ThemeSync preference={admin.themePreference as Theme} />
      {children}
    </Shell>
  );
}
