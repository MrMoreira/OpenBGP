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
  const [nodes, prefixes, pendingCount, monitorAttentionCount] = await Promise.all([
    listNodes(user),
    listAuthorizedPrefixes(user),
    user.role === "admin" ? countPendingRequests() : Promise.resolve(0),
    countAttentionMonitors(user),
  ]);

  return (
    <OverviewClient
      appUrl={process.env.APP_URL ?? "http://localhost:3000"}
      isAdmin={user.role === "admin"}
      nodes={nodes}
      authorizedPrefixCount={prefixes.length}
      pendingRequestCount={pendingCount}
      monitorAttentionCount={monitorAttentionCount}
    />
  );
}
