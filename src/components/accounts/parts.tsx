import { FlaskConical } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { AccountStatus } from "@/lib/accounts";
import { cn } from "@/lib/utils";

const STYLE: Record<AccountStatus, [string, string]> = {
  active: ["Active", "text-success"],
  suspended: ["Suspended", "text-destructive"],
  expired: ["Expired", "text-muted-foreground"],
};

export function StatusBadge({ status }: { status: AccountStatus }) {
  const [label, color] = STYLE[status];
  return <Badge className={cn(color)}><span aria-hidden className="size-1.5 rounded-full bg-current" />{label}</Badge>;
}

export function SimulationNotice() {
  return (
    <div role="note" className="mb-4 flex gap-3 rounded-lg border border-dashed bg-card p-3 text-sm">
      <FlaskConical className="mt-0.5 size-4 shrink-0 text-primary" />
      <p><strong>Simulation mode.</strong> Accounts are saved in this dashboard only. Nothing is created or changed on a server, and these logins will not work over SSH.</p>
    </div>
  );
}
