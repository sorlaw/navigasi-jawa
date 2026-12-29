// Geocoding pakai Nominatim publik (OSM) — layanan yang sama dipakai website Valhalla.
// Dibatasi ke Indonesia (countrycodes=id) supaya hasil selalu di area ekstrak Jawa.

const NOMINATIM = "https://nominatim.openstreetmap.org/search";
const UA = "NavigasiJawa/1.0 (aplikasi navigasi pribadi)";

export type GeoResult = {
  name: string; // nama utama, mis. "Alun-alun Bandung"
  detail: string; // sisa alamat, mis. "Regol, Kota Bandung, Jawa Barat, ..."
  lon: number;
  lat: number;
};

type NominatimItem = {
  display_name: string;
  name?: string;
  lon: string;
  lat: string;
};

export async function searchPlaces(q: string): Promise<GeoResult[]> {
  const url =
    `${NOMINATIM}?format=jsonv2&limit=5&countrycodes=id` +
    `&q=${encodeURIComponent(q)}`;
  const res = await fetch(url, {
    headers: { "User-Agent": UA, "Accept-Language": "id,en" },
  });
  if (!res.ok) throw new Error(`Geocoder HTTP ${res.status}`);
  const data = (await res.json()) as NominatimItem[];
  return data.map((r) => {
    const parts = r.display_name.split(", ");
    return {
      name: r.name && r.name.length > 0 ? r.name : parts[0],
      detail: parts.slice(1).join(", "),
      lon: Number(r.lon),
      lat: Number(r.lat),
    };
  });
}
