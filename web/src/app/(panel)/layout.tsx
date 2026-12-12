import { countPendingRequests, requireUser } from "@/lib/panel-data";
import { ensureMonitoringScheduler, getMonitoringSettings } from "@/lib/monitoring/worker";
import LanguageSwitcher from "@/components/LanguageSwitcher";
import PanelShell from "@/components/PanelShell";

export const dynamic = "force-dynamic";

export default async function PanelLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  ensureMonitoringScheduler();
  const user = await requireUser();
  const [pendingCount, monitoringSettings] = await Promise.all([
    user.role === "admin" ? countPendingRequests() : Promise.resolve(0),
    getMonitoringSettings(),
  ]);

  return (
    <PanelShell
      user={user}
      pendingCount={pendingCount}
      trafficEnabled={monitoringSettings.traffic_enabled}
      languageSwitcher={<LanguageSwitcher />}
    >
      {children}
    </PanelShell>
  );
}
