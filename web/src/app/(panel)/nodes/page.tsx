import { resolveServerAppUrl } from "@/lib/app-url";
import { listNodes, requireUser } from "@/lib/panel-data";
import NodesClient from "@/components/NodesClient";

export const dynamic = "force-dynamic";

export default async function NodesPage() {
  const user = await requireUser();
  const [appUrl, nodes] = await Promise.all([resolveServerAppUrl(), listNodes(user)]);

  return <NodesClient appUrl={appUrl} nodes={nodes} />;
}
