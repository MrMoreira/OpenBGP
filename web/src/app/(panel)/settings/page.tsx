import { requireUser } from "@/lib/panel-data";
import { listMaskedAlertChannels } from "@/lib/monitoring/alerts";
import { getMonitoringSettings } from "@/lib/monitoring/worker";
import LanguageSwitcher from "@/components/LanguageSwitcher";
import SettingsClient from "@/components/SettingsClient";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const user = await requireUser();
  const [monitoringSettings, alertChannels] = await Promise.all([
    getMonitoringSettings(),
    user.role === "admin" ? listMaskedAlertChannels() : Promise.resolve([]),
  ]);

  return (
    <SettingsClient
      appUrl={process.env.APP_URL ?? "http://localhost:3000"}
      user={user}
      monitoringSettings={monitoringSettings}
      alertChannels={alertChannels}
      languageSwitcher={<LanguageSwitcher />}
    />
  );
}
