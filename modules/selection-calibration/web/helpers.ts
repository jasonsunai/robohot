import { toast } from "@aihot/web/features/admin/toast";
export const API = "/api/admin/calibration";
export async function read<T>(path: string): Promise<T> {
  const res = await fetch(path, { credentials: "same-origin" });
  const data = await res.json();
  if (!res.ok) throw new Error(data.detail ?? "读取失败");
  return data;
}
export function showError(error: unknown) {
  toast((error as Error).message, "error");
}
export function download(name: string, data: unknown) {
  const blob = new Blob([typeof data === "string" ? data : JSON.stringify(data, null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}
export function pct(value: unknown, denominator: number) {
  return !denominator || value === null || value === undefined ? "—" : `${(Number(value) * 100).toFixed(1)}%`;
}
