// Expo reads app.json first and passes it here. The only addition: the EAS project id, which push notifications need
// (`getExpoPushTokenAsync`). `eas init` writes it into app.json (extra.eas.projectId); in CI or a build profile,
// EAS_PROJECT_ID does the same without touching the file. Without either, the app builds and runs, and push shows
// as unavailable (see docs/release.md).

/** @param {{ config: import("expo/config").ExpoConfig }} context */
module.exports = ({ config }) => {
  const projectId = process.env.EAS_PROJECT_ID || config.extra?.eas?.projectId;
  if (!projectId) return config;
  return { ...config, extra: { ...config.extra, eas: { ...config.extra?.eas, projectId } } };
};
