"use client";

import { useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { splitCommunityLines } from "@/lib/format";
import { Icon } from "./ui/Icon";

type CustomCommunity = { value: string; label?: string };

const STORAGE_KEY = "openbgp:custom-communities";
const COMMUNITY_RE = /^(\d{1,5})\s*[:|,]\s*(\d{1,5})$/;

const WELL_KNOWN_PRESETS: Array<{ value: string; labelKey: string }> = [
  { value: "65535:65281", labelKey: "preset_no_export" },
  { value: "65535:65282", labelKey: "preset_no_advertise" },
  { value: "65535:65283", labelKey: "preset_no_export_subconfed" },
  { value: "65535:666", labelKey: "preset_blackhole" },
];

// Normalizes either "65535:65281" or "65535,65281" into canonical "65535:65281" when valid.
export function normalizeCommunityDisplay(raw: string): string | null {
  const m = raw.trim().match(COMMUNITY_RE);
  if (!m) return null;
  const asn = Number(m[1]);
  const val = Number(m[2]);
  if (asn < 0 || asn > 65535 || val < 0 || val > 65535) return null;
  return `${asn}:${val}`;
}

type Props = {
  value: string;
  onChange: (next: string) => void;
};

// Interactive BGP community selector and custom preset creator.
// Accepts and outputs both ASN:VALUE (well-known/standard) and ASN,VALUE pairs cleanly.
export default function CommunityBuilder({ value, onChange }: Props) {
  const t = useTranslations("communities");
  const [customPresets, setCustomPresets] = useState<CustomCommunity[]>([]);
  const [draftValue, setDraftValue] = useState("");
  const [draftLabel, setDraftLabel] = useState("");
  const [showRaw, setShowRaw] = useState(false);
  const [invalid, setInvalid] = useState(false);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        setCustomPresets(
          parsed.filter(
            (item): item is CustomCommunity =>
              Boolean(item) && typeof item.value === "string" && normalizeCommunityDisplay(item.value) !== null
          )
        );
      }
    } catch {
      // Ignore storage errors (private mode / quota).
    }
  }, []);

  function saveCustomPresets(next: CustomCommunity[]) {
    setCustomPresets(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage errors.
    }
  }

  const activeItems = useMemo(() => splitCommunityLines(value), [value]);
  const activeSet = useMemo(() => {
    const s = new Set<string>();
    for (const item of activeItems) {
      s.add(normalizeCommunityDisplay(item) ?? item.trim());
    }
    return s;
  }, [activeItems]);

  function toggleCommunity(raw: string) {
    const norm = normalizeCommunityDisplay(raw) ?? raw.trim();
    const exists = activeSet.has(norm);
    const next = exists
      ? activeItems.filter((item) => (normalizeCommunityDisplay(item) ?? item.trim()) !== norm)
      : [...activeItems, norm];
    onChange(next.join("\n"));
  }

  function addCustom() {
    const norm = normalizeCommunityDisplay(draftValue);
    if (!norm) {
      setInvalid(true);
      return;
    }
    setInvalid(false);

    // Save as reusable local preset if not already a built-in or saved custom preset.
    const isBuiltIn = WELL_KNOWN_PRESETS.some((p) => p.value === norm);
    const existsInCustom = customPresets.some((p) => p.value === norm);
    const trimmedLabel = draftLabel.trim();
    if (!isBuiltIn && !existsInCustom) {
      saveCustomPresets([...customPresets, { value: norm, ...(trimmedLabel ? { label: trimmedLabel } : {}) }]);
    }

    if (!activeSet.has(norm)) {
      onChange([...activeItems, norm].join("\n"));
    }
    setDraftValue("");
    setDraftLabel("");
  }

  function removeCustomPreset(val: string) {
    saveCustomPresets(customPresets.filter((p) => p.value !== val));
  }

  return (
    <div className="stack" style={{ gap: 10 }}>
      <div className="row-between">
        <span className="label" style={{ fontSize: 13 }}>
          {t("label")}
        </span>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={() => setShowRaw((v) => !v)}
        >
          <Icon name="terminal" size={13} />
          {showRaw ? t("hide_raw") : t("show_raw")}
        </button>
      </div>

      {/* Selected communities */}
      {activeItems.length > 0 && (
        <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
          {activeItems.map((item) => {
            const norm = normalizeCommunityDisplay(item) ?? item;
            return (
              <button
                key={item}
                type="button"
                className="chip"
                aria-pressed="true"
                title={t("remove_hint")}
                onClick={() => toggleCommunity(item)}
                style={{ fontFamily: "var(--mono)", fontSize: 12 }}
              >
                <span>{norm}</span>
                <Icon name="x" size={12} />
              </button>
            );
          })}
        </div>
      )}

      {/* Built-in well-known presets */}
      <div className="stack" style={{ gap: 6 }}>
        <span className="faint" style={{ fontSize: 11.5 }}>
          {t("presets_label")}
        </span>
        <div className="chips">
          {WELL_KNOWN_PRESETS.map((preset) => {
            const selected = activeSet.has(preset.value);
            return (
              <button
                key={preset.value}
                type="button"
                className="chip"
                aria-pressed={selected}
                onClick={() => toggleCommunity(preset.value)}
              >
                <span>{t(preset.labelKey)}</span>
                <small style={{ fontFamily: "var(--mono)" }}>{preset.value}</small>
              </button>
            );
          })}
        </div>
      </div>

      {/* Saved custom presets */}
      {customPresets.length > 0 && (
        <div className="stack" style={{ gap: 6 }}>
          <span className="faint" style={{ fontSize: 11.5 }}>
            {t("custom_saved_label")}
          </span>
          <div className="chips">
            {customPresets.map((preset) => {
              const selected = activeSet.has(preset.value);
              return (
                <div key={preset.value} className="row" style={{ gap: 2 }}>
                  <button
                    type="button"
                    className="chip"
                    aria-pressed={selected}
                    onClick={() => toggleCommunity(preset.value)}
                  >
                    <span>{preset.label || preset.value}</span>
                    {preset.label && <small style={{ fontFamily: "var(--mono)" }}>{preset.value}</small>}
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-icon btn-sm"
                    aria-label={t("delete_preset")}
                    onClick={() => removeCustomPreset(preset.value)}
                    style={{ padding: 4 }}
                  >
                    <Icon name="x" size={12} />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Custom creator */}
      <div className="row" style={{ gap: 8, alignItems: "flex-start" }}>
        <input
          className="input input-mono"
          style={{ maxWidth: 160 }}
          placeholder={t("custom_value_placeholder")}
          value={draftValue}
          onChange={(e) => {
            setDraftValue(e.target.value);
            if (invalid) setInvalid(false);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              addCustom();
            }
          }}
        />
        <input
          className="input"
          style={{ maxWidth: 180 }}
          placeholder={t("custom_label_placeholder")}
          value={draftLabel}
          onChange={(e) => setDraftLabel(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              addCustom();
            }
          }}
        />
        <button type="button" className="btn btn-secondary" onClick={addCustom}>
          <Icon name="plus" size={14} />
          {t("add_button")}
        </button>
      </div>
      {invalid && (
        <span className="hint" style={{ color: "var(--bad)" }}>
          {t("invalid_format")}
        </span>
      )}

      {showRaw && (
        <textarea
          className="textarea"
          placeholder="64515:100"
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </div>
  );
}
