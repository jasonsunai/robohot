import { load } from "cheerio";

// JAKA and Boshi expose their news in Nuxt's indexed JSON graph, not in the initial HTML cards.
export function nuxtEntry(html: string, key: string): unknown {
  const raw = load(html)("script#__NUXT_DATA__").text();
  if (!raw) throw new Error("Nuxt news state is missing");
  const values: unknown = JSON.parse(raw);
  if (!Array.isArray(values)) throw new Error("Nuxt state is not an indexed graph");
  const wrappers = new Set(["ShallowReactive", "Reactive", "Ref"]);
  const value = (index: number): unknown => {
    if (!Number.isInteger(index) || index < 0 || index >= values.length) throw new Error("Invalid Nuxt reference");
    return values[index];
  };
  const unwrap = (index: number): Record<string, number> => {
    let row = value(index);
    while (Array.isArray(row) && wrappers.has(row[0])) row = value(row[1]);
    if (!row || typeof row !== "object" || Array.isArray(row)) throw new Error("Expected a Nuxt data object");
    return row as Record<string, number>;
  };
  const data = unwrap(unwrap(0).data!);
  if (!(key in data)) throw new Error(`Nuxt news key ${key} is missing`);
  const decoded = new Map<number, unknown>();
  const read = (index: number): unknown => {
    if (decoded.has(index)) return decoded.get(index);
    const row = value(index);
    if (!row || typeof row !== "object") return row;
    if (Array.isArray(row) && wrappers.has(row[0])) return read(row[1]);
    const result: unknown[] | Record<string, unknown> = Array.isArray(row) ? [] : {};
    decoded.set(index, result);
    for (const [name, reference] of Object.entries(row)) {
      const v = read(reference);
      if (Array.isArray(result)) result.push(v);
      else Object.defineProperty(result, name, { value: v, enumerable: true });
    }
    return result;
  };
  return read(data[key]!);
}
