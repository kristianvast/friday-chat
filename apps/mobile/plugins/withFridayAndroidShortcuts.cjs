"use strict";

const fs = require("node:fs");
const path = require("node:path");
const {
  AndroidConfig,
  withAndroidManifest,
  withDangerousMod,
  withStringsXml,
} = require("expo/config-plugins");

const SHORTCUT_STRINGS = [
  { name: "friday_shortcut_ask_short", value: "Ask Friday" },
  { name: "friday_shortcut_ask_long", value: "Ask Friday a question" },
  { name: "friday_shortcut_voice_short", value: "Talk to Friday" },
  { name: "friday_shortcut_voice_long", value: "Talk to Friday" },
  { name: "friday_shortcut_remember_short", value: "Add to memory" },
  { name: "friday_shortcut_remember_long", value: "Add to Friday\\'s memory" },
];

function buildShortcutsXml(packageName) {
  const targetClass = `${packageName}.MainActivity`;
  return `<?xml version="1.0" encoding="utf-8"?>
<shortcuts xmlns:android="http://schemas.android.com/apk/res/android">
  <shortcut
    android:shortcutId="ask_friday"
    android:enabled="true"
    android:icon="@mipmap/ic_launcher"
    android:shortcutShortLabel="@string/friday_shortcut_ask_short"
    android:shortcutLongLabel="@string/friday_shortcut_ask_long">
    <intent
      android:action="android.intent.action.VIEW"
      android:targetPackage="${packageName}"
      android:targetClass="${targetClass}"
      android:data="friday://ask">
      <extra android:name="friday_intent_type" android:value="ask" />
    </intent>
  </shortcut>
  <shortcut
    android:shortcutId="talk_to_friday"
    android:enabled="true"
    android:icon="@mipmap/ic_launcher"
    android:shortcutShortLabel="@string/friday_shortcut_voice_short"
    android:shortcutLongLabel="@string/friday_shortcut_voice_long">
    <intent
      android:action="android.intent.action.VIEW"
      android:targetPackage="${packageName}"
      android:targetClass="${targetClass}"
      android:data="friday://voice">
      <extra android:name="friday_intent_type" android:value="voice" />
    </intent>
  </shortcut>
  <shortcut
    android:shortcutId="remember_friday"
    android:enabled="true"
    android:icon="@mipmap/ic_launcher"
    android:shortcutShortLabel="@string/friday_shortcut_remember_short"
    android:shortcutLongLabel="@string/friday_shortcut_remember_long">
    <intent
      android:action="android.intent.action.VIEW"
      android:targetPackage="${packageName}"
      android:targetClass="${targetClass}"
      android:data="friday://remember">
      <extra android:name="friday_intent_type" android:value="remember" />
    </intent>
  </shortcut>
</shortcuts>
`;
}

function withShortcutStrings(config) {
  return withStringsXml(config, (nextConfig) => {
    const items = SHORTCUT_STRINGS.map(({ name, value }) => ({
      $: { name, translatable: "false" },
      _: value,
    }));
    nextConfig.modResults = AndroidConfig.Strings.setStringItem(items, nextConfig.modResults);
    return nextConfig;
  });
}

function withShortcutXmlResource(config) {
  return withDangerousMod(config, [
    "android",
    async (nextConfig) => {
      const packageName = nextConfig.android?.package || "com.kristianvastveit.friday";
      const xmlDir = path.join(
        nextConfig.modRequest.platformProjectRoot,
        "app",
        "src",
        "main",
        "res",
        "xml",
      );
      fs.mkdirSync(xmlDir, { recursive: true });
      fs.writeFileSync(path.join(xmlDir, "shortcuts.xml"), buildShortcutsXml(packageName), "utf8");
      return nextConfig;
    },
  ]);
}

function withShortcutsManifest(config) {
  return withAndroidManifest(config, (nextConfig) => {
    const application = nextConfig.modResults.manifest.application?.[0];
    const activities = application?.activity ?? [];
    const mainActivity =
      activities.find((activity) => activity.$?.["android:name"] === ".MainActivity") ??
      activities.find((activity) =>
        (activity["intent-filter"] ?? []).some((filter) =>
          (filter.action ?? []).some(
            (action) => action.$?.["android:name"] === "android.intent.action.MAIN",
          ),
        ),
      );

    if (!mainActivity) {
      throw new Error("AndroidManifest.xml is missing the main launcher activity for shortcuts.");
    }

    mainActivity["meta-data"] = (mainActivity["meta-data"] ?? []).filter(
      (entry) => entry.$?.["android:name"] !== "android.app.shortcuts",
    );
    mainActivity["meta-data"].push({
      $: {
        "android:name": "android.app.shortcuts",
        "android:resource": "@xml/shortcuts",
      },
    });

    return nextConfig;
  });
}

module.exports = function withFridayAndroidShortcuts(config) {
  return withShortcutsManifest(withShortcutXmlResource(withShortcutStrings(config)));
};
