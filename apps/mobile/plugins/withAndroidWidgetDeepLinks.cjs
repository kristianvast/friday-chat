"use strict";

// Precede expo-widgets in app.config.ts so its reverse-ordered dangerous mod generates
// the *Provider.kt receivers before this plugin switches their base class.

const fs = require("node:fs");
const path = require("node:path");
const { AndroidConfig, withDangerousMod } = require("expo/config-plugins");

const SOURCE_IMPORT = "import expo.modules.widgets.ExpoWidgetsAppWidgetProvider";
const TARGET_IMPORT = "import expo.modules.t3widgetexpiry.DeepLinkWidgetProvider";
const SOURCE_BASE = ": ExpoWidgetsAppWidgetProvider(";
const TARGET_BASE = ": DeepLinkWidgetProvider(";

function rewriteProviderSource(contents) {
  if (contents.includes(TARGET_IMPORT) && contents.includes(TARGET_BASE)) {
    return contents;
  }
  if (!contents.includes(SOURCE_IMPORT) || !contents.includes(SOURCE_BASE)) {
    return contents;
  }
  return contents.replace(SOURCE_IMPORT, TARGET_IMPORT).replace(SOURCE_BASE, TARGET_BASE);
}

function rewriteAndroidWidgetProviders(packageDirectory) {
  if (!fs.existsSync(packageDirectory)) {
    return 0;
  }
  let rewritten = 0;
  for (const entry of fs.readdirSync(packageDirectory)) {
    if (!entry.endsWith("Provider.kt")) continue;
    const filePath = path.join(packageDirectory, entry);
    const original = fs.readFileSync(filePath, "utf8");
    const updated = rewriteProviderSource(original);
    if (updated !== original) {
      fs.writeFileSync(filePath, updated);
      rewritten += 1;
    } else if (original.includes(TARGET_BASE)) {
      rewritten += 1;
    }
  }
  return rewritten;
}

function withAndroidWidgetDeepLinks(config) {
  return withDangerousMod(config, [
    "android",
    async (cfg) => {
      const androidPackage = AndroidConfig.Package.getPackage(cfg);
      if (typeof androidPackage !== "string" || androidPackage.length === 0) {
        return cfg;
      }
      const packageDirectory = path.join(
        cfg.modRequest.platformProjectRoot,
        "app",
        "src",
        "main",
        "java",
        ...androidPackage.split("."),
      );
      const widgetsXml = path.join(
        cfg.modRequest.platformProjectRoot,
        "app",
        "src",
        "main",
        "res",
        "values",
        "expo_widgets.xml",
      );
      const count = rewriteAndroidWidgetProviders(packageDirectory);
      if (fs.existsSync(widgetsXml) && count === 0) {
        throw new Error(
          "withAndroidWidgetDeepLinks: found expo_widgets.xml but no generated *Provider.kt — check plugin ordering in app.config.ts.",
        );
      }
      return cfg;
    },
  ]);
}

module.exports = withAndroidWidgetDeepLinks;
module.exports.rewriteProviderSource = rewriteProviderSource;
module.exports.rewriteAndroidWidgetProviders = rewriteAndroidWidgetProviders;
