import growth from "../../modules/growth/server.ts";
import calibration from "@aihot/selection-calibration/server";
// The backend of the site's modules, installed by the api and the worker when they start (site/modules/index.ts).
import type { ServerModule } from "@aihot/backend/modules";
import roboticsSources from "@aihot/robotics-sources/server";
import siteVerification from "../../modules/site-verification/server.ts";

export const SERVER_MODULES: readonly ServerModule[] = [growth, roboticsSources, calibration, siteVerification];
