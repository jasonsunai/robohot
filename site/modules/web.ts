import growth from "../../modules/growth/web";
import calibration from "@aihot/selection-calibration/web";
import umami from "@aihot/umami/web";
// What the site's modules add to the web pages (site/modules/index.ts).
import type { WebModule } from "@aihot/web/modules";

export const WEB_MODULES: readonly WebModule[] = [growth, calibration, umami];
