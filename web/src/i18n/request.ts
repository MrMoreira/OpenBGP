import { getRequestConfig } from "next-intl/server";
import { cookies, headers } from "next/headers";
import { DEFAULT_LOCALE, deepMerge, loadMessages, pickLocale } from "./config";

export default getRequestConfig(async () => {
  const locale = pickLocale(
    (await cookies()).get("NEXT_LOCALE")?.value,
    (await headers()).get("accept-language") ?? ""
  );
  const base = loadMessages(DEFAULT_LOCALE);
  const messages = locale === DEFAULT_LOCALE ? base : deepMerge(base, loadMessages(locale));
  return { locale, messages };
});
