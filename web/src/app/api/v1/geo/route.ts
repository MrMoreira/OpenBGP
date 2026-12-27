import { authenticatePanelRequest } from "@/lib/control-plane/auth";
import { errorResponse, jsonResponse } from "@/lib/control-plane/http";
import { cityCode, listCities, listCountries, listStates, lookupCep, resolvePlace, searchCities } from "@/lib/geo";

// Geography lookups for the location picker, filters and map.
export async function GET(request: Request) {
  const auth = await authenticatePanelRequest(request);
  if (!auth.ok) return errorResponse("UNAUTHORIZED", 401);

  const q = new URL(request.url).searchParams;
  const text = (key: string) => (q.get(key) ?? "").trim().slice(0, 100);
  const cc = /^[A-Z]{2}$/.test(text("country")) ? text("country") : "";

  try {
    if (text("resolve")) return jsonResponse({ place: await resolvePlace(text("resolve")) });
    if (/^\d{8}$/.test(text("cep"))) return jsonResponse({ place: await lookupCep(text("cep")) });
    if (text("pick")) return jsonResponse({ match: await cityCode(text("pick"), cc, text("state")) });
    if (q.has("list") && cc && text("state")) return jsonResponse({ names: await listCities(cc, text("state")) });
    if (text("city").length >= 2) return jsonResponse({ cities: await searchCities(text("city"), cc, text("state")) });
    if (cc) return jsonResponse({ states: await listStates(cc) });
    return jsonResponse({ countries: await listCountries() });
  } catch {
    return errorResponse("SERVICE_UNAVAILABLE", 503);
  }
}
