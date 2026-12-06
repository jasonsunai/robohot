import { createI18nextMiddleware } from "remix-i18next";
import { initReactI18next } from "react-i18next";
import { localeFromPath } from "./locale";
import { resources } from "./i18n-resources";

export const [i18nextMiddleware, getLocale, getInstance] = createI18nextMiddleware({
  detection: {
    supportedLanguages: ["zh-CN", "en"],
    fallbackLanguage: "zh-CN",
    order: ["custom"],
    findLocale: async ({ request }) => localeFromPath(new URL(request.url).pathname),
  },
  i18next: { resources, fallbackLng: "zh-CN", supportedLngs: ["zh-CN", "en"] },
  plugins: [initReactI18next],
});
