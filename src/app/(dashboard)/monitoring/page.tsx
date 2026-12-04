import { PlannedModule } from "@/components/planned-module";

export const metadata = { title: "Server Monitoring" };

export default function Page() {
  return <PlannedModule title="Server Monitoring" description="CPU, memory, disk and service health." />;
}
