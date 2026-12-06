import { Link, useLoaderData, useSearchParams, type LoaderFunctionArgs } from "react-router";
import { SITE } from "@aihot/site";
import { adminGet } from "@aihot/web/lib/admin.server";
import { AdminPage, Button } from "@aihot/web/features/admin/ui";
import type { Workspace } from "../contracts.ts";
import { API } from "./helpers.ts";
import Samples from "./samples.tsx";
import Prompts from "./prompts.tsx";
import RunForm from "./run-form.tsx";
import History from "./history.tsx";
export async function loader({ request }: LoaderFunctionArgs) {
  return adminGet<Workspace>(request, API);
}
export const meta = () => [{ title: `精选与校准 · ${SITE.name} 后台` }];
export default function Page() {
  const ws = useLoaderData<typeof loader>();
  const [sp, setSp] = useSearchParams();
  const tab = sp.get("tab") ?? "samples";
  const change = (tab: string) => setSp({ tab });
  return (
    <AdminPage
      title="精选与校准"
      subtitle="维护人工样本，比较 Prompt 与模型；草稿导出后按现有流程上线。"
      actions={
        <Link className="text-accent text-sm" to="/admin/selectbench">
          SelectBench 历史
        </Link>
      }
    >
      <nav className="mb-5 flex gap-2" aria-label="校准工作区">
        {[
          ["samples", "样本集"],
          ["prompts", "Prompt"],
          ["run", "运行"],
          ["history", "历史结果"],
        ].map(([key, label]) => (
          <Button key={key} tone={tab === key ? "primary" : "secondary"} onClick={() => change(key)}>
            {label}
          </Button>
        ))}
      </nav>
      {tab === "samples" ? (
        <Samples ws={ws} />
      ) : tab === "prompts" ? (
        <Prompts ws={ws} />
      ) : tab === "run" ? (
        <RunForm ws={ws} onSubmitted={(id) => setSp({ tab: "history", run: id })} />
      ) : (
        <History ws={ws} runId={sp.get("run") ?? ""} onSelect={(id) => setSp({ tab: "history", run: id })} />
      )}
    </AdminPage>
  );
}
