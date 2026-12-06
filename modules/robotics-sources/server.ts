import { defineServerModule } from "@aihot/backend/modules";
import { collectConnector, collectDueConnectors } from "./backend/collect.ts";

export default defineServerModule({
  name: "robotics-sources",
  schedules: [{ name: "robotics-sources.collect", cron: "*/10 * * * *", missed: "skip",
    when: () => process.env.COLLECT_ENABLED === "true", run: collectDueConnectors }],
  sourceKinds: { external: { fetchNow: (source) => collectConnector(source.id) } },
});
