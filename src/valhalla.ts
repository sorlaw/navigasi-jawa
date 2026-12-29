import { VALHALLA_URL } from "./config";

export type LonLat = [number, number];

export type Maneuver = {
  instruction: string;
  time: number; // detik
  length: number; // km
  type: number;
  modifier?: string;
  begin_shape_index: number;
  end_shape_index: number;
};

export type RouteResult = {
  coords: LonLat[]; // [lng, lat] per titik bentuk
  distanceKm: number;
  durationSec: number;
  maneuvers: Maneuver[];
};

/** Dekoder polyline6 (Valhalla memakai precision 1e6). */
export function decodePolyline6(shape: string): LonLat[] {
  const coords: LonLat[] = [];
  let index = 0;
  let lat = 0;
  let lng = 0;
  while (index < shape.length) {
    let result = 0;
    let shift = 0;
    let byte: number;
    do {
      byte = shape.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    lat += result & 1 ? ~(result >> 1) : result >> 1;

    result = 0;
    shift = 0;
    do {
      byte = shape.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    lng += result & 1 ? ~(result >> 1) : result >> 1;

    coords.push([lng / 1e6, lat / 1e6]);
  }
  return coords;
}

export type Costing = "auto" | "motorcycle" | "pedestrian" | "bicycle";

type Trip = {
  summary: { length: number; time: number };
  legs: Array<{ shape: string; maneuvers: Maneuver[] }>;
};

function parseTrip(trip: Trip): RouteResult {
  const leg = trip.legs[0];
  return {
    coords: decodePolyline6(leg.shape),
    distanceKm: trip.summary.length,
    durationSec: trip.summary.time,
    maneuvers: (leg.maneuvers ?? []) as Maneuver[],
  };
}

/**
 * Ambil rute + alternatifnya (seperti web Valhalla: sampai 3 pilihan).
 * `alternates: 2` → trip utama + maks 2 alternatif (kalau engine menemukan).
 */
export async function fetchRoutes(
  origin: LonLat,
  dest: LonLat,
  costing: Costing = "auto",
): Promise<RouteResult[]> {
  const json = {
    locations: [
      { lon: origin[0], lat: origin[1] },
      { lon: dest[0], lat: dest[1] },
    ],
    costing,
    directions_options: { units: "km", language: "id" },
    alternates: 2,
  };
  const url = `${VALHALLA_URL}/route?json=${encodeURIComponent(JSON.stringify(json))}`;
  const res = await fetch(url);
  // Respon sukses Valhalla = {"trip": ...} (+ "alternates" kalau diminta);
  // respon gagal = {"error": ..., "status": ...} biasanya dengan HTTP 400.
  let data: {
    trip?: Trip;
    alternates?: Array<{ trip?: Trip }>;
    status?: string;
    error?: string;
    status_code?: number;
  } | null = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!data?.trip) {
    throw new Error(
      data?.status && data.status !== "Bad Request"
        ? data.status
        : data?.error
          ? data.error
          : `Valhalla HTTP ${res.status}`,
    );
  }
  const routes: RouteResult[] = [parseTrip(data.trip)];
  for (const alt of data.alternates ?? []) {
    if (alt?.trip) routes.push(parseTrip(alt.trip));
  }
  return routes;
}

/** Rute utama saja (dipakai untuk rute ulang saat navigasi). */
export async function fetchRoute(
  origin: LonLat,
  dest: LonLat,
  costing: Costing = "auto",
): Promise<RouteResult> {
  return (await fetchRoutes(origin, dest, costing))[0];
}

export type DirectionGlyph =
  | "rotate-360"
  | "exit-run"
  | "arrow-top-left"
  | "arrow-top-right"
  | "arrow-left"
  | "arrow-right"
  | "arrow-up"
  | "navigation";

/**
 * Petakan instruksi manuver (sudah Indonesia) ke glyph MaterialCommunityIcons
 * untuk ikon arah di kartu navigasi.
 *
 * Catatan substitusi glyph (MCI @expo/vector-icons v15.1.1 tidak menyediakan
 * nama standar untuk ini):
 *  - "roundabout"      → "rotate-360" (panah melingkar)
 *  - "corner-up-left"  → "arrow-left"
 *  - "corner-up-right" → "arrow-right"
 * Sisanya persis sesuai spesifikasi.
 */
export function directionIcon(instruction: string): DirectionGlyph {
  const s = instruction.toLowerCase();
  if (s.includes("bundaran")) return "rotate-360";
  if (s.includes("ambil jalan keluar") || s.includes("keluar di jalan keluar"))
    return "exit-run";
  if (s.includes("belok sedikit kiri")) return "arrow-top-left";
  if (s.includes("belok sedikit kanan")) return "arrow-top-right";
  if (s.includes("belok kiri") || s.includes("tajam kiri")) return "arrow-left";
  if (s.includes("belok kanan") || s.includes("tajam kanan")) return "arrow-right";
  if (s.includes("lurus") || s.includes("lanjut") || s.includes("tetap"))
    return "arrow-up";
  return "navigation";
}

/** Jarak haversine dalam meter. */
export function haversineM(a: LonLat, b: LonLat): number {
  const R = 6371000;
  const dLat = ((b[1] - a[1]) * Math.PI) / 180;
  const dLng = ((b[0] - a[0]) * Math.PI) / 180;
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((a[1] * Math.PI) / 180) *
      Math.cos((b[1] * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

/** Indeks titik rute terdekat dari posisi + jaraknya (meter). */
export function nearestOnRoute(
  pos: LonLat,
  coords: LonLat[],
): { index: number; distanceM: number } {
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < coords.length; i++) {
    const d = haversineM(pos, coords[i]);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return { index: best, distanceM: bestD };
}

const DIR_ID: Record<string, string> = {
  north: "utara",
  south: "selatan",
  east: "timur",
  west: "barat",
  northeast: "timur laut",
  northwest: "barat laut",
  southeast: "tenggara",
  southwest: "barat daya",
};

const ORDINAL_ID: Record<string, string> = {
  first: "1",
  second: "2",
  third: "3",
  fourth: "4",
  fifth: "5",
  sixth: "6",
  seventh: "7",
  eighth: "8",
  ninth: "9",
  tenth: "10",
};

const SIDE_ID: Record<string, string> = {
  left: "kiri",
  right: "kanan",
  "sharp left": "tajam kiri",
  "sharp right": "tajam kanan",
  "slight left": "sedikit kiri",
  "slight right": "sedikit kanan",
};

/**
 * Terjemahkan instruksi manuver Valhalla (Inggris) ke Indonesia.
 * Valhalla tidak mendukung language=id, jadi pola teksnya dipetakan di sini.
 * Kalau polanya tidak dikenal, teks asli dipakai apa adanya.
 */
export function indoInstruction(s: string): string {
  // instruksi majemuk ("Aksi X. Continue on Y.") → terjemahkan per kalimat
  if (/\.\s+/.test(s)) {
    return s
      .split(/\.\s+/)
      .map((p) => singleInstruction(p.endsWith(".") ? p : `${p}.`))
      .join(" ");
  }
  return singleInstruction(s);
}

function singleInstruction(s: string): string {
  let m = s.match(
    /^Enter the roundabout and take the (\w+) exit(?: onto (.*?))?\.$/i,
  );
  if (m) {
    const raw = m[1].toLowerCase();
    const n = ORDINAL_ID[raw] ?? raw.replace(/\D/g, "") ?? raw;
    return `Masuk bundaran, keluar di jalan keluar ke-${n}${m[2] ? " ke " + m[2] : ""}.`;
  }
  m = s.match(/^Exit the roundabout(?: onto (.*?))?\.$/i);
  if (m) return `Keluar bundaran${m[1] ? " ke " + m[1] : ""}.`;

  m = s.match(/^Take the (\w+) exit\.$/i);
  if (m) {
    const raw = m[1].toLowerCase();
    const n = ORDINAL_ID[raw] ?? raw.replace(/\D/g, "");
    return `Ambil jalan keluar ke-${n}.`;
  }

  m = s.match(/^Turn (left|right) to stay on (.*?)\.$/i);
  if (m) return `Belok ${SIDE_ID[m[1].toLowerCase()]}, tetap di ${m[2]}.`;

  m = s.match(
    /^Turn (sharp left|sharp right|slight left|slight right|left|right)(?: toward (.*?))?(?: onto (.*?))?\.?$/i,
  );
  if (m) {
    const side = SIDE_ID[m[1].toLowerCase()] ?? m[1];
    const target = m[2] ?? m[3];
    return `Belok ${side}${target ? ` menuju ${target}` : ""}.`;
  }

  m = s.match(/^Make a (left|right) U-turn(?: onto (.*?))?\.$/i);
  if (m)
    return `Putar balik ke ${SIDE_ID[m[1].toLowerCase()]}${m[2] ? ` ke ${m[2]}` : ""}.`;

  m = s.match(/^Bear (left|right) to stay on (.*?)\.$/i);
  if (m) return `Belok sedikit ${SIDE_ID[m[1].toLowerCase()]}, tetap di ${m[2]}.`;

  m = s.match(/^Bear (left|right) (?:onto|toward) (.*?)\.$/i);
  if (m) return `Belok sedikit ${SIDE_ID[m[1].toLowerCase()]} ke ${m[2]}.`;

  m = s.match(/^Keep (left|right) to (?:stay on|take) (.*?)(?: toward (.*?))?\.?$/i);
  if (m)
    return `Tetap di ${SIDE_ID[m[1].toLowerCase()]}, lanjut di ${m[2]}${m[3] ? ` menuju ${m[3]}` : ""}.`;

  m = s.match(/^Stay straight to take the (\w+) ramp\.$/i);
  if (m) return `Lurus terus, ambil jalur masuk ke-${m[1]}.`;

  m = s.match(
    /^Take the (\w+) ramp on the (left|right) toward (.*?)\.$/i,
  );
  if (m)
    return `Ambil jalur masuk ke-${m[1]} di ${SIDE_ID[m[2].toLowerCase()]} menuju ${m[3]}.`;

  m = s.match(
    /^Take exit (\d+) onto (.*?)(?: toward (.*?))?\.$/i,
  );
  if (m)
    return `Keluar di jalan keluar ${m[1]} ke ${m[2]}${m[3] ? ` menuju ${m[3]}` : ""}.`;

  m = s.match(
    /^Drive (north|south|east|west|northeast|northwest|southeast|southwest)(?: on (.*?))?\.?$/i,
  );
  if (m)
    return `Lurus ke arah ${DIR_ID[m[1].toLowerCase()]}${m[2] ? ` di ${m[2]}` : ""}.`;

  m = s.match(/^Continue(?:\s+(?:on|onto)\s+(.*?))?\.?$/i);
  if (m) return `Lanjut${m[1] ? ` di ${m[1]}` : ""}.`;

  m = s.match(/^Your destination is on the (left|right)\.$/i);
  if (m) return `Tujuan ada di ${SIDE_ID[m[1].toLowerCase()]}.`;

  if (/arrived at your destination/i.test(s)) return "Anda telah tiba di tujuan.";

  return s;
}
