# 🌍 Adding a language

OpenBGP discovers languages automatically from `web/languages/`. No code changes needed.

## Steps

1. Copy the English file:
   ```bash
   cp web/languages/en.json web/languages/es.json
   ```
2. Edit `_meta` at the top:
   ```json
   "_meta": { "name": "Español", "dir": "ltr" }
   ```
   - `name`: the language's name **in that language** (shown in the switcher)
   - `dir`: `ltr` or `rtl`
3. Translate every value. **Do not change the keys.**
4. Validate:
   ```bash
   node web/scripts/check-languages.mjs
   ```
5. Open a pull request (`git commit -s`).

The new language shows up in the panel's language switcher automatically.

## Rules

- File name = [BCP 47](https://www.rfc-editor.org/info/bcp47) code: `es`, `pt-BR`, `de`, `zh-Hans`...
- Keep placeholders and ICU syntax intact:
  `"{count, plural, one {# session} other {# sessions}}"` — translate the words, keep `{count, plural, ...}` and `#`.
- Keep technical terms (ASN, BGP, BIRD, community, prefix) consistent with how network engineers use them in your language.
- Missing keys fall back to English, but CI fails if keys are missing or extra, so the files stay in sync.

## For developers

- Never hardcode user-facing text. Add a key to `en.json` **and** `pt-BR.json`, then use `getTranslations` / `useTranslations`.
- Use ICU for plurals and variables, and `Intl` for dates and numbers.
- Agent errors are **codes**. To add one, add `errors.<CODE>` to every language file.
