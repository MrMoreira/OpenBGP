import { listNodes, requireUser } from "@/lib/panel-data";
import NodesClient from "@/components/NodesClient";

export const dynamic = "force-dynamic";

export default async function NodesPage() {
  const user = await requireUser();
  const nodes = await listNodes(user);

  return <NodesClient appUrl={process.env.APP_URL ?? "http://localhost:3000"} nodes={nodes} />;
}
