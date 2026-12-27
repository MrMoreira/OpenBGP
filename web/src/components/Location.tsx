"use client";

import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { Place } from "@/lib/geo";

const get = (params: Record<string, string>): Promise<any> =>
  fetch(`/api/v1/geo?${new URLSearchParams(params)}`).then((r) => (r.ok ? r.json() : {})).catch(() => ({}));

const resolved = new Map<string, Promise<Place | null>>();

// Resolves free-text node locations (code or city) to structured places.
export function usePlaces(locations: string[]): Record<string, Place> {
  const [places, setPlaces] = useState<Record<string, Place>>({});
  const key = [...new Set(locations.map((l) => l.trim()).filter(Boolean))].sort().join("\n");
  useEffect(() => {
    for (const location of key.split("\n").filter(Boolean)) {
      if (!resolved.has(location)) resolved.set(location, get({ resolve: location }).then((d) => d.place ?? null));
      resolved.get(location)!.then((p) => p && setPlaces((all) => ({ ...all, [location]: p })));
    }
  }, [key]);
  return places;
}

export const flag = (cc: string) =>
  /^[A-Z]{2}$/.test(cc) ? String.fromCodePoint(...[...cc].map((ch) => 127397 + ch.charCodeAt(0))) : "";

export function useCountryName() {
  const locale = useLocale();
  const names = new Intl.DisplayNames([locale], { type: "region" });
  return (cc: string) => (/^[A-Z]{2}$/.test(cc) ? `${flag(cc)} ${names.of(cc) ?? cc}` : cc);
}

type Choice = { city: string; state: string; country: string };

// Country -> state -> click a city. Fills "City, State, CC · CODE".
export function LocationPicker({ value = "", onChange }: { value?: string; onChange: (location: string) => void }) {
  const t = useTranslations("geo");
  const countryName = useCountryName();
  const [countries, setCountries] = useState<string[]>([]);
  const [states, setStates] = useState<string[]>([]);
  // Start from the saved location: "City, State, CC · CODE", or a resolved legacy code.
  const [saved] = useState(() => {
    const [city, st, cc] = value.split("·")[0].split(",").map((v) => v.trim());
    return /^[A-Z]{2}$/.test(cc ?? "") ? { city, state: st, country: cc } : null;
  });
  const [legacy] = useState(() => (saved ? "" : value.trim()));
  const known = usePlaces([legacy])[legacy];
  const [country, setCountry] = useState(saved?.country ?? "");
  const [state, setState] = useState(saved?.state ?? "");
  const [missingCep, setMissingCep] = useState(false);
  // The list only shows while choosing; a saved location renders as a compact card.
  const [open, setOpen] = useState(!value.trim());
  const [query, setQuery] = useState("");
  const [names, setNames] = useState<string[] | null>(null);
  const [found, setFound] = useState<Choice[]>([]);
  const [picked, setPicked] = useState<{ city: string; code?: string; km?: number } | null>(saved ? { city: saved.city } : null);

  useEffect(() => {
    get({}).then((d) => setCountries(d.countries ?? []));
  }, []);
  useEffect(() => {
    setStates([]);
    if (country) get({ country }).then((d) => setStates(d.states ?? []));
  }, [country]);
  useEffect(() => {
    let current = true;
    setNames(state ? null : []);
    if (state) get({ list: "1", country, state }).then((d) => current && setNames(d.names ?? []));
    return () => {
      current = false;
    };
  }, [country, state]);

  useEffect(() => {
    if (known && !country) setCountry(known.country);
  }, [known]);
  useEffect(() => {
    const plain = (v: string) => v.normalize("NFD").replace(/[^a-z]/gi, "").toLowerCase();
    const match = known?.country === country && !state && states.find((v) => plain(v) === plain(known.state));
    if (match) {
      setState(match);
      setPicked({ city: known.city });
    }
  }, [states]);

  const cep = /^\d{5}-?\d{3}$/.test(query.trim()) ? query.replace(/\D/g, "") : "";
  useEffect(() => {
    setMissingCep(false);
    if (!cep) return;
    get({ cep }).then((d) => {
      if (!d.place) return setMissingCep(true);
      setCountry(d.place.country);
      setState(d.place.state);
      setQuery("");
      pick(d.place);
    });
  }, [cep]);

  // Without a city list (no state chosen, or none published), search as the person types.
  const searching = names !== null && names.length === 0;
  useEffect(() => {
    let current = true;
    setFound([]);
    if (!searching || query.length < 2) return;
    const id = setTimeout(() => get({ city: query, country, state }).then((d) => current && setFound(d.cities ?? [])), 300);
    return () => {
      current = false;
      clearTimeout(id);
    };
  }, [searching, query, country, state]);

  const fold = (v: string) => v.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  const choices: Choice[] = searching
    ? found
    : (names ?? [])
        .filter((n) => fold(n).includes(fold(query)))
        .sort((a, b) => Number(b === picked?.city) - Number(a === picked?.city))
        .slice(0, 90)
        .map((city) => ({ city, state, country }));

  async function pick(c: Choice) {
    const write = (code?: string) =>
      onChange(
        ([c.city, c.state, c.country].filter(Boolean).join(", ") + (code ? ` · ${code}` : ""))
          .replace(/[^\p{L}\p{M}0-9 ._,·-]/gu, " ")
          .slice(0, 100)
      );
    write();
    setPicked({ city: c.city });
    setQuery("");
    setOpen(false);
    const { match } = await get({ pick: c.city, country: c.country, state: c.state });
    if (!match) return;
    write(match.code);
    setPicked({ city: c.city, ...match });
  }

  if (!open) {
    const [place, typedCode] = value.split("·").map((v) => v.trim());
    const full = /,\s*[A-Z]{2}$/.test(place);
    const parts = full ? place.split(",").map((v) => v.trim()) : [known?.city ?? place, known?.state ?? "", known?.country ?? ""];
    const [city, region, cc] = parts.length === 2 ? [parts[0], "", parts[1]] : parts;
    const code = typedCode ?? known?.code;
    return (
      <div className="geo-summary">
        <span className="geo-flag" aria-hidden="true">{flag(cc) || "📍"}</span>
        <span className="geo-where">
          <strong>{city}</strong>
          <small>{[region, cc && countryName(cc).replace(flag(cc), "").trim()].filter(Boolean).join(" · ")}</small>
        </span>
        {code && <b title={picked?.km !== undefined ? t("nearest", { km: picked.km }) : undefined}>{code}</b>}
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setOpen(true)}>{t("change")}</button>
      </div>
    );
  }

  return (
    <div className="geo-panel">
      <div className="geo-row">
        <select className="select" aria-label={t("country")} value={country} onChange={(e) => { setCountry(e.target.value); setState(""); }}>
          <option value="">{t("country")}</option>
          {countries
            .map((cc) => [cc, countryName(cc)])
            .sort((a, b) => a[1].slice(a[1].indexOf(" ")).localeCompare(b[1].slice(b[1].indexOf(" "))))
            .map(([cc, name]) => (
              <option key={cc} value={cc}>{name}</option>
            ))}
        </select>
        <select className="select" aria-label={t("state")} value={state} disabled={!country} onChange={(e) => setState(e.target.value)}>
          <option value="">{t("state")}</option>
          {states.map((v) => (
            <option key={v}>{v}</option>
          ))}
        </select>
        <input className="input" type="search" placeholder={t("city")} aria-label={t("city")} value={query} onChange={(e) => setQuery(e.target.value)} />
      </div>
      {names === null ? (
        <p className="geo-note">{t("loading")}</p>
      ) : choices.length > 0 ? (
        <div className="geo-cities">
          {choices.map((c, i) => (
            <button key={`${c.city}-${i}`} type="button" aria-pressed={picked?.city === c.city} onClick={() => pick(c)}>
              {searching ? [c.city, c.state].filter(Boolean).join(", ") : c.city}
            </button>
          ))}
        </div>
      ) : (
        <p className="geo-note">{t(missingCep ? "cep_missing" : "pick_hint")}</p>
      )}
      {value.trim() && (
        <button type="button" className="btn btn-secondary btn-sm geo-close" onClick={() => setOpen(false)}>{t("close")}</button>
      )}
    </div>
  );
}
