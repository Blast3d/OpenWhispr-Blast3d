import type { BackendModule, ResourceLanguage } from "i18next";

// Explicit local imports keep the packaged app offline and prevent a language
// preference from choosing an arbitrary module. English ships with the renderer.
const loaders: Record<string, () => Promise<{ default: ResourceLanguage }>> = {
  ar: () => import("./ar/translation.json"),
  de: () => import("./de/translation.json"),
  es: () => import("./es/translation.json"),
  fr: () => import("./fr/translation.json"),
  it: () => import("./it/translation.json"),
  ja: () => import("./ja/translation.json"),
  pt: () => import("./pt/translation.json"),
  ru: () => import("./ru/translation.json"),
  "zh-CN": () => import("./zh-CN/translation.json"),
  "zh-TW": () => import("./zh-TW/translation.json"),
};

export const translationBackend: BackendModule = {
  type: "backend",
  init() {},
  read(language, namespace, callback) {
    if (namespace !== "translation" || !Object.hasOwn(loaders, language)) {
      callback(null, {});
      return;
    }
    loaders[language]().then(
      (bundle) => callback(null, bundle.default),
      (error) => callback(error, false)
    );
  },
};
