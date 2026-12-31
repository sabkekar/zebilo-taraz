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
const ZEBILO_DEFAULT_CHANNEL_ID = 'zabilo_general_notifications';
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
    'android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS',
    'android.permission.RECEIVE_BOOT_COMPLETED',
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

  // Match zebilo-push click_action ("ZABILO_OPEN_CONTENT") so tapping a notification while closed opens Taraz
  if (!manifest.includes('ZABILO_OPEN_CONTENT')) {
    manifest = manifest.replace(
      '</activity>',
      `            <intent-filter>\n                <action android:name="ZABILO_OPEN_CONTENT" />\n                <category android:name="android.intent.category.DEFAULT" />\n            </intent-filter>\n        </activity>`,
    );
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
  console.log('Updated AndroidManifest.xml with push notification permissions, ZABILO_OPEN_CONTENT intent-filter, and channel metadata.');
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

// 8. Install lightweight native Android bridge in MainActivity.java (battery exemption + native order notifications + FCM cold-start order deep-link)
const mainActivityPath = path.join(appDir, 'src', 'main', 'java', 'ir', 'zabilo', 'manager', 'MainActivity.java');
if (fs.existsSync(path.dirname(mainActivityPath))) {
  const mainActivitySource = `package ir.zabilo.manager;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.PowerManager;
import android.provider.Settings;
import android.webkit.JavascriptInterface;
import com.getcapacitor.BridgeActivity;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public class MainActivity extends BridgeActivity {
    private static final String CHANNEL_ID = "${CHANNEL_ID}";
    private static final String ZEBILO_DEFAULT_CHANNEL_ID = "${ZEBILO_DEFAULT_CHANNEL_ID}";
    private static final Pattern ORDER_QUERY_PATTERN = Pattern.compile("[?&]order=([0-9]+)");
    private String pendingOrderId = "";

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        ensureNotificationChannels();
        capturePushOrderId(getIntent(), false);
        if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().addJavascriptInterface(new TarazNativeBridge(this), "TarazNative");
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        capturePushOrderId(intent, true);
    }

    private void ensureNotificationChannels() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (manager == null) return;
            createHighImportanceChannel(
                manager,
                CHANNEL_ID,
                "سفارش‌های جدید ووکامرس",
                "اعلان فوری هنگام ثبت سفارش جدید در فروشگاه"
            );
            // zebilo-push sends android.notification.channel_id = "zabilo_general_notifications" by default
            createHighImportanceChannel(
                manager,
                ZEBILO_DEFAULT_CHANNEL_ID,
                "اعلان‌های فوری فروشگاه زبیلو",
                "کانال پیش‌فرض افزونه zebilo-push برای دریافت اعلان در حالت بسته بودن اپ"
            );
        }
    }

    private void createHighImportanceChannel(NotificationManager manager, String id, String name, String description) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        if (manager.getNotificationChannel(id) != null) return;
        NotificationChannel channel = new NotificationChannel(id, name, NotificationManager.IMPORTANCE_HIGH);
        channel.setDescription(description);
        channel.enableVibration(true);
        channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        manager.createNotificationChannel(channel);
    }

    private String sanitizePositiveInt(Object raw) {
        if (raw == null) return "";
        String value = String.valueOf(raw).trim();
        if (value.matches("^[1-9][0-9]{0,11}$")) {
            return value;
        }
        return "";
    }

    private void capturePushOrderId(Intent intent, boolean dispatchImmediately) {
        if (intent == null) return;
        Bundle extras = intent.getExtras();
        if (extras == null) return;

        String orderId = sanitizePositiveInt(extras.get("order_id"));
        if (orderId.isEmpty()) {
            String type = extras.get("type") != null ? String.valueOf(extras.get("type")).trim() : "";
            String targetId = sanitizePositiveInt(extras.get("target_id"));
            if (!targetId.isEmpty() && ("new_order".equals(type) || "order".equals(type) || type.isEmpty())) {
                orderId = targetId;
            }
        }
        if (orderId.isEmpty() && extras.get("url") != null) {
            Matcher matcher = ORDER_QUERY_PATTERN.matcher(String.valueOf(extras.get("url")));
            if (matcher.find()) {
                orderId = sanitizePositiveInt(matcher.group(1));
            }
        }
        if (orderId.isEmpty()) return;

        pendingOrderId = orderId;
        if (dispatchImmediately && getBridge() != null && getBridge().getWebView() != null) {
            final String safeOrderId = orderId;
            runOnUiThread(() -> {
                if (getBridge() != null && getBridge().getWebView() != null) {
                    getBridge().getWebView().evaluateJavascript(
                        "window.dispatchEvent(new CustomEvent('taraz:open-order',{detail:{orderId:" + safeOrderId + "}}));",
                        null
                    );
                }
            });
        }
    }

    private static class TarazNativeBridge {
        private final MainActivity activity;

        TarazNativeBridge(MainActivity activity) {
            this.activity = activity;
        }

        @JavascriptInterface
        public String consumePendingOrderId() {
            String value = activity.pendingOrderId;
            activity.pendingOrderId = "";
            return value == null ? "" : value;
        }

        @JavascriptInterface
        public boolean isIgnoringBatteryOptimizations() {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
                return true;
            }
            try {
                PowerManager pm = (PowerManager) activity.getSystemService(Context.POWER_SERVICE);
                return pm != null && pm.isIgnoringBatteryOptimizations(activity.getPackageName());
            } catch (Exception ignored) {
                return false;
            }
        }

        @JavascriptInterface
        public void requestIgnoreBatteryOptimizations() {
            activity.runOnUiThread(() -> {
                try {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                        PowerManager pm = (PowerManager) activity.getSystemService(Context.POWER_SERVICE);
                        if (pm != null && pm.isIgnoringBatteryOptimizations(activity.getPackageName())) {
                            openAppDetailsSettings();
                            return;
                        }
                        Intent intent = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
                        intent.setData(Uri.parse("package:" + activity.getPackageName()));
                        activity.startActivity(intent);
                        return;
                    }
                    openAppDetailsSettings();
                } catch (Exception ignored) {
                    openAppDetailsSettings();
                }
            });
        }

        @JavascriptInterface
        public void openAppNotificationSettings() {
            activity.runOnUiThread(() -> {
                try {
                    Intent intent = new Intent();
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        intent.setAction(Settings.ACTION_APP_NOTIFICATION_SETTINGS);
                        intent.putExtra(Settings.EXTRA_APP_PACKAGE, activity.getPackageName());
                    } else {
                        intent.setAction(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                        intent.setData(Uri.parse("package:" + activity.getPackageName()));
                    }
                    activity.startActivity(intent);
                } catch (Exception ignored) {
                    openAppDetailsSettings();
                }
            });
        }

        @JavascriptInterface
        public void openAppDetailsSettings() {
            activity.runOnUiThread(() -> {
                try {
                    Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                    intent.setData(Uri.parse("package:" + activity.getPackageName()));
                    activity.startActivity(intent);
                } catch (Exception ignored) {
                    // Ignore if system settings cannot be opened
                }
            });
        }

        @JavascriptInterface
        public void showOrderNotification(String title, String body, int orderId) {
            try {
                NotificationManager manager = (NotificationManager) activity.getSystemService(Context.NOTIFICATION_SERVICE);
                if (manager == null) return;
                activity.ensureNotificationChannels();

                String safeTitle = title == null ? "سفارش جدید ثبت شد" : title.substring(0, Math.min(title.length(), 120));
                String safeBody = body == null ? "" : body.substring(0, Math.min(body.length(), 240));

                Intent tapIntent = new Intent(activity, MainActivity.class);
                tapIntent.setAction("ZABILO_OPEN_CONTENT");
                tapIntent.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
                if (orderId > 0) {
                    tapIntent.putExtra("order_id", String.valueOf(orderId));
                    tapIntent.putExtra("target_id", String.valueOf(orderId));
                    tapIntent.putExtra("type", "new_order");
                }

                int flags = PendingIntent.FLAG_UPDATE_CURRENT;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    flags |= PendingIntent.FLAG_IMMUTABLE;
                }
                PendingIntent pendingIntent = PendingIntent.getActivity(
                    activity,
                    orderId > 0 ? orderId : 1001,
                    tapIntent,
                    flags
                );

                Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                    ? new Notification.Builder(activity, CHANNEL_ID)
                    : new Notification.Builder(activity);

                builder
                    .setSmallIcon(R.mipmap.ic_launcher)
                    .setContentTitle(safeTitle)
                    .setContentText(safeBody)
                    .setContentIntent(pendingIntent)
                    .setAutoCancel(true);

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                    builder.setVisibility(Notification.VISIBILITY_PUBLIC);
                }
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
                    builder.setPriority(Notification.PRIORITY_HIGH);
                    builder.setDefaults(Notification.DEFAULT_ALL);
                }

                int notifId = orderId > 0 ? orderId : (int) (System.currentTimeMillis() & 0x7fffffff);
                manager.notify(notifId, builder.build());
            } catch (Exception ignored) {
                // Ignore notification errors if permission is revoked
            }
        }
    }
}
`;
  fs.writeFileSync(mainActivityPath, mainActivitySource, 'utf8');
  console.log('Installed TarazNativeBridge in MainActivity.java for dual push channels, battery exemption, and cold-start order deep links.');
}
