import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { getLocale, getTranslations } from "next-intl/server";
import { getLocaleOptions } from "@/i18n/config";

export default async function LanguageSwitcher() {
  const t = await getTranslations("common");
  const current = await getLocale();
  const options = getLocaleOptions();

  async function change(formData: FormData) {
    "use server";
    const code = String(formData.get("locale"));
    // Only accept locales that actually exist as files in web/languages/
    if (getLocaleOptions().some((o) => o.code === code)) {
      (await cookies()).set("NEXT_LOCALE", code, {
        path: "/",
        maxAge: 60 * 60 * 24 * 365,
        sameSite: "lax",
      });
      revalidatePath("/", "layout");
    }
  }

  return (
    <form action={change}>
      <label htmlFor="locale">{t("language")}</label>{" "}
      <select id="locale" name="locale" defaultValue={current}>
        {options.map((o) => (
          <option key={o.code} value={o.code}>
            {o.name}
          </option>
        ))}
      </select>{" "}
      <button type="submit">{t("save")}</button>
    </form>
  );
}
