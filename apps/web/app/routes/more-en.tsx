import { Link } from "react-router";
import { SITE } from "@aihot/site";
import { LanguageSwitch } from "../components/shell/LanguageSwitch";
import { ThemeSwitch } from "../components/shell/ThemeSwitch";
import { PhoneBar } from "../components/shell/PhoneBar";
import type { Screen } from "../components/shell/screens";
import { IconBookmark, IconChevronRight, IconDoc, IconGrid, IconHeart, IconHistory, IconList, IconMessage, IconMoon, IconPlug } from "../components/icons";
import { pageMeta } from "../lib/seo";

export const handle: Screen = { tab: "me", name: "My" };
export const headers = () => ({ "Cache-Control": "no-store", "X-Accel-Expires": "0" });
export const meta = () => pageMeta({ title: "My", path: "/en/more", locale: "en", noindex: true });

export { default } from "./more";
