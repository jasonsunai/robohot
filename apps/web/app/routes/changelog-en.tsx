import { useEffect } from "react";
import { Link, useLoaderData } from "react-router";
import type { ChangelogResponse } from "@aihot/contracts/site";
import { loadOr404 } from "../lib/api.server";
import { pageMeta } from "../lib/seo";
import { setChangelogSeen } from "../lib/local-state";
import { PhoneBar } from "../components/shell/PhoneBar";
import type { Screen } from "../components/shell/screens";

export const handle: Screen = { tab: "me", name: "Changelog" };
export const headers = () => ({ "Cache-Control": "no-store", "X-Accel-Expires": "0" });

export async function loader({ request }: { request: Request }) {
  return loadOr404<ChangelogResponse>("/api/site/changelog?lang=en", { signal: request.signal });
}

export function meta() {
  return pageMeta({ title: "Changelog", description: "Product updates, improvements, announcements, and removals from RoboHot.",
    path: "/en/changelog", locale: "en", alternates: { zh: "/changelog", en: "/en/changelog" } });
}

export { default } from "./changelog";
