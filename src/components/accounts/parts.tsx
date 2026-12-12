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

export function LimitBadge({ show }: { show: boolean }) {
  return show ? <Badge className="ml-1.5 text-destructive"><span aria-hidden className="size-1.5 rounded-full bg-current" />Data limit reached</Badge> : null;
}
