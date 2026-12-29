# Navigasi Jawa

Aplikasi navigasi Android dengan panduan belok demi belok (turn-by-turn) berbahasa Indonesia, fokus untuk Pulau Jawa. Mesin rutenya dijalankan sendiri, jadi tidak tergantung Google Maps API dan tidak ada biaya per-request.

## Fitur

- Pencarian lokasi titik A dan B langsung di aplikasi (Nominatim / OpenStreetMap)
- Navigasi suara berbahasa Indonesia — instruksi belok dibacakan tepat saat tiba di belokan
- Kartu navigasi menampilkan aksi berikutnya, jarak ke belokan, sisa jarak, dan estimasi waktu tiba
- Tiga pilihan rute otomatis (tercepat, terpendek, dan alternatifnya) — ketuk untuk ganti, garisnya beda warna
- Deteksi keluar jalur di atas 60 meter, lalu hitung rute ulang otomatis
- Mode transportasi: motor (default), mobil, sepeda, jalan kaki
- Peta terang/gelap mengikuti tema sistem, bisa ditoggle manual
- Kamera otomatis mengikuti posisi selama navigasi

## Teknologi

- **Aplikasi** — Expo SDK 58, React Native 0.88, TypeScript, bun
- **Peta** — MapLibre Native: raster OpenStreetMap untuk tema terang, CARTO dark untuk tema gelap
- **Mesin rute** — Valhalla (self-hosted lewat Docker) dengan costing `motorcycle`
- **Data** — ekstrak OSM Jawa dari Geofabrik (±900 MB, di-build sekali jadi ±2,5 GB tiles)
- **Pencarian lokasi** — Nominatim OpenStreetMap

## Cara kerja singkat

Aplikasi mengirim permintaan rute ke server Valhalla lewat HTTP. Saat development, server jalan di mesin lokal dan di-expose lewat tunnel cloudflared; URL-nya dibake ke dalam aplikasi lewat environment variable `EXPO_PUBLIC_VALHALLA_URL` pada saat build. Instruksi manuver dari Valhalla diterjemahkan ke bahasa Indonesia di sisi aplikasi, karena Valhalla sendiri belum mendukung `language=id`.

## Menjalankan

### 1. Server rute

Butuh Docker. Siapkan folder data sekali saja:

```bash
mkdir -p ~/valhalla/custom_files
wget -O ~/valhalla/custom_files/java-latest.osm.pbf \
  https://download.geofabrik.de/asia/indonesia/java/java-latest.osm.pbf

sudo docker run -d --name valhalla -p 8002:8002 \
  -v $HOME/valhalla/custom_files:/custom_files \
  ghcr.io/gis-ops/docker-valhalla/valhalla:latest
```

Container otomatis membangun graph rute dari file pbf saat pertama nyala (sekali jalan, puluhan menit). Cek kesiapan dengan `curl localhost:8002/status` — balasan JSON berarti siap dipakai.

### 2. Aplikasi

```bash
bun install
bunx expo prebuild -p android --no-install
```

Lalu set `reactNativeArchitectures=arm64-v8a` di `android/gradle.properties` (build jauh lebih cepat), dan build dengan endpoint server rute:

```bash
EXPO_PUBLIC_VALHALLA_URL=http://<ip-server>:8002 \
  ./gradlew -p android assembleRelease
```

APK jadi di `android/app/build/outputs/apk/release/app-release.apk`.

## Struktur repo

- `App.tsx` — UI utama: peta, pencarian A/B, kartu navigasi, pilihan rute, tema gelap/terang
- `src/valhalla.ts` — klien Valhalla, dekoder polyline, penerjemah instruksi ke bahasa Indonesia
- `src/geocode.ts` — pencarian lokasi lewat Nominatim
- `src/config.ts` — endpoint server rute (mengikuti `EXPO_PUBLIC_VALHALLA_URL` saat build)

## Catatan

- Nominatim publik dibatasi 1 request per detik, jadi pencarian lokasi diberi debounce 500 ms.
- Tunnel cloudflared berganti URL setiap restart. Kalau berganti, build ulang aplikasi dengan URL baru.

## Lisensi

MIT
