import {
  listAuthorizedPrefixes,
  listNodes,
  listPrefixMonitors,
  listPrefixRequests,
  requireUser,
} from "@/lib/panel-data";
import PrefixesClient from "@/components/PrefixesClient";

export const dynamic = "force-dynamic";

export default async function PrefixesPage() {
  const user = await requireUser();
  const [nodes, authorizedPrefixes, requests, monitors] = await Promise.all([
    listNodes(user),
    listAuthorizedPrefixes(user),
    listPrefixRequests(user),
    listPrefixMonitors(user),
  ]);

  return (
    <PrefixesClient
      isAdmin={user.role === "admin"}
      nodes={nodes}
      authorizedPrefixes={authorizedPrefixes}
      requests={requests}
      monitors={monitors}
    />
  );
}
