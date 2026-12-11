import path from 'node:path';

export function sourceBrowserOptionsFromEnvironment(env = process.env, defaultProfileRoot) {
  if (env.MATBOX_CAPTURE_HEADLESS !== '0') return { profileRoot: defaultProfileRoot };
  if (env.MATBOX_CAPTURE_PRIVATE_DESKTOP !== '1' || !env.MATBOX_PRIVATE_DESKTOP_LAUNCHER) {
    throw new Error('Visible source capture requires private desktop isolation');
  }
  const profileRoot = path.resolve(env.MATBOX_CAPTURE_PROFILE_ROOT || '');
  const persistentProfileDir = path.resolve(env.MATBOX_CAPTURE_PROFILE_DIR || '');
  const privateDesktopLauncher = path.resolve(env.MATBOX_PRIVATE_DESKTOP_LAUNCHER);
  const relative = path.relative(profileRoot, persistentProfileDir);
  if (!env.MATBOX_CAPTURE_PROFILE_ROOT || !env.MATBOX_CAPTURE_PROFILE_DIR ||
      !relative || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error('Private desktop source capture requires a dedicated profile inside MATBOX_CAPTURE_PROFILE_ROOT');
  }
  return { headless: false, privateDesktop: true, privateDesktopLauncher, profileRoot, persistentProfileDir };
}
