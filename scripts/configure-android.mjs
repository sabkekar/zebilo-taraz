import fs from 'node:fs';
import path from 'node:path';

const rootDir = process.cwd();
const androidDir = path.join(rootDir, 'android');
const appDir = path.join(androidDir, 'app');
const resDir = path.join(appDir, 'src', 'main', 'res');
const manifestPath = path.join(appDir, 'src', 'main', 'AndroidManifest.xml');
const appBuildGradlePath = path.join(appDir, 'build.gradle');
const rootBuildGradlePath = path.join(androidDir, 'build.gradle');
const googleServicesRoot = path.join(rootDir, 'google-services.json');
const googleServicesAndroid = path.join(appDir, 'google-services.json');

const CHANNEL_ID = 'zabilo_admin_orders';
const ACCENT_COLOR = '#0F766E';
const ICON_SOURCE = path.join(rootDir, 'public', 'pwa-512x512.png');

if (!fs.existsSync(androidDir)) {
  console.error('Android project folder not found. Run "npx cap add android" first.');
  process.exit(1);
}

// 1. Ensure google-services.json is copied into android/app/ if present
const hasGoogleServices = fs.existsSync(googleServicesRoot) || fs.existsSync(googleServicesAndroid);
if (fs.existsSync(googleServicesRoot) && !fs.existsSync(googleServicesAndroid)) {
  fs.copyFileSync(googleServicesRoot, googleServicesAndroid);
  console.log('Copied google-services.json into android/app/');
}

// 2. Patch AndroidManifest.xml with notification permissions, channel metadata & RTL support
if (fs.existsSync(manifestPath)) {
  let manifest = fs.readFileSync(manifestPath, 'utf8');

  const permissions = [
    'android.permission.INTERNET',
    'android.permission.POST_NOTIFICATIONS',
    'android.permission.VIBRATE',
    'android.permission.WAKE_LOCK',
  ];

  for (const perm of permissions) {
    if (!manifest.includes(perm)) {
      manifest = manifest.replace(
        '<application',
        `    <uses-permission android:name="${perm}" />\n\n    <application`,
      );
    }
  }

  if (!manifest.includes('android:supportsRtl=')) {
    manifest = manifest.replace('<application', '<application android:supportsRtl="true"');
  }

  const metaEntries = [
    {
      name: 'com.google.firebase.messaging.default_notification_channel_id',
      attr: `android:value="${CHANNEL_ID}"`,
    },
    {
      name: 'com.google.firebase.messaging.default_notification_color',
      attr: 'android:resource="@color/taraz_notification_color"',
    },
  ];

  for (const entry of metaEntries) {
    if (!manifest.includes(entry.name)) {
      manifest = manifest.replace(
        '</application>',
        `        <meta-data\n            android:name="${entry.name}"\n            ${entry.attr} />\n    </application>`,
      );
    }
  }

  fs.writeFileSync(manifestPath, manifest, 'utf8');
  console.log('Updated AndroidManifest.xml with push notification permissions and channel metadata.');
}

// 3. Create notification accent color resource & update Capacitor's ic_launcher_background.xml
const valuesDir = path.join(resDir, 'values');
fs.mkdirSync(valuesDir, { recursive: true });
const colorsXmlPath = path.join(valuesDir, 'taraz_colors.xml');
fs.writeFileSync(
  colorsXmlPath,
  `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="taraz_notification_color">${ACCENT_COLOR}</color>
</resources>
`,
  'utf8',
);
const icBgXmlPath = path.join(valuesDir, 'ic_launcher_background.xml');
fs.writeFileSync(
  icBgXmlPath,
  `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="ic_launcher_background">${ACCENT_COLOR}</color>
</resources>
`,
  'utf8',
);

// 4. Copy high-res brand icon into mipmap launcher slots when source PNG exists
if (fs.existsSync(ICON_SOURCE)) {
  const mipmapDirs = ['mipmap-mdpi', 'mipmap-hdpi', 'mipmap-xhdpi', 'mipmap-xxhdpi', 'mipmap-xxxhdpi'];
  for (const dirName of mipmapDirs) {
    const targetDir = path.join(resDir, dirName);
    if (fs.existsSync(targetDir)) {
      fs.copyFileSync(ICON_SOURCE, path.join(targetDir, 'ic_launcher.png'));
      fs.copyFileSync(ICON_SOURCE, path.join(targetDir, 'ic_launcher_round.png'));
      fs.copyFileSync(ICON_SOURCE, path.join(targetDir, 'ic_launcher_foreground.png'));
    }
  }
  console.log('Applied brand launcher icons across mipmap densities.');
}

// 5. Configure root build.gradle with Google Services classpath if google-services.json exists
if (hasGoogleServices && fs.existsSync(rootBuildGradlePath)) {
  let rootGradle = fs.readFileSync(rootBuildGradlePath, 'utf8');
  if (!rootGradle.includes('com.google.gms:google-services')) {
    rootGradle = rootGradle.replace(
      /dependencies\s*\{/,
      `dependencies {\n        classpath 'com.google.gms:google-services:4.4.2'`,
    );
    fs.writeFileSync(rootBuildGradlePath, rootGradle, 'utf8');
    console.log('Added Google Services Gradle classpath.');
  }
}

// 6. Configure app/build.gradle for release signing & conditional Google Services plugin
if (fs.existsSync(appBuildGradlePath)) {
  let appGradle = fs.readFileSync(appBuildGradlePath, 'utf8');

  if (!appGradle.includes('TARAZ_KEYSTORE_PATH')) {
    appGradle = appGradle.replace(
      /(buildTypes\s*\{[\s\S]*?release\s*\{)/,
      `$1\n            signingConfig System.getenv("TARAZ_KEYSTORE_PATH") ? signingConfigs.release : signingConfigs.debug`,
    );
    const signingBlock = `
    signingConfigs {
        release {
            def ksPath = System.getenv("TARAZ_KEYSTORE_PATH")
            if (ksPath != null && !ksPath.isEmpty()) {
                storeFile file(ksPath)
                storePassword System.getenv("TARAZ_KEYSTORE_PASSWORD")
                keyAlias System.getenv("TARAZ_KEY_ALIAS")
                keyPassword System.getenv("TARAZ_KEY_PASSWORD")
            }
        }
    }
`;
    appGradle = appGradle.replace(/buildTypes\s*\{/, `${signingBlock}\n    buildTypes {`);
  }

  if (hasGoogleServices && !appGradle.includes("com.google.gms.google-services")) {
    appGradle += `\napply plugin: 'com.google.gms.google-services'\n`;
  }

  fs.writeFileSync(appBuildGradlePath, appGradle, 'utf8');
  console.log('Updated android/app/build.gradle (signing + Firebase plugin).');
}

// 7. Ensure Android status bar and navigation bar do not overlap WebView content (Android 15+ edge-to-edge)
const activityMainPath = path.join(resDir, 'layout', 'activity_main.xml');
if (fs.existsSync(activityMainPath)) {
  let layout = fs.readFileSync(activityMainPath, 'utf8');
  if (!layout.includes('android:fitsSystemWindows=')) {
    layout = layout.replace(
      /(<[a-zA-Z0-9_.]+Layout\b[^>]*)(>)/,
      '$1\n    android:fitsSystemWindows="true"$2',
    );
    fs.writeFileSync(activityMainPath, layout, 'utf8');
    console.log('Updated activity_main.xml with fitsSystemWindows="true" to prevent status bar overlap.');
  }
}
