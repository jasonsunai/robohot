import { POLICY, SITE } from "@aihot/site";
import copy from "@aihot/site/pages/terms.md?raw";
import englishCopy from "@aihot/site/pages/terms.en.md?raw";
import { useLocation } from "react-router";
import { edgeTtl } from "../lib/api.server";
import { pageMeta } from "../lib/seo";
import { prepareCopy } from "../lib/site-copy";
import { CopyPage, LegalFooterLinks } from "../features/copy/CopyPage";
import type { Screen } from "../components/shell/screens";
import { webModules } from "../site-modules";
import { localeFromPath } from "../lib/locale";
import type { Route } from "./+types/terms";

export const handle: Screen = { tab: "me" };

const TERMS = prepareCopy(copy);
const ENGLISH_TERMS = prepareCopy(englishCopy);

export function headers() {
  return edgeTtl(300);
}

export function meta({ location }: Route.MetaArgs) {
  const english = localeFromPath(location.pathname) === "en";
  return pageMeta(english
    ? { title: "Terms of Use", description: "Rules for using the RoboHot website, feeds, public API, and MCP service.", path: "/en/terms", locale: "en", noindex: true }
    : { title: POLICY.terms.name, description: POLICY.terms.description, path: "/terms", image: "/og/pages/terms.png" });
}

export default function TermsPage() {
  const english = localeFromPath(useLocation().pathname) === "en";
  const page = english ? ENGLISH_TERMS : TERMS;
  return (
    <CopyPage
      doc={page.doc}
      rendered={page.rendered}
      eyebrow={SITE.name}
      footer={
        <LegalFooterLinks
          links={[
            { to: english ? "/en/privacy" : "/privacy", label: english ? "Privacy Notice" : "隐私说明" },
            ...(!english ? [{ to: "/agent", label: "Agent 接入页" }] : []),
            ...(!english ? webModules().flatMap((m) => m.termsLinks ?? []) : []),
          ]}
          note={`${english ? "Terms of Use" : POLICY.terms.name} ${page.doc.meta[english ? "Version" : "版本"] ?? ""} · ${page.doc.meta[english ? "Effective date" : "生效日期"] ?? ""}`}
        />
      }
    />
  );
}
