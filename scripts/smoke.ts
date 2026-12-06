// Opens the site's main pages and machine exits and checks each answers: the whole-site check after a
// deploy, and CI's check of the built site on an empty database.
//   node scripts/smoke.ts [--base http://localhost:3000] [--english open|closed]
import { SITE } from "@aihot/site";

const at = process.argv.indexOf("--base");
const base = (at > 0 ? process.argv[at + 1] : process.env.SITE_URL) ?? "http://localhost:3000";
const englishAt = process.argv.indexOf("--english");
const english = englishAt > 0 ? process.argv[englishAt + 1] : process.env.ENGLISH_PUBLIC_ENABLED === "true" ? "open" : "closed";
if (english !== "open" && english !== "closed") throw new Error("--english must be open or closed");

const PAGES = ["/", "/all", "/hot", "/daily", "/daily/archive", "/topics", "/starred", "/agent", "/about", "/changelog", "/feedback", "/terms", "/privacy", "/more", "/admin/login"];
const MACHINE: Array<[path: string, type: RegExp]> = [
  ["/api/health", /json/],
  ["/api/v1/items", /json/],
  ["/api/v1/hot-topics", /json/],
  ["/api/v1/selected/snapshot", /json/],
  ["/feed.xml", /xml/],
  ["/feed/all.xml", /xml/],
  ["/llms.txt", /text\/plain/],
  ["/robots.txt", /text\/plain/],
  ["/sitemap.xml", /xml/],
  ["/manifest.webmanifest", /manifest/],
  ["/openapi-v1.json", /json/],
  ["/og/site.png", /image\/png/],
  ["/icon.png", /image\/png/],
  ["/favicon.ico", /icon/],
];

let failed = 0;
async function check(path: string, expect: (res: Response, body: string) => string | null) {
  try {
    const res = await fetch(base + path, { redirect: "manual", signal: AbortSignal.timeout(30_000) });
    const body = res.headers.get("content-type")?.startsWith("image/") ? "" : await res.text();
    const problem = res.status !== 200 ? `HTTP ${res.status}` : expect(res, body);
    console.log(`${problem ? "✗" : "✓"} ${path}${problem ? `  ${problem}` : ""}`);
    if (problem) failed += 1;
  } catch (error) {
    console.log(`✗ ${path}  ${String(error)}`);
    failed += 1;
  }
}

// Pages write the name as HTML text: a name such as "MyF&B" appears as "MyF&amp;B".
const htmlName = SITE.name.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;");
for (const path of PAGES) await check(path, (_res, body) => (body.includes(SITE.name) || body.includes(htmlName) ? null : `the page does not name ${SITE.name}`));
for (const [path, type] of MACHINE) await check(path, (res) => (type.test(res.headers.get("content-type") ?? "") ? null : `content-type ${res.headers.get("content-type")}`));
const ENGLISH_PAGES = ["/en", "/en/all", "/en/hot", "/en/daily", "/en/daily/archive", "/en/weekly", "/en/monthly", "/en/topics", "/en/starred", "/en/agent", "/en/about", "/en/changelog", "/en/feedback", "/en/terms", "/en/privacy", "/en/more"];
const ENGLISH_MACHINE: Array<[path: string, type: RegExp]> = [
  ["/api/v1/selected/snapshot?lang=en", /json/],
  ["/en/feed.xml", /xml/],
  ["/en/feed/all.xml", /xml/],
  ["/en/feed/full.xml", /xml/],
  ["/en/feed/category/robo-models.xml", /xml/],
  ["/en/feed/full/category/robo-models.xml", /xml/],
  ["/en/feed/daily.xml", /xml/],
  ["/en/feed/weekly.xml", /xml/],
  ["/en/feed/monthly.xml", /xml/],
  ["/en/llms.txt", /text\/plain/],
  ["/api/v1/agent?lang=en", /markdown/],
  ["/api/v1/agent/latest?lang=en", /markdown/],
  ["/sitemap-en-1.xml", /xml/],
  ["/og/en/site.png", /image\/png/],
  ["/og/en/topics/figure-ai.png", /image\/png/],
];
async function checkStatus(path: string, status: number) {
  try {
    const res = await fetch(base + path, { redirect: "manual", signal: AbortSignal.timeout(30_000) });
    const problem = res.status === status ? null : `HTTP ${res.status}, expected ${status}`;
    await res.body?.cancel();
    console.log(`${problem ? "✗" : "✓"} ${path}${problem ? `  ${problem}` : ""}`);
    if (problem) failed += 1;
  } catch (error) {
    console.log(`✗ ${path}  ${String(error)}`);
    failed += 1;
  }
}
if (english === "open") {
  for (const path of ENGLISH_PAGES) await check(path, (_res, body) => (body.includes(SITE.name) || body.includes(htmlName) ? null : `the page does not name ${SITE.name}`));
  for (const [path, type] of ENGLISH_MACHINE) await check(path, (res) => (type.test(res.headers.get("content-type") ?? "") ? null : `content-type ${res.headers.get("content-type")}`));
} else {
  const closed = [
    ...ENGLISH_PAGES,
    ...ENGLISH_MACHINE.map(([path]) => path),
    "/en/items/not-ready", "/en/items/not-ready/markdown",
  ];
  for (const path of new Set(closed)) await checkStatus(path, 404);
}
for (const path of ["/en/admin", "/en/admin/login"]) await checkStatus(path, 404);
// MCP: the handshake answers with the site's server name.
const mcp = await fetch(`${base}/api/mcp`, {
  method: "POST",
  headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "smoke", version: "1" } } }),
}).then((r) => r.text()).catch((e) => String(e));
const mcpOk = mcp.includes(`"name":"${SITE.mcpPrefix}"`);
console.log(`${mcpOk ? "✓" : "✗"} /api/mcp initialize${mcpOk ? "" : `  ${mcp.slice(0, 200)}`}`);
if (!mcpOk) failed += 1;

console.log(failed ? `\n${failed} check(s) failed` : "\nall checks passed");
process.exit(failed ? 1 : 0);
