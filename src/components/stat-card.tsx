import type { LucideIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";

/**
 * `value === null` means "no data source", shown as a dash and a label.
 * A real zero must be passed as "0" so the two can never look alike.
 */
export function StatCard({ label, value, note, icon: Icon }: { label: string; value: string | null; note: string; icon: LucideIcon }) {
  return (
    <Card className="p-4" data-testid="stat-card">
      <div className="flex items-start justify-between gap-2">
        <h3 className="text-sm text-muted-foreground">{label}</h3>
        <Icon className="size-4 shrink-0 text-muted-foreground" />
      </div>
      {value === null ? (
        <div className="mt-3 flex h-8 items-center gap-2">
          <span aria-hidden className="font-mono text-2xl text-muted-foreground">—</span>
          <Badge className="border-dashed">Not available</Badge>
        </div>
      ) : (
        <p className="mt-3 font-mono text-2xl font-semibold">{value}</p>
      )}
      <p className="mt-2 text-xs text-muted-foreground">{note}</p>
    </Card>
  );
}
