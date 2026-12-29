import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useColorScheme,
  View,
} from "react-native";
import {
  Camera,
  GeoJSONSource,
  Layer,
  Map,
  Marker,
  UserLocation,
  type CameraRef,
  type StyleSpecification,
} from "@maplibre/maplibre-react-native";
import * as Location from "expo-location";
import * as Speech from "expo-speech";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import {
  directionIcon,
  fetchRoute,
  fetchRoutes,
  indoInstruction,
  nearestOnRoute,
  type Costing,
  type LonLat,
  type RouteResult,
} from "./src/valhalla";
import { searchPlaces, type GeoResult } from "./src/geocode";

type ThemeName = "light" | "dark";

/** Token warna per tema — dipakai StyleSheet (makeStyles) dan warna inline. */
type Palette = {
  bg: string; // background aplikasi
  panel: string; // panel bawah & search card
  hintBg: string; // kartu hint
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  input: string; // teks di TextInput
  placeholder: string;
  accent: string; // biru aksen
  accentSoft: string; // biru muda (costing aktif)
  chip: string; // tombol costing non-aktif
  divider: string;
  rowDivider: string;
  markerA: string;
  markerB: string;
  navBg: string; // kartu instruksi navigasi
  navSub: string; // teks sekunder kartu navigasi
  errorBg: string;
  errorText: string;
  ghostBg: string; // tombol Reset
  ghostText: string;
  toggleBg: string; // tombol tema
  toggleIcon: string;
};

const LIGHT: Palette = {
  bg: "#eceff1",
  panel: "rgba(255,255,255,0.97)",
  hintBg: "rgba(255,255,255,0.95)",
  textPrimary: "#263238",
  textSecondary: "#546e7a",
  textMuted: "#78909c",
  input: "#263238",
  placeholder: "#90a4ae",
  accent: "#1565c0",
  accentSoft: "#e3f2fd",
  chip: "#eceff1",
  divider: "#cfd8dc",
  rowDivider: "#eceff1",
  markerA: "#2e7d32",
  markerB: "#c62828",
  navBg: "#1565c0",
  navSub: "#bbdefb",
  errorBg: "#ffebee",
  errorText: "#c62828",
  ghostBg: "#eceff1",
  ghostText: "#37474f",
  toggleBg: "#ffffff",
  toggleIcon: "#546e7a",
};

const DARK: Palette = {
  bg: "#101820",
  panel: "rgba(30,41,59,0.97)",
  hintBg: "rgba(30,41,59,0.95)",
  textPrimary: "#eceff1",
  textSecondary: "#b0bec5",
  textMuted: "#90a4ae",
  input: "#eceff1",
  placeholder: "#78909c",
  accent: "#64b5f6",
  accentSoft: "#1c3a5e",
  chip: "#263238",
  divider: "#37474f",
  rowDivider: "#263238",
  markerA: "#66bb6a",
  markerB: "#ef5350",
  navBg: "#0d47a1",
  navSub: "#bbdefb",
  errorBg: "#3e1f23",
  errorText: "#ef9a9a",
  ghostBg: "#263238",
  ghostText: "#eceff1",
  toggleBg: "#263238",
  toggleIcon: "#eceff1",
};

/** Sumber raster peta mengikuti tema: terang = OSM, gelap = CARTO dark. */
function makeMapStyle(theme: ThemeName): StyleSpecification {
  return {
    version: 8,
    sources: {
      base: {
        type: "raster",
        tiles: [
          theme === "dark"
            ? "https://basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png?key=cb1_5wps_1_8e9c3a6baef02f9f12a94fe8"
            : "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
        ],
        tileSize: 256,
        maxzoom: 19,
        attribution:
          theme === "dark"
            ? "© OpenStreetMap, © CARTO"
            : "© OpenStreetMap contributors",
      },
    },
    layers: [{ id: "base", type: "raster", source: "base" }],
  };
}

type RouteGeoJSON = {
  type: "FeatureCollection";
  features: Array<{
    type: "Feature";
    properties: Record<string, unknown>;
    geometry: { type: "LineString"; coordinates: LonLat[] };
  }>;
};

const EMPTY_ROUTE: RouteGeoJSON = { type: "FeatureCollection", features: [] };

const COSTING_META: Record<
  Costing,
  { label: string; icon: keyof typeof MaterialCommunityIcons.glyphMap }
> = {
  motorcycle: { label: "Motor", icon: "motorbike" },
  auto: { label: "Mobil", icon: "car" },
  bicycle: { label: "Sepeda", icon: "bike" },
  pedestrian: { label: "Jalan Kaki", icon: "walk" },
};

function fmtDuration(sec: number): string {
  const m = Math.round(sec / 60);
  if (m < 60) return `${m} mnt`;
  return `${Math.floor(m / 60)} j ${m % 60} mnt`;
}

export default function App() {
  const camRef = useRef<CameraRef>(null);
  const [origin, setOrigin] = useState<LonLat | null>(null);
  const [dest, setDest] = useState<LonLat | null>(null);
  const [route, setRoute] = useState<RouteResult | null>(null);
  const [routeOptions, setRouteOptions] = useState<RouteResult[]>([]);
  const [routeIdx, setRouteIdx] = useState(0);
  const [costing, setCosting] = useState<Costing>("motorcycle");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hasPermission, setHasPermission] = useState(false);

  // tema: default ikut sistem, bisa ditoggle manual (bulat/matahari)
  const systemScheme = useColorScheme();
  const [themeOverride, setThemeOverride] = useState<ThemeName | null>(null);
  const theme: ThemeName =
    themeOverride ?? (systemScheme === "dark" ? "dark" : "light");
  const palette = theme === "dark" ? DARK : LIGHT;
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const mapStyle = useMemo(() => makeMapStyle(theme), [theme]);
  const toggleTheme = useCallback(
    () => setThemeOverride(theme === "dark" ? "light" : "dark"),
    [theme],
  );

  // pencarian lokasi (geocoding)
  const [qA, setQA] = useState("");
  const [qB, setQB] = useState("");
  const [resA, setResA] = useState<GeoResult[]>([]);
  const [resB, setResB] = useState<GeoResult[]>([]);
  const [openField, setOpenField] = useState<"A" | "B" | null>(null);
  const [searching, setSearching] = useState(false);
  const [locating, setLocating] = useState(false);
  const searchSeq = useRef(0);

  // navigasi
  const [navigating, setNavigating] = useState(false);
  const [pos, setPos] = useState<LonLat | null>(null);
  const [nextIdx, setNextIdx] = useState<number>(0);
  const reroutingRef = useRef(false);
  const navigatingRef = useRef(false);
  const nextIdxRef = useRef(0);
  navigatingRef.current = navigating;

  useEffect(() => {
    (async () => {
      const { status } = await Location.requestForegroundPermissionsAsync();
      setHasPermission(status === "granted");
    })();
  }, []);

  // debounce pencarian lokasi (Nominatim publik: maksimal 1 request/detik)
  useEffect(() => {
    if (!openField) return;
    const q = (openField === "A" ? qA : qB).trim();
    if (q.length < 3) {
      if (openField === "A") setResA([]);
      else setResB([]);
      setSearching(false);
      return;
    }
    const seq = ++searchSeq.current;
    setSearching(true);
    const t = setTimeout(() => {
      searchPlaces(q)
        .then((r) => {
          if (seq !== searchSeq.current) return;
          if (openField === "A") setResA(r);
          else setResB(r);
        })
        .catch(() => {
          if (seq !== searchSeq.current) return;
          if (openField === "A") setResA([]);
          else setResB([]);
        })
        .finally(() => {
          if (seq === searchSeq.current) setSearching(false);
        });
    }, 500);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qA, qB, openField]);

  // akumulasi jarak per titik bentuk rute (meter)
  const cum = useMemo(() => {
    if (!route) return null;
    const arr = new Float64Array(route.coords.length);
    for (let i = 1; i < route.coords.length; i++) {
      const a = route.coords[i - 1];
      const b = route.coords[i];
      const dLat = ((b[1] - a[1]) * Math.PI) / 180;
      const dLng = ((b[0] - a[0]) * Math.PI) / 180;
      const s =
        Math.sin(dLat / 2) ** 2 +
        Math.cos((a[1] * Math.PI) / 180) *
          Math.cos((b[1] * Math.PI) / 180) *
          Math.sin(dLng / 2) ** 2;
      arr[i] = arr[i - 1] + 2 * 6371000 * Math.asin(Math.sqrt(s));
    }
    return arr;
  }, [route]);

  const routeGeojson: RouteGeoJSON = useMemo(
    () =>
      route
        ? {
            type: "FeatureCollection",
            features: [
              {
                type: "Feature",
                properties: {},
                geometry: { type: "LineString", coordinates: route.coords },
              },
            ],
          }
        : EMPTY_ROUTE,
    [route],
  );

  // rute alternatif (bukan yang dipilih) — digambar lebih tipis & abu
  const routeAltGeojson: RouteGeoJSON = useMemo(() => {
    const alts = routeOptions.filter((_, i) => i !== routeIdx);
    if (alts.length === 0) return EMPTY_ROUTE;
    return {
      type: "FeatureCollection",
      features: alts.map((r) => ({
        type: "Feature" as const,
        properties: {},
        geometry: { type: "LineString" as const, coordinates: r.coords },
      })),
    };
  }, [routeOptions, routeIdx]);

  // indeks rute tercepat & terpendek (label di kartu pilihan rute)
  const fastestIdx = useMemo(() => {
    if (routeOptions.length < 2) return -1;
    let b = 0;
    routeOptions.forEach((r, i) => {
      if (r.durationSec < routeOptions[b].durationSec) b = i;
    });
    return b;
  }, [routeOptions]);
  const shortestIdx = useMemo(() => {
    if (routeOptions.length < 2) return -1;
    let b = 0;
    routeOptions.forEach((r, i) => {
      if (r.distanceKm < routeOptions[b].distanceKm) b = i;
    });
    return b;
  }, [routeOptions]);

  // pasang rute ke kamera (fit ke seluruh jalur)
  const fitRoute = useCallback((r: RouteResult) => {
    if (r.coords.length < 2) return;
    const lngs = r.coords.map((p) => p[0]);
    const lats = r.coords.map((p) => p[1]);
    camRef.current?.fitBounds(
      [Math.min(...lngs), Math.min(...lats), Math.max(...lngs), Math.max(...lats)],
      { padding: { top: 140, right: 60, bottom: 280, left: 60 }, duration: 1200 },
    );
  }, []);

  // bersihkan rute beserta pilihan alternatifnya
  const clearRoute = useCallback(() => {
    setRoute(null);
    setRouteOptions([]);
    setRouteIdx(0);
  }, []);

  const getRoute = useCallback(async (o: LonLat, d: LonLat, c: Costing) => {
    setLoading(true);
    setError(null);
    try {
      const routes = await fetchRoutes(o, d, c);
      const r = routes[0];
      setRouteOptions(routes);
      setRouteIdx(0);
      setRoute(r);
      fitRoute(r);
    } catch (e) {
      clearRoute();
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [fitRoute, clearRoute]);

  // pilih salah satu rute alternatif (kartu pilihan rute)
  const selectRoute = useCallback(
    (i: number) => {
      const r = routeOptions[i];
      if (!r) return;
      setRouteIdx(i);
      setRoute(r);
      fitRoute(r);
    },
    [routeOptions, fitRoute],
  );

  // pilih hasil search → jadikan titik A/B, terbang ke lokasi, hitung rute
  const pickResult = useCallback(
    (which: "A" | "B", r: GeoResult) => {
      const p: LonLat = [r.lon, r.lat];
      let o = origin;
      let d = dest;
      if (which === "A") {
        o = p;
        setOrigin(p);
        setQA("");
        setResA([]);
      } else {
        d = p;
        setDest(p);
        setQB("");
        setResB([]);
      }
      setOpenField(null);
      setError(null);
      camRef.current?.flyTo({ center: p, zoom: 15, duration: 1200 });
      if (o && d) getRoute(o, d, costing);
      else clearRoute();
    },
    [origin, dest, costing, getRoute, clearRoute],
  );

  // tombol "lokasi saya": terbang ke posisi GPS sekarang
  const locateMe = useCallback(async () => {
    let granted = hasPermission;
    if (!granted) {
      const { status } = await Location.requestForegroundPermissionsAsync();
      granted = status === "granted";
      setHasPermission(granted);
    }
    if (!granted) {
      setError("Izin lokasi belum diberikan");
      return;
    }
    setLocating(true);
    setError(null);
    try {
      const loc = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      });
      const p: LonLat = [loc.coords.longitude, loc.coords.latitude];
      camRef.current?.flyTo({ center: p, zoom: 16, duration: 1200 });
      if (!origin) {
        setOrigin(p);
        clearRoute();
      }
    } catch {
      setError("Gagal mendapat lokasi saat ini");
    } finally {
      setLocating(false);
    }
  }, [hasPermission, origin, clearRoute]);

  const onMapPress = useCallback(
    (e: { nativeEvent: { lngLat: LonLat } }) => {
      if (navigatingRef.current || loading) return;
      const p: LonLat = [e.nativeEvent.lngLat[0], e.nativeEvent.lngLat[1]];
      if (!origin) {
        setOrigin(p);
        setDest(null);
        clearRoute();
        setError(null);
      } else {
        setDest(p);
        getRoute(origin, p, costing);
      }
    },
    [origin, loading, costing, getRoute, clearRoute],
  );

  const changeCosting = useCallback(
    (c: Costing) => {
      setCosting(c);
      if (origin && dest) getRoute(origin, dest, c);
    },
    [origin, dest, getRoute],
  );

  const reset = useCallback(() => {
    setNavigating(false);
    setOrigin(null);
    setDest(null);
    clearRoute();
    setError(null);
    setPos(null);
    setNextIdx(0);
    nextIdxRef.current = 0;
  }, [clearRoute]);

  // loop navigasi: pantau GPS, deteksi salah rute, umumkan manuver
  useEffect(() => {
    if (!navigating || !route || !dest || !cum) return;
    let sub: Location.LocationSubscription | null = null;
    let cancelled = false;
    const r0 = route;
    const cum0 = cum;
    (async () => {
      sub = await Location.watchPositionAsync(
        { accuracy: Location.Accuracy.BestForNavigation, distanceInterval: 5 },
        async (loc) => {
          if (cancelled) return;
          const p: LonLat = [loc.coords.longitude, loc.coords.latitude];
          setPos(p);
          // kamera ikuti posisi (panning tiap update GPS, zoom tetap)
          camRef.current?.easeTo({ center: p, duration: 700 });

          const near = nearestOnRoute(p, r0.coords);

          // keluar jalur > 60 m → rute ulang
          if (near.distanceM > 60 && !reroutingRef.current) {
            reroutingRef.current = true;
            try {
              const r = await fetchRoute(p, dest, costing);
              if (!cancelled && navigatingRef.current) {
                setRoute(r);
                setRouteOptions([r]);
                setRouteIdx(0);
              }
            } catch {
              /* biarkan, coba lagi di update berikutnya */
            } finally {
              reroutingRef.current = false;
            }
            return;
          }

          const remaining = Math.max(0, cum0[cum0.length - 1] - cum0[near.index]);
          if (remaining < 25) {
            Speech.speak("Anda telah tiba di tujuan.", { language: "id-ID" });
            setNavigating(false);
            return;
          }

          // manuver berikutnya = pertama yang berakhir setelah posisi sekarang
          const idx = r0.maneuvers.findIndex(
            (m) => m.end_shape_index > near.index,
          );
          if (idx >= 0 && idx !== nextIdxRef.current) {
            nextIdxRef.current = idx;
            setNextIdx(idx);
            Speech.speak(indoInstruction(r0.maneuvers[idx].instruction), {
              language: "id-ID",
            });
          }
        },
      );
    })();
    return () => {
      cancelled = true;
      sub?.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [navigating, route?.coords.length, dest, costing]);

  useEffect(() => {
    if (!navigating) {
      nextIdxRef.current = 0;
      setNextIdx(0);
    }
  }, [navigating]);

  // info panel navigasi
  const navInfo = useMemo(() => {
    if (!navigating || !route || !cum || !pos) return null;
    const near = nearestOnRoute(pos, route.coords);
    const remaining = Math.max(0, cum[cum.length - 1] - cum[near.index]);
    // Tampilkan aksi BERIKUTNYA (maneuver setelah yang sedang dijalani)
    // dengan jarak sampai aksi itu dieksekusi — seperti peta navigasi umumnya.
    // (maneuver[j] = aksi di begin_shape_index[j], diumumkan suara saat tiba)
    const nextM = route.maneuvers[nextIdx + 1];
    const distToNext = nextM
      ? Math.max(0, cum[nextM.begin_shape_index] - cum[near.index])
      : remaining;
    const speed =
      route.durationSec > 0 ? (route.distanceKm * 1000) / route.durationSec : 8;
    return {
      instruction: indoInstruction(nextM?.instruction ?? "Menuju tujuan"),
      distToNext,
      remainingM: remaining,
      etaSec: remaining / Math.max(speed, 1),
    };
  }, [navigating, route, cum, pos, nextIdx]);

  const startNav = useCallback(() => {
    if (!route || !dest) return;
    Speech.speak("Navigasi dimulai.", { language: "id-ID" });
    // zoom masuk ke posisi sekarang supaya langsung terlihat dekat
    const focus = pos ?? origin;
    if (focus) camRef.current?.flyTo({ center: focus, zoom: 16, duration: 1200 });
    setNavigating(true);
    setNextIdx(0);
    nextIdxRef.current = 0;
  }, [route, dest, pos, origin]);

  return (
    <View style={styles.container}>
      <Map
        style={StyleSheet.absoluteFill}
        mapStyle={mapStyle}
        onPress={onMapPress}
      >
        <Camera
          ref={camRef}
          initialViewState={{ center: [106.8272, -6.1754], zoom: 11 }}
        />
        <GeoJSONSource id="route-alt-src" data={routeAltGeojson}>
          <Layer
            id="route-alt-line"
            type="line"
            source="route-alt-src"
            paint={{
              "line-color": theme === "dark" ? "#b0bec5" : "#90a4ae",
              "line-width": 4,
              "line-opacity": 0.75,
            }}
            layout={{ "line-cap": "round", "line-join": "round" }}
          />
        </GeoJSONSource>
        <GeoJSONSource id="route-src" data={routeGeojson}>
          <Layer
            id="route-casing"
            type="line"
            source="route-src"
            paint={{
              "line-color": theme === "dark" ? "#0f2d55" : "#1565c0",
              "line-width": 9,
            }}
            layout={{ "line-cap": "round", "line-join": "round" }}
          />
          <Layer
            id="route-line"
            type="line"
            source="route-src"
            paint={{
              "line-color": theme === "dark" ? "#64b5f6" : "#42a5f5",
              "line-width": 5,
            }}
            layout={{ "line-cap": "round", "line-join": "round" }}
          />
        </GeoJSONSource>
        {origin && (
          <Marker lngLat={origin} id="marker-a">
            <View style={[styles.marker, { backgroundColor: palette.markerA }]}>
              <Text style={styles.markerText}>A</Text>
            </View>
          </Marker>
        )}
        {dest && (
          <Marker lngLat={dest} id="marker-b">
            <View style={[styles.marker, { backgroundColor: palette.markerB }]}>
              <Text style={styles.markerText}>B</Text>
            </View>
          </Marker>
        )}
        {hasPermission && <UserLocation animated accuracy />}
      </Map>

      {/* kartu atas: pencarian A/B, instruksi navigasi / hint */}
      <View style={styles.topCard} pointerEvents="box-none">
        {!navigating && (
          <View style={styles.searchCard}>
            {(["A", "B"] as const).map((which) => {
              const q = which === "A" ? qA : qB;
              const res = which === "A" ? resA : resB;
              const open = openField === which;
              return (
                <View key={which} style={styles.searchBlock}>
                  <View style={styles.searchRow}>
                    <MaterialCommunityIcons
                      name={which === "A" ? "map-marker-outline" : "map-marker"}
                      size={18}
                      color={which === "A" ? palette.markerA : palette.markerB}
                    />
                    <TextInput
                      style={styles.searchInput}
                      placeholder={
                        which === "A"
                          ? "Titik A — cari lokasi awal"
                          : "Titik B — cari tujuan"
                      }
                      placeholderTextColor={palette.placeholder}
                      value={q}
                      onChangeText={which === "A" ? setQA : setQB}
                      onFocus={() => setOpenField(which)}
                      returnKeyType="search"
                      autoCorrect={false}
                    />
                    {q.length > 0 && (
                      <Pressable
                        onPress={() => {
                          if (which === "A") {
                            setQA("");
                            setResA([]);
                          } else {
                            setQB("");
                            setResB([]);
                          }
                          setOpenField(null);
                        }}
                      >
                        <MaterialCommunityIcons
                          name="close-circle"
                          size={18}
                          color={palette.placeholder}
                        />
                      </Pressable>
                    )}
                  </View>
                  {open && (
                    <View style={styles.resultsBox}>
                      {searching && (
                        <ActivityIndicator
                          style={{ paddingVertical: 10 }}
                          color={palette.accent}
                        />
                      )}
                      {!searching && res.length === 0 && q.trim().length >= 3 && (
                        <Text style={styles.resultEmpty}>
                          Lokasi tidak ditemukan
                        </Text>
                      )}
                      {!searching &&
                        res.map((r, i) => (
                          <Pressable
                            key={`${r.lon}-${r.lat}-${i}`}
                            style={styles.resultRow}
                            onPress={() => pickResult(which, r)}
                          >
                            <MaterialCommunityIcons
                              name="magnify"
                              size={15}
                              color={palette.textSecondary}
                            />
                            <View style={styles.resultText}>
                              <Text style={styles.resultName} numberOfLines={1}>
                                {r.name}
                              </Text>
                              <Text style={styles.resultDetail} numberOfLines={1}>
                                {r.detail}
                              </Text>
                            </View>
                          </Pressable>
                        ))}
                    </View>
                  )}
                </View>
              );
            })}
          </View>
        )}
        {navInfo ? (
          <View style={styles.navCard}>
            <View style={styles.navRow}>
              <MaterialCommunityIcons
                name={directionIcon(navInfo.instruction)}
                size={28}
                color="#fff"
                style={styles.navIcon}
              />
              <View style={styles.navTextCol}>
                <Text style={styles.navInstruction}>{navInfo.instruction}</Text>
                <Text style={styles.navSub}>
                  {navInfo.distToNext < 1000
                    ? `${Math.round(navInfo.distToNext)} m lagi`
                    : `${(navInfo.distToNext / 1000).toFixed(1)} km lagi`}
                  {" · "}
                  sisa {(navInfo.remainingM / 1000).toFixed(1)} km · ±
                  {fmtDuration(navInfo.etaSec)}
                </Text>
              </View>
            </View>
          </View>
        ) : (
          <View style={styles.hintCard}>
            <Text style={styles.hintText}>
              {loading
                ? "Menghitung rute…"
                : !origin
                  ? "Cari titik A di kolom atas, atau ketuk peta"
                  : !dest
                    ? "Cari titik B di kolom atas, atau ketuk peta lagi"
                    : route
                      ? `Rute siap · ${route.distanceKm.toFixed(1)} km · ${fmtDuration(route.durationSec)}`
                      : "Ketuk peta untuk mengganti tujuan"}
            </Text>
          </View>
        )}
        {error && (
          <View style={styles.errorCard}>
            <Text style={styles.errorText}>{error}</Text>
          </View>
        )}
        {loading && (
          <ActivityIndicator style={{ marginTop: 8 }} color={palette.accent} />
        )}
      </View>

      {/* toggle tema: pojok kanan atas, di luar kartu supaya tidak ketutup */}
      <Pressable
        style={styles.themeToggle}
        onPress={toggleTheme}
        hitSlop={8}
        accessibilityLabel={
          theme === "dark" ? "Ganti ke tema terang" : "Ganti ke tema gelap"
        }
      >
        <MaterialCommunityIcons
          name={theme === "dark" ? "weather-sunny" : "weather-night"}
          size={22}
          color={palette.toggleIcon}
        />
      </Pressable>

      {/* tombol lokasi saya saat ini */}
      {!navigating && (
        <Pressable style={styles.fab} onPress={locateMe} disabled={locating}>
          {locating ? (
            <ActivityIndicator color="#1565c0" />
          ) : (
            <MaterialCommunityIcons
              name="crosshairs-gps"
              size={24}
              color={palette.accent}
            />
          )}
        </Pressable>
      )}

      {/* panel bawah */}
      <View style={styles.bottomPanel}>
        {!navigating && routeOptions.length > 1 && (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={styles.altRow}
            contentContainerStyle={styles.altRowContent}
          >
            {routeOptions.map((r, i) => (
              <Pressable
                key={i}
                onPress={() => selectRoute(i)}
                style={[styles.altChip, i === routeIdx && styles.altChipActive]}
              >
                <Text
                  style={[
                    styles.altChipDur,
                    i === routeIdx && styles.altChipTextActive,
                  ]}
                >
                  {fmtDuration(r.durationSec)}
                </Text>
                <Text
                  style={[
                    styles.altChipSub,
                    i === routeIdx && styles.altChipSubActive,
                  ]}
                >
                  {r.distanceKm.toFixed(1)} km
                  {i === fastestIdx
                    ? " · Tercepat"
                    : i === shortestIdx
                      ? " · Terpendek"
                      : ""}
                </Text>
              </Pressable>
            ))}
          </ScrollView>
        )}
        {!navigating && (
          <View style={styles.costingRow}>
            {(Object.keys(COSTING_META) as Costing[]).map((c) => (
              <Pressable
                key={c}
                onPress={() => changeCosting(c)}
                style={[styles.costingBtn, costing === c && styles.costingActive]}
              >
                <MaterialCommunityIcons
                  name={COSTING_META[c].icon}
                  size={15}
                  color={costing === c ? palette.accent : palette.textSecondary}
                />
                <Text
                  style={[
                    styles.costingText,
                    costing === c && styles.costingTextActive,
                  ]}
                >
                  {COSTING_META[c].label}
                </Text>
              </Pressable>
            ))}
          </View>
        )}
        <View style={styles.buttonRow}>
          {navigating ? (
            <Pressable
              style={[styles.btn, styles.btnDanger]}
              onPress={() => setNavigating(false)}
            >
              <Text style={styles.btnText}>Berhenti</Text>
            </Pressable>
          ) : (
            <>
              <Pressable
                style={[styles.btn, styles.btnPrimary, !route && styles.btnDisabled]}
                onPress={startNav}
                disabled={!route}
              >
                <View style={styles.btnInner}>
                  <MaterialCommunityIcons name="navigation" size={16} color="#fff" />
                  <Text style={styles.btnText}>Mulai Navigasi</Text>
                </View>
              </Pressable>
              <Pressable
                style={[styles.btn, styles.btnGhost, !origin && styles.btnDisabled]}
                onPress={reset}
                disabled={!origin}
              >
                <Text style={[styles.btnText, { color: palette.ghostText }]}>
                  Reset
                </Text>
              </Pressable>
            </>
          )}
        </View>
      </View>
    </View>
  );
}

function makeStyles(theme: ThemeName) {
  const c = theme === "dark" ? DARK : LIGHT;
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: c.bg },
    topCard: {
      position: "absolute",
      top: 56,
      left: 12,
      right: 64, // sisakan ruang untuk tombol tema di pojok kanan
      alignItems: "center",
    },
    themeToggle: {
      position: "absolute",
      top: 56,
      right: 12,
      width: 44,
      height: 44,
      borderRadius: 22,
      backgroundColor: c.toggleBg,
      alignItems: "center",
      justifyContent: "center",
      elevation: 4,
      shadowColor: "#000",
      shadowOpacity: 0.2,
      shadowRadius: 4,
      shadowOffset: { width: 0, height: 2 },
    },
    hintCard: {
      backgroundColor: c.hintBg,
      borderRadius: 12,
      paddingHorizontal: 16,
      paddingVertical: 10,
      elevation: 3,
      shadowColor: "#000",
      shadowOpacity: 0.15,
      shadowRadius: 4,
      shadowOffset: { width: 0, height: 2 },
    },
    hintText: { fontSize: 14, color: c.textPrimary, fontWeight: "500" },
    navCard: {
      backgroundColor: c.navBg,
      borderRadius: 14,
      paddingHorizontal: 16,
      paddingVertical: 12,
      elevation: 4,
      shadowColor: "#000",
      shadowOpacity: 0.2,
      shadowRadius: 5,
      shadowOffset: { width: 0, height: 3 },
      width: "100%",
    },
    navRow: { flexDirection: "row", alignItems: "center", gap: 12 },
    navIcon: { flexShrink: 0 },
    navTextCol: { flex: 1 },
    navInstruction: { color: "#fff", fontSize: 25, fontWeight: "700" },
    navSub: { color: c.navSub, fontSize: 16, marginTop: 4 },
    errorCard: {
      backgroundColor: c.errorBg,
      borderRadius: 10,
      paddingHorizontal: 14,
      paddingVertical: 8,
      marginTop: 8,
    },
    errorText: { color: c.errorText, fontSize: 13 },
    marker: {
      width: 30,
      height: 30,
      borderRadius: 15,
      borderWidth: 2,
      borderColor: "#fff",
      alignItems: "center",
      justifyContent: "center",
      elevation: 4,
    },
    markerText: { color: "#fff", fontWeight: "800", fontSize: 14 },
    bottomPanel: {
      position: "absolute",
      left: 12,
      right: 12,
      bottom: 28,
      backgroundColor: c.panel,
      borderRadius: 16,
      padding: 12,
      elevation: 5,
      shadowColor: "#000",
      shadowOpacity: 0.18,
      shadowRadius: 6,
      shadowOffset: { width: 0, height: 3 },
    },
    altRow: { marginBottom: 10 },
    altRowContent: { gap: 8 },
    altChip: {
      paddingHorizontal: 14,
      paddingVertical: 8,
      borderRadius: 12,
      backgroundColor: c.chip,
      borderWidth: 1.5,
      borderColor: "transparent",
      alignItems: "center",
    },
    altChipActive: { borderColor: c.accent, backgroundColor: c.accentSoft },
    altChipDur: { color: c.textPrimary, fontSize: 15, fontWeight: "700" },
    altChipTextActive: { color: c.accent },
    altChipSub: { color: c.textSecondary, fontSize: 11, marginTop: 1 },
    altChipSubActive: { color: c.accent },
    costingRow: { flexDirection: "row", gap: 8, marginBottom: 10 },
    costingBtn: {
      flex: 1,
      paddingVertical: 8,
      borderRadius: 10,
      backgroundColor: c.chip,
      flexDirection: "row",
      gap: 4,
      alignItems: "center",
      justifyContent: "center",
    },
    costingActive: { backgroundColor: c.accentSoft },
    costingText: { fontSize: 13, color: c.textSecondary, fontWeight: "600" },
    costingTextActive: { color: c.accent },
    buttonRow: { flexDirection: "row", gap: 8 },
    btn: {
      flex: 1,
      paddingVertical: 13,
      borderRadius: 12,
      alignItems: "center",
    },
    btnPrimary: { backgroundColor: "#2e7d32" },
    btnDanger: { backgroundColor: "#c62828" },
    btnGhost: { backgroundColor: c.ghostBg, flex: 0.45 },
    btnDisabled: { opacity: 0.45 },
    btnText: { color: "#fff", fontWeight: "700", fontSize: 15 },
    btnInner: { flexDirection: "row", alignItems: "center", gap: 6 },
    searchCard: {
      width: "100%",
      backgroundColor: c.panel,
      borderRadius: 14,
      paddingHorizontal: 12,
      paddingVertical: 6,
      elevation: 4,
      shadowColor: "#000",
      shadowOpacity: 0.18,
      shadowRadius: 5,
      shadowOffset: { width: 0, height: 3 },
      marginBottom: 8,
    },
    searchBlock: { paddingVertical: 4 },
    searchRow: { flexDirection: "row", alignItems: "center", gap: 8 },
    searchInput: {
      flex: 1,
      fontSize: 14.5,
      color: c.input,
      paddingVertical: 8,
    },
    resultsBox: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: c.divider,
      marginTop: 4,
      maxHeight: 220,
    },
    resultRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingVertical: 9,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: c.rowDivider,
    },
    resultText: { flex: 1 },
    resultName: { fontSize: 14, fontWeight: "600", color: c.textPrimary },
    resultDetail: { fontSize: 12, color: c.textMuted, marginTop: 1 },
    resultEmpty: { fontSize: 13, color: c.textMuted, paddingVertical: 10 },
    fab: {
      position: "absolute",
      right: 14,
      bottom: 168,
      width: 48,
      height: 48,
      borderRadius: 24,
      backgroundColor: c.panel,
      alignItems: "center",
      justifyContent: "center",
      elevation: 5,
      shadowColor: "#000",
      shadowOpacity: 0.2,
      shadowRadius: 5,
      shadowOffset: { width: 0, height: 3 },
    },
  });
}
