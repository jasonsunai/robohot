import { titled } from "../lib/seo";

export { default, handle, headers } from "./search-busy";

export function meta() {
  return [{ title: titled("Search is busy") }, { name: "robots", content: "noindex, follow" }];
}
