import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";

const require = NodeModule.createRequire(import.meta.url);
const {
  rewriteAndroidWidgetProviders,
  rewriteProviderSource,
} = require("./withAndroidWidgetDeepLinks.cjs");

const tempDirs = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) NodeFS.rmSync(dir, { recursive: true, force: true });
});

describe("withAndroidWidgetDeepLinks", () => {
  it("switches generated expo-widgets providers to DeepLinkWidgetProvider idempotently", () => {
    const generated = `package com.kristianvastveit.friday.preview

import expo.modules.widgets.ExpoWidgetsAppWidgetProvider

class AgentActivityProvider : ExpoWidgetsAppWidgetProvider("AgentActivity")
`;
    const rewritten = rewriteProviderSource(generated);
    expect(rewritten).toBe(`package com.kristianvastveit.friday.preview

import expo.modules.t3widgetexpiry.DeepLinkWidgetProvider

class AgentActivityProvider : DeepLinkWidgetProvider("AgentActivity")
`);
    expect(rewriteProviderSource(rewritten)).toBe(rewritten);
  });

  it("rewrites all three widget providers and leaves unrelated Kotlin files untouched", () => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "widget-deeplinks-plugin-"));
    tempDirs.push(dir);
    for (const name of ["SubscriptionUsage", "AgentActivity", "TodayWidget"]) {
      NodeFS.writeFileSync(
        NodePath.join(dir, `${name}Provider.kt`),
        `package com.kristianvastveit.friday\n\nimport expo.modules.widgets.ExpoWidgetsAppWidgetProvider\n\nclass ${name}Provider : ExpoWidgetsAppWidgetProvider("${name}")\n`,
      );
    }
    const mainActivity = "package com.kristianvastveit.friday\n\nclass MainActivity\n";
    NodeFS.writeFileSync(NodePath.join(dir, "MainActivity.kt"), mainActivity);

    expect(rewriteAndroidWidgetProviders(dir)).toBe(3);
    for (const name of ["SubscriptionUsage", "AgentActivity", "TodayWidget"]) {
      const content = NodeFS.readFileSync(NodePath.join(dir, `${name}Provider.kt`), "utf8");
      expect(content).toContain("import expo.modules.t3widgetexpiry.DeepLinkWidgetProvider");
      expect(content).toContain(`class ${name}Provider : DeepLinkWidgetProvider("${name}")`);
    }
    expect(NodeFS.readFileSync(NodePath.join(dir, "MainActivity.kt"), "utf8")).toBe(mainActivity);
  });
});
