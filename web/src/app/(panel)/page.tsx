import { resolveServerAppUrl } from "@/lib/app-url";
import {
  countAttentionMonitors,
  countPendingRequests,
  listAuthorizedPrefixes,
  listNodes,
  requireUser,
} from "@/lib/panel-data";
import OverviewClient from "@/components/OverviewClient";

export const dynamic = "force-dynamic";

export default async function OverviewPage() {
  const user = await requireUser();
  const [appUrl, nodes, prefixes, pendingCount, monitorAttentionCount] = await Promise.all([
    resolveServerAppUrl(),
    listNodes(user),
    listAuthorizedPrefixes(user),
    user.role === "admin" ? countPendingRequests() : Promise.resolve(0),
    countAttentionMonitors(user),
  ]);

  return (
    <OverviewClient
      appUrl={appUrl}
      isAdmin={user.role === "admin"}
      nodes={nodes}
      authorizedPrefixes={prefixes}
      authorizedPrefixCount={prefixes.length}
      pendingRequestCount={pendingCount}
      monitorAttentionCount={monitorAttentionCount}
    />
  );
}
