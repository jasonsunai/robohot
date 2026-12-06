import { Link } from "react-router";
import type { SiteContact, SiteStats } from "@aihot/contracts/site";
import { ABOUT, ABOUT_EN, SITE } from "@aihot/site";
import type { Route } from "./+types/about-en";
import { apiGet } from "../lib/api.server";
import { pageMeta } from "../lib/seo";
import { buttonClass } from "../components/ui/Controls";
import { Kicker } from "../components/ui/Kicker";
import { PhoneBar } from "../components/shell/PhoneBar";
import type { Screen } from "../components/shell/screens";
import { IconArrowRight } from "../components/icons";

export const handle: Screen = { tab: "me", name: "About" };
export const headers = () => ({ "Cache-Control": "no-store", "X-Accel-Expires": "0" });

export async function loader({ request }: Route.LoaderArgs) {
  const [contact, stats] = await Promise.all([
    apiGet<SiteContact>("/api/site/contact", { signal: request.signal }).catch(() => null),
    apiGet<SiteStats>("/api/site/stats?lang=en", { signal: request.signal }).catch(() => null),
  ]);
  return { contact, stats };
}

export function meta() {
  return pageMeta({ title: ABOUT_EN.kicker, description: ABOUT_EN.description, path: "/en/about", locale: "en",
    alternates: { zh: "/about", en: "/en/about" } });
}

export { default } from "./about";
