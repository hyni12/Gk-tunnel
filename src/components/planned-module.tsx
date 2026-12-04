import { Construction } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { requireAdmin } from "@/lib/server/session";

export async function PlannedModule({ title, description }: { title: string; description: string }) {
  await requireAdmin();
  return (
    <>
      <PageHeader title={title} description={description} />
      <Card className="flex flex-col items-center border-dashed px-6 py-16 text-center">
        <Construction className="size-8 text-muted-foreground" />
        <Badge className="mt-4">Planned</Badge>
        <p className="mt-3 max-w-md text-sm text-muted-foreground">
          The {title} module is planned for a future development phase. Nothing on this page is active yet.
        </p>
      </Card>
    </>
  );
}
