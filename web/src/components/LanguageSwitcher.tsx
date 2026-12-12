import { getLocale } from "next-intl/server";
import { getLocaleOptions } from "@/i18n/config";
import { changeLocale } from "@/i18n/actions";
import LanguageSelect from "./LanguageSelect";

// Server wrapper: languages come from the files in web/languages/ (generated index).
export default async function LanguageSwitcher() {
  const current = await getLocale();
  const options = getLocaleOptions().map(({ code, name }) => ({ code, name }));
  return <LanguageSelect current={current} options={options} action={changeLocale} />;
}
