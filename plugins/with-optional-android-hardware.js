const { withAndroidManifest } = require("expo/config-plugins");

// Android infers these as required: portrait from the locked orientation, Wi-Fi
// from a library's network permission. The app runs without either, and Google
// Play hides it from every device that lacks one unless they are marked optional.
const OPTIONAL_FEATURES = [
  "android.hardware.screen.portrait",
  "android.hardware.wifi",
];

function markHardwareOptional(manifest) {
  const features = manifest["uses-feature"] ?? [];
  for (const name of OPTIONAL_FEATURES) {
    const existing = features.find(
      (feature) => feature.$?.["android:name"] === name
    );
    if (existing) {
      existing.$["android:required"] = "false";
    } else {
      features.push({ $: { "android:name": name, "android:required": "false" } });
    }
  }
  manifest["uses-feature"] = features;
  return manifest;
}

function withOptionalAndroidHardware(config) {
  return withAndroidManifest(config, (config) => {
    config.modResults.manifest = markHardwareOptional(config.modResults.manifest);
    return config;
  });
}

module.exports = withOptionalAndroidHardware;
module.exports.markHardwareOptional = markHardwareOptional;
