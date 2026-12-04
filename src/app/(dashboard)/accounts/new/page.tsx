import { SimulationNotice } from "@/components/accounts/parts";
import { PageHeader } from "@/components/page-header";
import { Card, CardContent } from "@/components/ui/card";
import { todayUtc } from "@/lib/accounts";
import { requireAdmin } from "@/lib/server/session";
import { CreateForm } from "./form";

export const metadata = { title: "New SSH account" };

export default async function NewAccountPage() {
  await requireAdmin();
  return (
    <>
      <PageHeader title="New SSH account" description="Set the login, expiry and limits." />
      <SimulationNotice />
      <Card><CardContent><CreateForm today={todayUtc()} /></CardContent></Card>
    </>
  );
}
