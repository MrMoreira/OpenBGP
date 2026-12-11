# 🖥️ web/ — panel and API

Next.js + TypeScript (App Router). Hosts the visual panel and the `/api/v1` API the agents talk to.

## Status

The i18n layer and language files are in place. The Next.js app itself (`package.json`, `src/app/`, API routes, database) is scaffolded step by step — see the roadmap in the root [README](../README.md).

Required dependency for i18n: `next-intl`.

## 🌍 Internationalization

- All UI text lives in [`languages/`](languages/) — **never hardcode text in components**.
- `en.json` is the source of truth and the fallback. `pt-BR.json` ships by default.
- Languages are **auto-detected from the files**: add `languages/es.json` and it appears in the switcher.
- Resolution order: `NEXT_LOCALE` cookie → browser `Accept-Language` → `en`.
- Agent errors arrive as codes (e.g. `SESSION_DOWN`) and are shown via `errors.<CODE>`.

Check translations locally:

```bash
node scripts/check-languages.mjs
```

Guide: [docs/adding-a-language.md](../docs/adding-a-language.md)

## Layout

```
web/
├── languages/              # en.json, pt-BR.json, ...
├── scripts/check-languages.mjs
├── next.config.ts
└── src/
    ├── i18n/               # config.ts (discovery, fallback), request.ts
    └── components/         # LanguageSwitcher.tsx
```

Use in a server component:

```tsx
import { getTranslations } from "next-intl/server";

const t = await getTranslations("sessions");
return <h1>{t("title")}</h1>;
```

In `src/app/layout.tsx`, set `<html lang={locale} dir={dir}>` using the locale and the `dir` from the file's `_meta`.
