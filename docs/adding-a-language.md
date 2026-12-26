# 🌍 Adding a language

OpenBGP auto-discovers languages from `web/languages/` at build/dev time (`predev` and `prebuild` run `web/scripts/generate-languages.mjs` to generate static imports so it works on Node, Docker, Coolify, Vercel, and Cloudflare Workers).

`en` and `pt-BR` are built in. To add another language:

## Steps

1. Copy the example template (or `en.json`) to a BCP 47 filename:
   ```bash
   cp web/languages/example.json.template web/languages/es.json
   ```
2. Edit `_meta` at the top (you can remove `_note` after copying):
   ```json
   "_meta": { "name": "Español", "dir": "ltr" }
   ```
   - `name`: the language's name **in that language** (shown in the switcher)
   - `dir`: `ltr` or `rtl`
3. Translate every value. **Do not change the keys.**
4. Regenerate the static language registry (also runs automatically on `npm run dev` / `npm run build`):
   ```bash
   node web/scripts/generate-languages.mjs
   ```
5. Validate key parity and registry freshness:
   ```bash
   node web/scripts/check-languages.mjs
   node web/scripts/generate-languages.mjs --check
   ```
6. Open a pull request (`git commit -s`).

The new language appears automatically in the panel's language switcher with no UI code changes.

## Rules

- File name = [BCP 47](https://www.rfc-editor.org/info/bcp47) code: `es`, `pt-BR`, `de`, `zh-Hans`...
- Template files ending in `.template` (like `example.json.template`) are ignored by both `generate-languages.mjs` and `check-languages.mjs`.
- Keep placeholders and ICU syntax intact:
  `"{count, plural, one {# session} other {# sessions}}"` — translate the words, keep `{count, plural, ...}` and `#`.
- Keep technical terms (ASN, BGP, BIRD, community, prefix) consistent with how network engineers use them in your language.
- Missing keys fall back to English, but CI fails if keys are missing or extra compared to `en.json`.

## For developers

- Never hardcode user-facing text. Add a key to `en.json` **and** `pt-BR.json`, then use `getTranslations` / `useTranslations`.
- Whenever you add/change keys in `en.json`, refresh `example.json.template` so translators start from the latest keys.
- Use ICU for plurals and variables, and `Intl` for dates and numbers.
- Agent errors are **codes**. To add one, add `errors.<CODE>` to every language file.
