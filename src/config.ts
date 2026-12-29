// Endpoint server routing Valhalla (self-hosted di laptop).
// Bisa di-override saat build: EXPO_PUBLIC_VALHALLA_URL=https://xxx bunx expo run:android
export const VALHALLA_URL =
  process.env.EXPO_PUBLIC_VALHALLA_URL ?? "http://100.77.136.122:8002";
