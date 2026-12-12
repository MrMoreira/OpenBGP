import { requireUser } from "@/lib/panel-data";
import { loadTrafficPayload } from "@/lib/traffic-data";
import TrafficClient from "@/components/TrafficClient";

export const dynamic = "force-dynamic";

export default async function TrafficPage() {
  const user = await requireUser();
  const data = await loadTrafficPayload(user);
  return <TrafficClient initialData={data} />;
}
