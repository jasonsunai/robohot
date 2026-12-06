import { pageMeta } from "../lib/seo";
import type { Screen } from "../components/shell/screens";

export { default } from "./starred";
export const handle: Screen = { tab: "me", name: "Bookmarks" };
export const headers = () => ({ "Cache-Control": "no-store", "X-Accel-Expires": "0" });
export const meta = () => pageMeta({ title: "Bookmarks", description: "Bookmarks saved in this browser.",
  path: "/en/starred", locale: "en", noindex: true });
