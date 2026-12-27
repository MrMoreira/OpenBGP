import { notFound } from "next/navigation";
import { resolveServerAppUrl } from "@/lib/app-url";
import {
  getNode,
  getNodeConfig,
  listAuthorizedPrefixes,
  listPrefixRequests,
  requireUser,
} from "@/lib/panel-data";
import NodeDetailClient from "@/components/NodeDetailClient";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export default async function NodeDetailPage({ params }: Context) {
  const user = await requireUser();
  const { id } = await params;

  const node = await getNode(user, id);
  if (!node) notFound();

  const [appUrl, config, authorizedPrefixes, prefixRequests] = await Promise.all([
    resolveServerAppUrl(),
    getNodeConfig(node.id),
    listAuthorizedPrefixes(user, node.id),
    listPrefixRequests(user, { nodeId: node.id }),
  ]);

  return (
    <NodeDetailClient
      appUrl={appUrl}
      isAdmin={user.role === "admin"}
      node={node}
      config={config}
      authorizedPrefixes={authorizedPrefixes}
      prefixRequests={prefixRequests}
    />
  );
}
