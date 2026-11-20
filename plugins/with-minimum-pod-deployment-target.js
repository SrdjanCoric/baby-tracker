const { withDangerousMod } = require("@expo/config-plugins");
const fs = require("fs");
const path = require("path");

const MARKER = "# minimum-pod-deployment-target";

// Some pods still declare an iOS deployment target that current Xcode
// releases refuse to build. Raise those to the app's own minimum.
const SNIPPET = `
    ${MARKER}
    minimum_ios_version = Gem::Version.new(podfile_properties['ios.deploymentTarget'] || '15.1')
    installer.pods_project.targets.each do |pod_target|
      pod_target.build_configurations.each do |build_configuration|
        declared = build_configuration.build_settings['IPHONEOS_DEPLOYMENT_TARGET']
        next unless declared && Gem::Version.new(declared) < minimum_ios_version
        build_configuration.build_settings['IPHONEOS_DEPLOYMENT_TARGET'] = minimum_ios_version.to_s
      end
    end
`;

const REACT_NATIVE_POST_INSTALL = /react_native_post_install\([\s\S]*?\n\s*\)\n/;

function addMinimumPodDeploymentTarget(podfile) {
  if (podfile.includes(MARKER)) return podfile;

  const match = podfile.match(REACT_NATIVE_POST_INSTALL);
  if (!match) {
    throw new Error(
      "[minimum-pod-deployment-target] react_native_post_install call not found in Podfile"
    );
  }

  const insertAt = match.index + match[0].length;
  return podfile.slice(0, insertAt) + SNIPPET + podfile.slice(insertAt);
}

function withMinimumPodDeploymentTarget(config) {
  return withDangerousMod(config, [
    "ios",
    async (config) => {
      const podfilePath = path.join(
        config.modRequest.platformProjectRoot,
        "Podfile"
      );
      const podfile = fs.readFileSync(podfilePath, "utf8");
      fs.writeFileSync(podfilePath, addMinimumPodDeploymentTarget(podfile));
      return config;
    },
  ]);
}

module.exports = withMinimumPodDeploymentTarget;
module.exports.addMinimumPodDeploymentTarget = addMinimumPodDeploymentTarget;
