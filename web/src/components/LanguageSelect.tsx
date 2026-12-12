"use client";

import { useTransition } from "react";
import { useTranslations } from "next-intl";

type Props = {
  current: string;
  options: Array<{ code: string; name: string }>;
  action: (code: string) => Promise<void>;
};

// Compact language dropdown. Applies on change, no extra "save" step.
export default function LanguageSelect({ current, options, action }: Props) {
  const t = useTranslations("common");
  const [pending, startTransition] = useTransition();

  return (
    <select
      className="lang-select"
      aria-label={t("language")}
      value={current}
      disabled={pending}
      onChange={(event) => {
        const code = event.target.value;
        startTransition(() => action(code));
      }}
    >
      {options.map((option) => (
        <option key={option.code} value={option.code}>
          {option.name}
        </option>
      ))}
    </select>
  );
}
