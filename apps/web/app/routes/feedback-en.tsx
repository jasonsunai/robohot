export { default, handle, meta } from "./feedback";

export function headers() {
  return { "Cache-Control": "no-store", "X-Accel-Expires": "0" };
}
