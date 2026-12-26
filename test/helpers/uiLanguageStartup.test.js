const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Module = require("node:module");

const { createRendererServer, installBrowserGlobals } = require("../lib/rendererTestHarness");

function installNavigatorLanguage(t, language) {
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { language, languages: [language] },
  });
  t.after(() => {
    if (originalNavigator) {
      Object.defineProperty(globalThis, "navigator", originalNavigator);
    } else {
      delete globalThis.navigator;
    }
  });
}

function loadEnvironmentManager(t, userDataDirectory) {
  const originalLoad = Module._load;
  const environmentPath = require.resolve("../../src/helpers/environment");
  delete require.cache[environmentPath];

  Module._load = function loadWithElectronStub(request, parent, isMain) {
    if (request === "fs" && parent?.filename === environmentPath) {
      // The development fallback is relative to environment.js, not the mocked
      // Electron app path. A locale fixture must never discover the real .env.
      return {
        ...fs,
        existsSync: (file) =>
          path.resolve(file).startsWith(path.resolve(userDataDirectory) + path.sep) &&
          fs.existsSync(file),
      };
    }
    if (request === "electron") {
      return {
        app: {
          getPath: () => userDataDirectory,
          getAppPath: () => userDataDirectory,
          isReady: () => false,
        },
        safeStorage: {
          isEncryptionAvailable: () => false,
        },
      };
    }
    return originalLoad.call(this, request, parent, isMain);
  };

  try {
    return require("../../src/helpers/environment");
  } finally {
    Module._load = originalLoad;
    t.after(() => delete require.cache[environmentPath]);
  }
}

test("fresh Chinese browser locale survives settings hydration", async (t) => {
  installNavigatorLanguage(t, "zh-Hans-CN");
  installBrowserGlobals(t, {
    initialStorage: {
      customDictionary: JSON.stringify(["OpenWhispr"]),
    },
    window: {
      electronAPI: {
        getDictionary: async () => ["OpenWhispr"],
        getUiLanguage: async () => "",
        setDictionary: async () => ({ success: true }),
      },
    },
  });
  const vite = await createRendererServer(t, {
    cachePrefix: "openwhispr-ui-language-startup-test-",
  });

  const { default: i18n } = await vite.ssrLoadModule("/i18n.ts");
  const { initializeSettings, useSettingsStore } = await vite.ssrLoadModule(
    "/stores/settingsStore.ts"
  );
  const initialLanguage = i18n.language;
  const initialStoreLanguage = useSettingsStore.getState().uiLanguage;

  await initializeSettings();

  assert.deepEqual(
    {
      initialLanguage,
      initialStoreLanguage,
      hydratedLanguage: i18n.language,
      hydratedStoreLanguage: useSettingsStore.getState().uiLanguage,
      persistedLanguage: localStorage.getItem("uiLanguage"),
    },
    {
      initialLanguage: "zh-CN",
      initialStoreLanguage: "zh-CN",
      hydratedLanguage: "zh-CN",
      hydratedStoreLanguage: "zh-CN",
      persistedLanguage: null,
    }
  );
});

test("renderer loads the selected local translation, keeps the fallback, and follows the last switch", async (t) => {
  installNavigatorLanguage(t, "en-US");
  installBrowserGlobals(t, { initialStorage: { uiLanguage: "fr" } });
  const vite = await createRendererServer(t, {
    cachePrefix: "openwhispr-locale-load-",
  });
  const { default: i18n, i18nReady, SUPPORTED_UI_LANGUAGES } = await vite.ssrLoadModule("/i18n.ts");
  await i18nReady;
  assert.equal(i18n.language, "fr");
  assert.ok(i18n.hasResourceBundle("fr", "translation"));
  assert.ok(i18n.hasResourceBundle("en", "translation"));
  assert.equal(i18n.hasResourceBundle("ru", "translation"), false);
  await Promise.all([i18n.changeLanguage("ru"), i18n.changeLanguage("en")]);
  assert.equal(i18n.language, "en", "a delayed language load must not override the last choice");

  for (const language of SUPPORTED_UI_LANGUAGES) {
    await i18n.changeLanguage(language);
    const translation = require("../../src/locales/" + language + "/translation.json");
    const prompts = require("../../src/locales/" + language + "/prompts.json");
    assert.equal(i18n.language, language);
    assert.equal(i18n.t("settings.language.uiLabel"), translation.settings.language.uiLabel);
    assert.equal(i18n.getResource(language, "prompts", "fullPrompt"), prompts.fullPrompt);
  }
  await i18n.changeLanguage("en");
});

test("main locale fallback remains implicit and yields to an explicit preference", (t) => {
  const userDataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "openwhispr-ui-language-"));
  const originalEnvironment = { ...process.env };
  const originalResourcesPath = process.resourcesPath;
  process.resourcesPath = userDataDirectory;
  delete process.env.UI_LANGUAGE;
  t.after(() => {
    process.env = originalEnvironment;
    process.resourcesPath = originalResourcesPath;
    fs.rmSync(userDataDirectory, { recursive: true, force: true });
  });

  const EnvironmentManager = loadEnvironmentManager(t, userDataDirectory);
  const environmentManager = new EnvironmentManager();
  const unsetLanguage = environmentManager.getUiLanguage();
  const detectedLanguage = environmentManager.getUiLanguage("zh-Hant-TW");
  const environmentAfterDetection = process.env.UI_LANGUAGE;

  process.env.UI_LANGUAGE = "de-DE";
  const explicitLanguage = environmentManager.getUiLanguage("zh-Hant-TW");

  assert.deepEqual(
    { unsetLanguage, detectedLanguage, environmentAfterDetection, explicitLanguage },
    {
      unsetLanguage: "",
      detectedLanguage: "zh-TW",
      environmentAfterDetection: undefined,
      explicitLanguage: "de",
    }
  );
});
