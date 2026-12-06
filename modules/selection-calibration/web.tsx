import { defineWebModule } from "@aihot/web/modules";
export default defineWebModule({
  name: "selection-calibration",
  admin: {
    system: [{ to: "/admin/calibration", label: "精选与校准" }],
    contentActions: () => import("./web/add-action.tsx"),
  },
});
