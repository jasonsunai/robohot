import { POLICY, SITE } from "@aihot/site";
import copy from "@aihot/site/pages/privacy.md?raw";
import englishCopy from "@aihot/site/pages/privacy.en.md?raw";
import { useLocation } from "react-router";
import { edgeTtl } from "../lib/api.server";
import { pageMeta } from "../lib/seo";
import { prepareCopy } from "../lib/site-copy";
import { CopyPage, LegalFooterLinks } from "../features/copy/CopyPage";
import type { Screen } from "../components/shell/screens";
import { localeFromPath } from "../lib/locale";
import type { Route } from "./+types/privacy";

export const handle: Screen = { tab: "me" };

const PRIVACY = prepareCopy(copy);
const ENGLISH_PRIVACY = prepareCopy(englishCopy);

export function headers() {
  return edgeTtl(300);
}

export function meta({ location }: Route.MetaArgs) {
  const english = localeFromPath(location.pathname) === "en";
  return pageMeta(english
    ? { title: "Privacy Notice", description: "How RoboHot handles browser data, feedback, and access logs.", path: "/en/privacy", locale: "en", noindex: true }
    : { title: "隐私说明", description: POLICY.privacy.description, path: "/privacy", image: "/og/pages/privacy.png" });
}

export default function PrivacyPage() {
  const english = localeFromPath(useLocation().pathname) === "en";
  const page = english ? ENGLISH_PRIVACY : PRIVACY;
  return (
    <CopyPage
      doc={page.doc}
      rendered={page.rendered}
      eyebrow={SITE.name}
      footer={<LegalFooterLinks
        links={english ? [{ to: "/en/terms", label: "Terms of Use" }] : [{ to: "/terms", label: POLICY.terms.name }, { to: "/feedback", label: "反馈页" }]}
        note={`${english ? "Privacy Notice" : "隐私说明"} ${page.doc.meta[english ? "Version" : "版本"] ?? ""} · ${page.doc.meta[english ? "Effective date" : "生效日期"] ?? ""}`}
      />}
    />
  );
}
