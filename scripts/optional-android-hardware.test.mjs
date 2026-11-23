import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";

const require = createRequire(import.meta.url);
const {
  markHardwareOptional,
} = require("../plugins/with-optional-android-hardware.js");

const required = (manifest) =>
  Object.fromEntries(
    manifest["uses-feature"].map((feature) => [
      feature.$["android:name"],
      feature.$["android:required"],
    ])
  );

test("portrait and Wi-Fi are declared optional when the manifest names no features", () => {
  assert.deepEqual(required(markHardwareOptional({})), {
    "android.hardware.screen.portrait": "false",
    "android.hardware.wifi": "false",
  });
});

test("a feature already declared as required becomes optional, once, and others are kept", () => {
  const manifest = markHardwareOptional({
    "uses-feature": [
      { $: { "android:name": "android.hardware.wifi", "android:required": "true" } },
      { $: { "android:name": "android.hardware.camera", "android:required": "true" } },
    ],
  });

  assert.equal(manifest["uses-feature"].length, 3);
  assert.deepEqual(required(manifest), {
    "android.hardware.wifi": "false",
    "android.hardware.camera": "true",
    "android.hardware.screen.portrait": "false",
  });
});

test("the app config applies the plugin", () => {
  const { expo } = JSON.parse(readFileSync("app.json", "utf8"));
  assert.ok(expo.plugins.includes("./plugins/with-optional-android-hardware"));
});
