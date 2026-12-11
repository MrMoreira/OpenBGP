// No filesystem access here on purpose: this module must run on Node, Docker,
// Vercel AND Cloudflare Workers. Languages come from ./generated.ts, which is
// built from web/languages/*.json by scripts/generate-languages.mjs.
import { LANGUAGES } from "./generated";

export const DEFAULT_LOCALE = "en";

type Messages = Record<string, unknown>;

/** Locales discovered from the files in web/languages/ (e.g. en.json -> "en"). */
export function getAvailableLocales(): string[] {
  return Object.keys(LANGUAGES).sort();
}

export function loadMessages(locale: string): Messages {
  // hasOwnProperty guards against keys like "constructor" or "__proto__"
  return Object.prototype.hasOwnProperty.call(LANGUAGES, locale)
    ? LANGUAGES[locale]
    : LANGUAGES[DEFAULT_LOCALE];
}

/** Options for the language switcher, read from each file's `_meta`. */
export function getLocaleOptions() {
  return getAvailableLocales().map((code) => {
    const meta = (loadMessages(code)._meta ?? {}) as { name?: string; dir?: string };
    return { code, name: meta.name ?? code, dir: meta.dir ?? "ltr" };
  });
}

/** Per-key fallback: anything missing in the chosen language comes from English. */
export function deepMerge(base: Messages, override: Messages): Messages {
  const out: Messages = { ...base };
  for (const [k, v] of Object.entries(override)) {
    const b = out[k];
    out[k] =
      v && typeof v === "object" && !Array.isArray(v) && b && typeof b === "object"
        ? deepMerge(b as Messages, v as Messages)
        : v;
  }
  return out;
}

/** Priority: user cookie > browser Accept-Language > English. */
export function pickLocale(cookie: string | undefined, acceptLanguage: string): string {
  const available = getAvailableLocales();
  if (cookie && available.includes(cookie)) return cookie;

  const wanted = acceptLanguage
    .split(",")
    .map((p) => p.split(";")[0].trim())
    .filter(Boolean);

  for (const w of wanted) {
    const exact = available.find((a) => a.toLowerCase() === w.toLowerCase());
    if (exact) return exact;
    const base = w.split("-")[0].toLowerCase(); // "pt" matches "pt-BR"
    const partial = available.find((a) => a.split("-")[0].toLowerCase() === base);
    if (partial) return partial;
  }
  return DEFAULT_LOCALE;
}
