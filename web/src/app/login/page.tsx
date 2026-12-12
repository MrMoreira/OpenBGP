import { redirect } from "next/navigation";
import { getCurrentSessionUser } from "@/lib/control-plane/auth";
import { getRegistrationMode } from "@/lib/panel-data";
import LanguageSwitcher from "@/components/LanguageSwitcher";
import AuthScreen from "@/components/AuthScreen";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  const user = await getCurrentSessionUser();
  if (user) redirect("/");

  const registrationMode = await getRegistrationMode();
  return <AuthScreen registrationMode={registrationMode} languageSwitcher={<LanguageSwitcher />} />;
}
