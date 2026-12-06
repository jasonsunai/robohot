import { defineWebModule } from "@aihot/web/modules";
import { bootScript } from "./tracker.ts";

export default defineWebModule({ name: "umami", root: { bootScript } });
