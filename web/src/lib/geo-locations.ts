// Zero-dependency PoP / IATA / cloud region coordinate lookup for the browser-side world map & globe.

export type GeoRegion = "sa" | "na" | "eu" | "as" | "oc" | "af";

export type GeoPoint = {
  code: string;
  lat: number;
  lon: number;
  label: string;
  region: GeoRegion;
};

const POPS: Record<string, Omit<GeoPoint, "code">> = {
  // South America
  gru: { lat: -23.43, lon: -46.47, label: "São Paulo", region: "sa" },
  gig: { lat: -22.81, lon: -43.25, label: "Rio de Janeiro", region: "sa" },
  poa: { lat: -29.99, lon: -51.17, label: "Porto Alegre", region: "sa" },
  for: { lat: -3.77, lon: -38.53, label: "Fortaleza", region: "sa" },
  bsb: { lat: -15.87, lon: -47.92, label: "Brasília", region: "sa" },
  cwb: { lat: -25.53, lon: -49.17, label: "Curitiba", region: "sa" },
  cnf: { lat: -19.62, lon: -43.97, label: "Belo Horizonte", region: "sa" },
  scl: { lat: -33.39, lon: -70.79, label: "Santiago", region: "sa" },
  eze: { lat: -34.82, lon: -58.54, label: "Buenos Aires", region: "sa" },
  bog: { lat: 4.7, lon: -74.15, label: "Bogotá", region: "sa" },
  lim: { lat: -12.02, lon: -77.11, label: "Lima", region: "sa" },

  // North America
  mia: { lat: 25.79, lon: -80.29, label: "Miami", region: "na" },
  iad: { lat: 38.95, lon: -77.45, label: "Ashburn", region: "na" },
  ewr: { lat: 40.69, lon: -74.17, label: "Newark", region: "na" },
  nyc: { lat: 40.71, lon: -74.01, label: "New York", region: "na" },
  dfw: { lat: 32.9, lon: -97.04, label: "Dallas", region: "na" },
  ord: { lat: 41.97, lon: -87.91, label: "Chicago", region: "na" },
  lax: { lat: 33.94, lon: -118.41, label: "Los Angeles", region: "na" },
  sjc: { lat: 37.36, lon: -121.93, label: "San Jose", region: "na" },
  sea: { lat: 47.45, lon: -122.31, label: "Seattle", region: "na" },
  atl: { lat: 33.64, lon: -84.43, label: "Atlanta", region: "na" },
  yyz: { lat: 43.68, lon: -79.63, label: "Toronto", region: "na" },
  mex: { lat: 19.44, lon: -99.07, label: "Mexico City", region: "na" },

  // Europe
  lhr: { lat: 51.47, lon: -0.45, label: "London", region: "eu" },
  lon: { lat: 51.51, lon: -0.13, label: "London", region: "eu" },
  bhx: { lat: 52.45, lon: -1.75, label: "Birmingham", region: "eu" },
  fra: { lat: 50.04, lon: 8.56, label: "Frankfurt", region: "eu" },
  ams: { lat: 52.31, lon: 4.77, label: "Amsterdam", region: "eu" },
  cdg: { lat: 49.01, lon: 2.55, label: "Paris", region: "eu" },
  par: { lat: 48.86, lon: 2.35, label: "Paris", region: "eu" },
  mad: { lat: 40.47, lon: -3.56, label: "Madrid", region: "eu" },
  lis: { lat: 38.77, lon: -9.13, label: "Lisbon", region: "eu" },
  mxp: { lat: 45.63, lon: 8.72, label: "Milan", region: "eu" },
  zrh: { lat: 47.46, lon: 8.55, label: "Zurich", region: "eu" },
  waw: { lat: 52.17, lon: 20.97, label: "Warsaw", region: "eu" },
  sto: { lat: 59.65, lon: 17.92, label: "Stockholm", region: "eu" },
  vie: { lat: 48.11, lon: 16.57, label: "Vienna", region: "eu" },
  dub: { lat: 53.42, lon: -6.27, label: "Dublin", region: "eu" },

  // Asia & Middle East
  nrt: { lat: 35.76, lon: 140.39, label: "Tokyo", region: "as" },
  tyo: { lat: 35.68, lon: 139.77, label: "Tokyo", region: "as" },
  sin: { lat: 1.36, lon: 103.99, label: "Singapore", region: "as" },
  hkg: { lat: 22.31, lon: 113.91, label: "Hong Kong", region: "as" },
  icn: { lat: 37.46, lon: 126.44, label: "Seoul", region: "as" },
  bom: { lat: 19.09, lon: 72.87, label: "Mumbai", region: "as" },
  del: { lat: 28.56, lon: 77.1, label: "Delhi", region: "as" },
  dxb: { lat: 25.25, lon: 55.36, label: "Dubai", region: "as" },
  tpe: { lat: 25.08, lon: 121.23, label: "Taipei", region: "as" },

  // Oceania
  syd: { lat: -33.95, lon: 151.18, label: "Sydney", region: "oc" },
  mel: { lat: -37.67, lon: 144.84, label: "Melbourne", region: "oc" },
  akl: { lat: -37.01, lon: 174.79, label: "Auckland", region: "oc" },

  // Africa
  jnb: { lat: -26.14, lon: 28.25, label: "Johannesburg", region: "af" },
  cpt: { lat: -33.97, lon: 18.6, label: "Cape Town", region: "af" },
  cai: { lat: 30.12, lon: 31.41, label: "Cairo", region: "af" },
};

const REGION_KEYWORDS: Array<[RegExp, string]> = [
  [/sa-east|sao[-_ ]?paulo|sp[-_ ]?\d|brasil|brazil/, "gru"],
  [/rio/, "gig"],
  [/fortaleza/, "for"],
  [/us-east|virginia|ashburn/, "iad"],
  [/new[-_ ]?york|manhattan/, "nyc"],
  [/miami|florida/, "mia"],
  [/dallas|texas/, "dfw"],
  [/chicago/, "ord"],
  [/us-west|los[-_ ]?angeles/, "lax"],
  [/san[-_ ]?jose|silicon/, "sjc"],
  [/seattle/, "sea"],
  [/toronto|ca-central/, "yyz"],
  [/london|uk/, "lhr"],
  [/frankfurt|eu-central/, "fra"],
  [/amsterdam|eu-west/, "ams"],
  [/paris|france/, "cdg"],
  [/madrid|spain/, "mad"],
  [/lisbon|portugal/, "lis"],
  [/tokyo|ap-northeast/, "nrt"],
  [/singapore|ap-southeast/, "sin"],
  [/hong[-_ ]?kong/, "hkg"],
  [/sydney|australia/, "syd"],
  [/mumbai|india/, "bom"],
  [/dubai/, "dxb"],
  [/johannesburg|africa/, "jnb"],
];

// Resolves a node's free-form location string (e.g. "gru-1", "us-east", "fra") into a GeoPoint.
// Returns null when the location cannot be matched cleanly.
export function resolveGeoLocation(raw: string | null | undefined): GeoPoint | null {
  if (!raw) return null;
  const cleaned = raw.trim().toLowerCase();
  if (!cleaned) return null;

  // Match leading 3-letter IATA/PoP prefix (e.g. "gru", "gru-1", "gru1", "fra-edge").
  const prefixMatch = cleaned.match(/^([a-z]{3})(?:[-_0-9\s]|$)/);
  if (prefixMatch && POPS[prefixMatch[1]]) {
    const code = prefixMatch[1];
    return { code, ...POPS[code] };
  }

  for (const [re, code] of REGION_KEYWORDS) {
    if (re.test(cleaned) && POPS[code]) {
      return { code, ...POPS[code] };
    }
  }

  return null;
}

export const ALL_GEO_REGIONS: GeoRegion[] = ["sa", "na", "eu", "as", "oc", "af"];
