import { defineModule } from "../../packages/contracts/src/modules.ts";

export default defineModule({ name: "growth", apiPaths: [/^\/api\/growth\/events$/], pages: [
  { path: "events", file: "web/archive.tsx", id: "growth-events" },
  { path: "events/page/:page", file: "web/archive.tsx", id: "growth-events-page" },
  { path: "en/events", file: "web/archive.tsx", id: "en-growth-events" },
  { path: "en/events/page/:page", file: "web/archive.tsx", id: "en-growth-events-page" },
] });
