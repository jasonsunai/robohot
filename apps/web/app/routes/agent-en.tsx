import { Link } from "react-router";
import { PUBLIC_INTERFACE_VERSION } from "@aihot/contracts/http-policy";
import { pageMeta } from "../lib/seo";
import { PhoneBar } from "../components/shell/PhoneBar";
import type { Screen } from "../components/shell/screens";

export const handle: Screen = { tab: "me", name: "Agent access" };
export const headers = () => ({ "Cache-Control": "no-store", "X-Accel-Expires": "0" });

import { uncachedPage } from "../lib/api.server";
import { loader as loadAgent } from "./agent";
export async function loader(args: Parameters<typeof loadAgent>[0]) {
  const result = await loadAgent(args);
  return uncachedPage(result.data);
}

export function meta() {
  return pageMeta({
    title: "Agent access",
    description: "Use RoboHot's English RSS, Agent Markdown, REST API, and MCP tools to read current robotics coverage.",
    path: "/en/agent",
    locale: "en",
  });
}

export { default } from "./agent";
