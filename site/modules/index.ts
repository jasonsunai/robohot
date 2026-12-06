import calibration from "@aihot/selection-calibration/module";
// The modules this site runs (modules/<name>/, see docs/architecture.md). A module has a line in each list
// it has an entry for: here for its addresses (module.ts), in server.ts for its backend, in web.ts for its
// pages' parts. Each list keeps the order its entries appear in on the site.
import type { ModuleDeclaration } from "@aihot/contracts/modules";
import roboticsSources from "@aihot/robotics-sources/module";
import siteVerification from "../../modules/site-verification/module.ts";
import growth from "../../modules/growth/module.ts";

export const MODULES: readonly ModuleDeclaration[] = [roboticsSources, calibration, siteVerification, growth];
