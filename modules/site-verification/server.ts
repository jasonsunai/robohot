import path from "node:path";
import { REPO_ROOT } from "@aihot/backend/config";
import { defineServerModule } from "@aihot/backend/modules";
import { sendFile } from "../../apps/api/src/routes/static.ts";

export default defineServerModule({
  name: "site-verification",
  http(app) {
    app.get("/baidu_verify_codeva-BU8umMhHNo.html", (req, reply) =>
      sendFile(req, reply, path.join(REPO_ROOT, "site/public/baidu_verify_codeva-BU8umMhHNo.html"), {
        type: "text/html; charset=utf-8",
        cacheControl: "public, max-age=300, must-revalidate",
      }),
    );
  },
});
