import { URL } from "node:url";
import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";

const require = createRequire(import.meta.url);
const {
  addMinimumPodDeploymentTarget,
} = require("../plugins/with-minimum-pod-deployment-target.js");

const podfile = `target 'SofiBabyTracker' do
  post_install do |installer|
    react_native_post_install(
      installer,
      config[:reactNativePath],
      :mac_catalyst_enabled => false,
    )
  end
end
`;

test("pods below the app's minimum iOS version are raised after the React Native hook", () => {
  const updated = addMinimumPodDeploymentTarget(podfile);
  const hookEnd = updated.indexOf("    )\n");
  const raise = updated.indexOf("IPHONEOS_DEPLOYMENT_TARGET'] = minimum_ios_version.to_s");
  const postInstallEnd = updated.indexOf("\n  end\nend");

  assert.ok(hookEnd > 0 && raise > hookEnd && raise < postInstallEnd);
  assert.match(updated, /podfile_properties\['ios\.deploymentTarget'\] \|\| '15\.1'/);
});

test("running prebuild twice does not add the hook twice", () => {
  const once = addMinimumPodDeploymentTarget(podfile);
  assert.equal(addMinimumPodDeploymentTarget(once), once);
});

test("a Podfile without the React Native hook fails loudly", () => {
  assert.throws(
    () => addMinimumPodDeploymentTarget("target 'App' do\nend\n"),
    /react_native_post_install call not found/
  );
});

test("the application registers the deployment-target plugin", () => {
  const appJson = JSON.parse(
    readFileSync(new URL("../app.json", import.meta.url), "utf8")
  );
  assert.ok(
    appJson.expo.plugins.includes("./plugins/with-minimum-pod-deployment-target")
  );
});
