import { defineModule } from "@aihot/contracts/modules";
export default defineModule({
  name: "selection-calibration",
  adminPages: [{ path: "admin/calibration", file: "web/page.tsx" }],
  apiPaths: [/^\/api\/admin\/calibration(?:\/|$)/],
});
