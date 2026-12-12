import { getRegistrationMode, listUsers, requireAdmin } from "@/lib/panel-data";
import UsersClient from "@/components/UsersClient";

export const dynamic = "force-dynamic";

export default async function UsersPage() {
  const admin = await requireAdmin();
  const [mode, users] = await Promise.all([getRegistrationMode(), listUsers()]);

  return <UsersClient currentUserId={admin.id} initialMode={mode} users={users} />;
}
