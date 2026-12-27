// World geography from public sources, fetched server-side and cached in memory.
import { resolveGeoLocation } from "@/lib/geo-locations";

const GH = "https://raw.githubusercontent.com";
const COUNTRIES = `${GH}/dr5hn/countries-states-cities-database/master/json/countries.json`;
const STATES = `${GH}/dr5hn/countries-states-cities-database/master/json/states.json`;
const AIRPORTS = `${GH}/mwgg/Airports/master/airports.json`;
const GEOCODER = "https://geocoding-api.open-meteo.com/v1/search";

export type Place = { city: string; state: string; country: string; lat: number; lon: number; code?: string };
type Airport = { iata: string; city: string; state: string; country: string; lat: number; lon: number };

const cache = new Map<string, Promise<unknown>>();
function dataset<T>(url: string, shape: (raw: any) => T, csv = false): Promise<T> {
  let hit = cache.get(url) as Promise<T> | undefined;
  if (!hit) {
    hit = fetch(url)
      .then((res) => {
        if (!res.ok) throw new Error(String(res.status));
        return csv ? res.text() : res.json();
      })
      .then(shape);
    hit.catch(() => cache.delete(url));
    cache.set(url, hit);
  }
  return hit;
}

// "gru", "GRU-1" or "São Paulo, BR · GRU" -> "GRU" (datacenter codes used by cloud providers).
export function extractCode(location: string): string | null {
  const last = location.split("·").pop()!.trim();
  return /^([a-z]{3})(?:[-_ ]?\d+)?$/i.exec(last)?.[1].toUpperCase() ?? null;
}

export const listCountries = () =>
  dataset(COUNTRIES, (rows) => (rows as any[]).map((c) => String(c.iso2)));

export async function listStates(country: string): Promise<string[]> {
  const rows = await dataset(STATES, (all) =>
    (all as any[]).map((s) => ({ cc: String(s.country_code), name: String(s.name) }))
  );
  return rows.filter((s) => s.cc === country).map((s) => s.name).sort();
}

export async function searchCities(name: string, country = "", state = ""): Promise<Place[]> {
  const url = `${GEOCODER}?count=20&name=${encodeURIComponent(name)}${country ? `&countryCode=${country}` : ""}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(String(res.status));
  const rows: Place[] = ((await res.json()).results ?? []).map((r: any) => ({
    city: r.name,
    state: r.admin1 ?? "",
    country: r.country_code ?? "",
    lat: r.latitude,
    lon: r.longitude,
  }));
  const inState = rows.filter((r) => r.state === state);
  return inState.length ? inState : rows;
}

export async function resolvePlace(location: string): Promise<Place | null> {
  const code = extractCode(location);
  if (code && !location.includes(",")) {
    const airports = await dataset(AIRPORTS, (all) =>
      new Map((Object.values(all) as Airport[]).filter((a) => a.iata).map((a) => [a.iata, a]))
    );
    const a = airports.get(code);
    if (a) return { city: a.city, state: a.state, country: a.country, lat: a.lat, lon: a.lon, code };
  }
  const parts = location.split("·")[0].split(",").map((p) => p.trim()).filter(Boolean);
  if (!parts.length) return null;
  const cc = parts.length > 1 && /^[A-Z]{2}$/.test(parts.at(-1)!) ? parts.at(-1)! : "";
  return (await searchCities(parts[0], cc, parts.length > 2 ? parts[1] : ""))[0] ?? null;
}

export async function listCities(country: string, state: string): Promise<string[]> {
  const name = new Intl.DisplayNames(["en"], { type: "region" }).of(country) ?? country;
  const res = await fetch(`https://countriesnow.space/api/v0.1/countries/state/cities/q?${new URLSearchParams({ country: name, state })}`);
  return res.ok ? ((await res.json()).data ?? []) : [];
}

const OUR_AIRPORTS = `${GH}/davidmegginson/ourairports-data/main/airports.csv`;

function km(a: Place, lat: number, lon: number): number {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(lat * rad) * Math.sin(((lon - a.lon) * rad) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

// Code for a city: the usual cloud/CDN hub (GRU, IAD...), else a major airport within 80 km, otherwise the nearest one with scheduled flights.
export async function cityCode(city: string, country: string, state: string): Promise<{ code: string; km: number } | null> {
  const [place] = await searchCities(city, country, state);
  if (!place) return null;
  const airports = await dataset(
    OUR_AIRPORTS,
    (text: string) =>
      text
        .split("\n")
        .filter((line) => line.includes(',"yes",'))
        .map((line) => line.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map((v) => v.replace(/^"|"$/g, "")))
        .filter((f) => /^[A-Z]{3}$/.test(f[13]))
        .map((f) => ({ major: f[2] === "large_airport", lat: Number(f[4]), lon: Number(f[5]), code: f[13] })),
    true
  );
  const near = airports.map((a) => ({ ...a, km: Math.round(km(place, a.lat, a.lon)) })).sort((a, b) => a.km - b.km);
  const close = near.filter((a) => a.km <= 80);
  const best = close.find((a) => resolveGeoLocation(a.code)) ?? close.find((a) => a.major) ?? near[0];
  return best ? { code: best.code, km: best.km } : null;
}

export async function lookupCep(cep: string): Promise<{ city: string; state: string; country: string } | null> {
  const res = await fetch(`https://viacep.com.br/ws/${cep}/json/`);
  if (!res.ok) throw new Error(String(res.status));
  const data = await res.json();
  return data.localidade ? { city: data.localidade, state: data.estado ?? data.uf, country: "BR" } : null;
}
