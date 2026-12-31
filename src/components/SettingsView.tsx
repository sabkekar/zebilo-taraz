import { useState, type FormEvent } from 'react';
import {
  Bell,
  CheckCircle2,
  Copy,
  Download,
  RefreshCw,
  Moon,
  Sun,
  ShieldCheck,
  Smartphone,
  ChevronDown,
  ChevronUp,
  BatteryCharging,
  Volume2,
  LogOut,
  KeyRound,
} from 'lucide-react';
import type { CurrencyUnit, StoreConnection } from '../types';
import { formatJalaliFull, validateStoreUrlClient } from '../utils/analytics';
import { usePWAInstall } from '../hooks/usePWAInstall';
import {
  MANAGER_ANDROID_PACKAGE,
  MANAGER_PUSH_TOPIC,
  ZEBILO_PUSH_WP_SNIPPET,
  getSavedFcmToken,
  isNativeAndroidApp,
  registerTokenWithZebiloPlugin,
  showBrowserNotification,
} from '../lib/pushNotifications';
import {
  type BackgroundMonitorSettings,
  type PollIntervalMinutes,
  hasNativeBackgroundBridge,
  isIgnoringBatteryOptimizations,
  openAppDetailsSettings,
  openAppNotificationSettings,
  playOrderAlertChime,
  requestIgnoreBatteryOptimizations,
} from '../lib/backgroundMonitor';
import { isWpPluginMode } from '../lib/wooClient';

interface SettingsViewProps {
  connection: StoreConnection;
  envConfigured?: boolean;
  envSiteUrl?: string;
  currency: CurrencyUnit;
  darkMode: boolean;
  syncing: boolean;
  bgSettings: BackgroundMonitorSettings;
  onBgSettingsChange: (next: BackgroundMonitorSettings) => void;
  onCurrencyChange: (unit: CurrencyUnit) => void;
  onToggleDarkMode: () => void;
  onWpLogin: (config: { siteUrl: string; username: string; applicationPassword: string }) => Promise<void>;
  onWpLogout: () => Promise<void>;
  onTestConnection: (config: { siteUrl: string; consumerKey: string; consumerSecret: string }) => Promise<void>;
  onConnectAndSync: (config: {
    siteUrl: string;
    consumerKey: string;
    consumerSecret: string;
    storeName: string;
    pushSecret: string;
    rememberOnDevice: boolean;
  }) => Promise<void>;
  onSwitchToDemo: () => void;
  onNotify: (message: string, tone?: 'success' | 'error') => void;
}

export function SettingsView({
  connection,
  envConfigured = false,
  envSiteUrl,
  currency,
  darkMode,
  syncing,
  bgSettings,
  onBgSettingsChange,
  onCurrencyChange,
  onToggleDarkMode,
  onWpLogin,
  onWpLogout,
  onTestConnection,
  onConnectAndSync,
  onSwitchToDemo,
  onNotify,
}: SettingsViewProps) {
  const [siteUrl, setSiteUrl] = useState(connection.siteUrl || envSiteUrl || 'https://zebilo.ir');
  const [wpUsername, setWpUsername] = useState('');
  const [wpAppPassword, setWpAppPassword] = useState('');
  const [wpLoginError, setWpLoginError] = useState('');
  const [consumerKey, setConsumerKey] = useState(connection.consumerKey);
  const [consumerSecret, setConsumerSecret] = useState(connection.consumerSecret);
  const [storeName, setStoreName] = useState(connection.storeName);
  const [pushSecret, setPushSecret] = useState(connection.pushSecret);
  const [formError, setFormError] = useState('');
  const [showIOSGuide, setShowIOSGuide] = useState(false);
  const [showPhpSnippet, setShowPhpSnippet] = useState(false);
  const [showLegacyApiForm, setShowLegacyApiForm] = useState(false);
  const [registeringPush, setRegisteringPush] = useState(false);
  const [batteryExempt, setBatteryExempt] = useState<boolean | null>(() =>
    isIgnoringBatteryOptimizations(),
  );

  const isWpPlugin = isWpPluginMode();
  const isSignedInWithWp = connection.mode === 'live' && (connection.authMode === 'wp-session' || connection.authMode === 'wp-plugin');
  const isServerManaged = Boolean(connection.useServerEnv) || isWpPlugin;

  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const isNative = isNativeAndroidApp();
  const hasNativeBg = hasNativeBackgroundBridge();
  const savedToken = getSavedFcmToken();

  const refreshBatteryStatus = () => {
    setBatteryExempt(isIgnoringBatteryOptimizations());
  };

  const validateForm = (): string | null => {
    const urlError = validateStoreUrlClient(siteUrl);
    if (urlError) return urlError;
    if (!consumerKey.trim().startsWith('ck_')) {
      return 'کلید مصرف‌کننده (Consumer Key) باید با ck_ شروع شود.';
    }
    if (!consumerSecret.trim().startsWith('cs_')) {
      return 'رمز مصرف‌کننده (Consumer Secret) باید با cs_ شروع شود.';
    }
    return null;
  };

  const handleTest = async () => {
    const err = validateForm();
    if (err) {
      setFormError(err);
      return;
    }
    setFormError('');
    await onTestConnection({
      siteUrl: siteUrl.trim(),
      consumerKey: consumerKey.trim(),
      consumerSecret: consumerSecret.trim(),
    });
  };

  const handleWpLoginSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const urlError = validateStoreUrlClient(siteUrl);
    if (urlError) {
      setWpLoginError(urlError);
      return;
    }
    if (!siteUrl.trim().toLowerCase().startsWith('https://')) {
      setWpLoginError('برای ورود امن با حساب وردپرس، آدرس سایت باید با https:// شروع شود.');
      return;
    }
    if (!wpUsername.trim() || !wpAppPassword.trim()) {
      setWpLoginError('نام کاربری وردپرس و رمز برنامه (Application Password) الزامی هستند.');
      return;
    }
    setWpLoginError('');
    await onWpLogin({
      siteUrl: siteUrl.trim(),
      username: wpUsername.trim(),
      applicationPassword: wpAppPassword.trim(),
    });
    setWpAppPassword('');
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const err = validateForm();
    if (err) {
      setFormError(err);
      return;
    }
    setFormError('');
    await onConnectAndSync({
      siteUrl: siteUrl.trim(),
      consumerKey: consumerKey.trim(),
      consumerSecret: consumerSecret.trim(),
      storeName: storeName.trim() || 'فروشگاه من',
      pushSecret: pushSecret.trim(),
      rememberOnDevice: false,
    });
  };

  const handleTestNotification = async () => {
    const ok = await showBrowserNotification(
      'سفارش جدید #۵۴۶۰ (تست)',
      'نمونه اعلان فوری سفارش جدید برای مدیریت فروشگاه زبیلو',
    );
    if (ok) {
      onNotify('اعلان آزمایشی ارسال شد.', 'success');
    } else {
      onNotify(
        isNative
          ? 'مجوز اعلان در تنظیمات گوشی یا google-services.json را بررسی کنید.'
          : 'در مرورگر دسکتاپ/موبایل مجوز اعلان مسدود است؛ روی APK اندروید به‌صورت خودکار فعال می‌شود.',
        'error',
      );
    }
  };

  const handleRegisterSavedToken = async () => {
    if (!savedToken) {
      onNotify('توکن FCM فقط پس از نصب فایل APK اندروید روی گوشی ساخته می‌شود.', 'error');
      return;
    }
    setRegisteringPush(true);
    const result = await registerTokenWithZebiloPlugin({
      siteUrl: siteUrl.trim(),
      fcmToken: savedToken,
      appSecret: pushSecret.trim(),
    });
    setRegisteringPush(false);
    onNotify(result.message, result.ok ? 'success' : 'error');
  };

  const handleCopySnippet = async () => {
    try {
      await navigator.clipboard.writeText(ZEBILO_PUSH_WP_SNIPPET);
      onNotify('کد PHP اتصال به zebilo-push کپی شد.', 'success');
    } catch {
      onNotify('امکان کپی خودکار وجود ندارد؛ متن را دستی انتخاب کنید.', 'error');
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h2 className="text-xl font-bold text-slate-900 dark:text-slate-100">
          تنظیمات، اعلان سفارش و خروجی اندروید
        </h2>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
          اتصال مستقیم به ووکامرس، هماهنگی با افزونه zebilo-push و ساخت خودکار APK از گیت‌هاب
        </p>
      </div>

      {/* Mode Banner */}
      <section className="p-4 sm:p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <CheckCircle2
              className={`h-4 w-4 ${
                connection.mode === 'live'
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-teal-600 dark:text-teal-400'
              }`}
              aria-hidden="true"
            />
            <span className="text-sm font-bold text-slate-900 dark:text-slate-100">
              {connection.mode === 'live'
                ? `متصل به فروشگاه واقعی: ${connection.storeName}`
                : 'در حال نمایش داده‌های نمونه (دمو)'}
            </span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {isWpPlugin
              ? `متصل مستقیم با نشست وردپرس در پیشخوان (${connection.siteUrl}) · واحد پایه فروشگاه: ${connection.storeCurrencyCode === 'IRR' ? 'ریال (IRR)' : 'تومان (IRT)'}${connection.lastSyncedAt ? ` · آخرین همگام‌سازی: ${formatJalaliFull(connection.lastSyncedAt)}` : ''}`
              : isSignedInWithWp
                ? `ورود تاییدشده با حساب وردپرس (${connection.wpUser?.displayName || connection.wpUser?.username || 'مدیر'}) · واحد پایه: ${connection.storeCurrencyCode === 'IRR' ? 'ریال (IRR)' : 'تومان (IRT)'}${connection.lastSyncedAt ? ` · آخرین همگام‌سازی: ${formatJalaliFull(connection.lastSyncedAt)}` : ''}`
                : connection.mode === 'live'
                  ? `اتصال موقت REST API (فقط در همین نشست) · واحد پایه: ${connection.storeCurrencyCode === 'IRR' ? 'ریال (IRR)' : 'تومان (IRT)'}`
                  : envConfigured
                    ? 'کلیدهای فروشگاه روی سرور تنظیم شده‌اند — برای مشاهده اطلاعات واقعی با حساب مدیر وردپرس وارد شوید.'
                    : 'برای اتصال امن بدون ذخیره کلید ووکامرس روی گوشی، با حساب مدیر وردپرس وارد شوید.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          {!isWpPlugin && isSignedInWithWp && (
            <button
              type="button"
              onClick={() => void onWpLogout()}
              className="min-h-[40px] px-4 py-2 rounded-xl border border-rose-200 dark:border-rose-800 text-xs font-medium text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              <span>خروج از حساب</span>
            </button>
          )}
          {connection.mode === 'live' && !isWpPlugin && (
            <button
              type="button"
              onClick={onSwitchToDemo}
              className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
            >
              بازگشت به حالت دمو
            </button>
          )}
        </div>
      </section>

      {/* Primary Recommended Auth: WordPress Application Password */}
      {!isWpPlugin && !isSignedInWithWp && (
        <form
          onSubmit={handleWpLoginSubmit}
          className="p-5 sm:p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4"
        >
          <div className="space-y-1">
            <h3 className="text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <KeyRound className="h-4.5 w-4.5 text-teal-600 dark:text-teal-400" aria-hidden="true" />
              <span>ورود امن با حساب مدیر وردپرس</span>
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-6">
              کلیدهای اصلی ووکامرس در اپلیکیشن اندروید ذخیره نمی‌شوند. کافی است از مسیر «کاربران ← شناسنامه ← گذرواژه‌های برنامه» در وردپرس یک رمز برنامه بسازید و اینجا وارد کنید.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <div className="space-y-1.5">
              <label htmlFor="wp-site-url" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                آدرس سایت (HTTPS)
              </label>
              <input
                id="wp-site-url"
                type="url"
                dir="ltr"
                value={siteUrl}
                onChange={(e) => setSiteUrl(e.target.value)}
                placeholder="https://zebilo.ir"
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-mono-code text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600/35 focus:border-teal-600"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="wp-username" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                نام کاربری وردپرس
              </label>
              <input
                id="wp-username"
                type="text"
                dir="ltr"
                autoComplete="username"
                value={wpUsername}
                onChange={(e) => setWpUsername(e.target.value)}
                placeholder="admin"
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-mono-code text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600/35 focus:border-teal-600"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="wp-app-password" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                رمز برنامه (Application Password)
              </label>
              <input
                id="wp-app-password"
                type="password"
                dir="ltr"
                autoComplete="current-password"
                value={wpAppPassword}
                onChange={(e) => setWpAppPassword(e.target.value)}
                placeholder="xxxx xxxx xxxx xxxx"
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-mono-code text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600/35 focus:border-teal-600"
              />
            </div>
          </div>

          {wpLoginError && (
            <p className="text-xs font-medium text-rose-700 dark:text-rose-400">{wpLoginError}</p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <button
              type="submit"
              disabled={syncing}
              className="min-h-[44px] px-5 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white text-sm font-medium inline-flex items-center gap-2 transition-colors disabled:opacity-60 cursor-pointer"
            >
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              <span>{syncing ? 'در حال تایید هویت...' : 'ورود امن به فروشگاه'}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowLegacyApiForm((prev) => !prev)}
              className="text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 inline-flex items-center gap-1 cursor-pointer"
            >
              <span>اتصال موقت با کلید REST API</span>
              {showLegacyApiForm ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            </button>
          </div>
        </form>
      )}

      {/* Optional session-only REST API fallback (never saved on device) */}
      {!isWpPlugin && !isSignedInWithWp && showLegacyApiForm && (
      <form
        onSubmit={handleSubmit}
        className="p-5 sm:p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-5"
      >
        <div className="space-y-1">
          <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
            اتصال مستقیم به سایت وردپرسی (WooCommerce REST API)
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 leading-6">
            ارتباط روی وب از طریق مسیر امن سرور انجام می‌شود تا خطای CORS نداشته باشید؛ روی اپلیکیشن اندروید نیز به‌صورت مستقیم متصل می‌شود.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label htmlFor="wc-store-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              نام نمایشی فروشگاه
            </label>
            <input
              id="wc-store-name"
              type="text"
              value={storeName}
              onChange={(e) => setStoreName(e.target.value)}
              placeholder="مثال: زبیلو"
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600/35 focus:border-teal-600"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="wc-site-url" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              آدرس سایت وردپرسی
            </label>
            <input
              id="wc-site-url"
              type="url"
              dir="ltr"
              value={siteUrl}
              onChange={(e) => setSiteUrl(e.target.value)}
              placeholder="https://zebilo.ir"
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-mono-code text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600/35 focus:border-teal-600"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="wc-key" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Consumer Key (کلید مصرف‌کننده)
            </label>
            <input
              id="wc-key"
              type="text"
              dir="ltr"
              autoComplete="off"
              value={consumerKey}
              onChange={(e) => setConsumerKey(e.target.value)}
              placeholder="ck_..."
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-mono-code text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600/35 focus:border-teal-600"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="wc-secret" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Consumer Secret (رمز مصرف‌کننده)
            </label>
            <input
              id="wc-secret"
              type="password"
              dir="ltr"
              autoComplete="off"
              value={consumerSecret}
              onChange={(e) => setConsumerSecret(e.target.value)}
              placeholder="cs_..."
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-mono-code text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600/35 focus:border-teal-600"
            />
          </div>
        </div>

        <p className="text-xs text-slate-500 dark:text-slate-400">
          این کلیدها فقط در حافظه موقت همین نشست نگهداری می‌شوند و روی گوشی یا مرورگر ذخیره نخواهند شد.
        </p>

        {formError && (
          <p className="text-xs font-medium text-rose-700 dark:text-rose-400">{formError}</p>
        )}

        <div className="flex flex-wrap items-center gap-3 pt-1">
          <button
            type="submit"
            disabled={syncing}
            className="min-h-[44px] px-5 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white text-sm font-medium inline-flex items-center gap-2 transition-colors disabled:opacity-60 cursor-pointer"
          >
            <RefreshCw className={`h-4 w-4 ${syncing ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>{syncing ? 'در حال دریافت اطلاعات...' : 'اتصال و همگام‌سازی'}</span>
          </button>

          <button
            type="button"
            disabled={syncing}
            onClick={handleTest}
            className="min-h-[44px] px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-sm font-medium transition-colors disabled:opacity-60 cursor-pointer"
          >
            تست اتصال
          </button>
        </div>

        <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-2">
          <p className="text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
            <ShieldCheck className="h-4 w-4 text-teal-600 dark:text-teal-400" aria-hidden="true" />
            <span>راهنمای ساخت کلید API در وردپرس:</span>
          </p>
          <ol className="text-xs text-slate-500 dark:text-slate-400 space-y-1.5 list-decimal list-inside leading-6">
            <li>وارد پیشخوان وردپرس شوید و به مسیر «ووکامرس ← پیکربندی ← پیشرفته ← REST API» بروید.</li>
            <li>روی «افزودن کلید» کلیک کنید و دسترسی را روی «خواندن/نوشتن (Read/Write)» قرار دهید.</li>
          </ol>
        </div>
      </form>
      )}

      {/* Push Notifications & Zebilo-Push Integration (hidden inside wp-admin plugin) */}
      {!isWpPlugin && (
      <section className="p-5 sm:p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
        <div className="space-y-1">
          <h3 className="text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <Bell className="h-4.5 w-4.5 text-teal-600 dark:text-teal-400" aria-hidden="true" />
            <span>اعلان فوری سفارش جدید (هماهنگ با <span dir="ltr" className="inline-block font-mono-code">zebilo-push</span>)</span>
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 leading-6">
            این اپ برای دریافت نوتیف سفارش جدید از همان پروژه Firebase (<span dir="ltr" className="inline-block font-mono-code">zebilo</span>) و همان افزونه <span dir="ltr" className="inline-block font-mono-code">zabilo-push-notifications</span> استفاده می‌کند.
          </p>
        </div>

        <dl className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs pt-1">
          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800">
            <dt className="text-slate-500 dark:text-slate-400">شناسه بسته اندروید (Package)</dt>
            <dd className="mt-1 font-mono-code font-semibold text-slate-900 dark:text-slate-100" dir="ltr">
              {MANAGER_ANDROID_PACKAGE}
            </dd>
          </div>
          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800">
            <dt className="text-slate-500 dark:text-slate-400">کانال / تاپیک مدیر</dt>
            <dd className="mt-1 font-mono-code font-semibold text-slate-900 dark:text-slate-100" dir="ltr">
              {MANAGER_PUSH_TOPIC}
            </dd>
          </div>
          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800">
            <dt className="text-slate-500 dark:text-slate-400">وضعیت دستگاه</dt>
            <dd className="mt-1 font-semibold text-slate-900 dark:text-slate-100">
              {isNative
                ? savedToken
                  ? 'آماده و ثبت‌شده روی اندروید'
                  : 'اپ اندروید (در انتظار توکن FCM)'
                : 'نسخه وب / PWA'}
            </dd>
          </div>
        </dl>

        {!isServerManaged && (
        <div className="space-y-1.5 max-w-md">
          <label htmlFor="wc-push-secret" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
            هدر X-App-Secret (اختیاری — اگر در افزونه فعال است)
          </label>
          <input
            id="wc-push-secret"
            type="password"
            dir="ltr"
            autoComplete="off"
            value={pushSecret}
            onChange={(e) => setPushSecret(e.target.value)}
            placeholder="در صورت غیرفعال بودن خالی بگذارید"
            className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-mono-code text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600/35 focus:border-teal-600"
          />
        </div>
        )}

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleTestNotification}
            className="min-h-[42px] px-4 py-2 rounded-xl bg-slate-900 dark:bg-teal-600 text-white text-xs font-medium inline-flex items-center gap-2 cursor-pointer"
          >
            <Bell className="h-4 w-4" aria-hidden="true" />
            <span>تست اعلان روی این دستگاه</span>
          </button>

          {isNative && savedToken && (
            <button
              type="button"
              disabled={registeringPush}
              onClick={handleRegisterSavedToken}
              className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-medium cursor-pointer"
            >
              {registeringPush ? 'در حال ثبت...' : 'ثبت مجدد توکن در وردپرس'}
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowPhpSnippet((prev) => !prev)}
            className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
          >
            <span>کد PHP سفارش جدید برای وردپرس</span>
            {showPhpSnippet ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>
        </div>

        {showPhpSnippet && (
          <div className="space-y-2.5 pt-2">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                در افزونه <span className="font-mono-code">taraz-wc-manager</span> نسخه <span className="font-mono-code">1.6.1</span> به بعد این هوک به‌صورت داخلی فعال است؛ فقط در صورت عدم نصب افزونه، کد زیر را در <span className="font-mono-code">wp-content/mu-plugins/taraz-admin-push.php</span> قرار دهید:
              </p>
              <button
                type="button"
                onClick={handleCopySnippet}
                className="min-h-[36px] px-3 rounded-lg bg-teal-700 text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer shrink-0"
              >
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                <span>کپی کد</span>
              </button>
            </div>
            <pre
              dir="ltr"
              className="p-4 rounded-xl bg-slate-950 text-slate-100 text-left text-[11px] leading-5 font-mono-code overflow-x-auto max-h-72"
            >
              {ZEBILO_PUSH_WP_SNIPPET}
            </pre>
          </div>
        )}
      </section>
      )}

      {/* Background Keep-Alive & Battery Optimization */}
      <section className="p-5 sm:p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div className="space-y-1">
            <h3 className="text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <BatteryCharging className="h-4.5 w-4.5 text-teal-600 dark:text-teal-400" aria-hidden="true" />
              <span>فعال ماندن در پس‌زمینه و پایش خودکار سفارش</span>
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-6">
              برای اینکه گوشی (به‌ویژه شیائومی و سامسونگ) برنامه را نبندد و اعلان سفارش جدید با تأخیر نیاید، محدودیت باتری را خاموش کنید.
            </p>
          </div>
          {hasNativeBg && (
            <button
              type="button"
              onClick={refreshBatteryStatus}
              className="min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 self-start whitespace-nowrap cursor-pointer"
            >
              بررسی مجدد وضعیت
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
          <label className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3 cursor-pointer">
            <div className="space-y-0.5">
              <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                پایش خودکار سفارش‌های جدید
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                بررسی دوره‌ای و همگام‌سازی فوری هنگام بازگشت به اپ
              </p>
            </div>
            <input
              type="checkbox"
              checked={bgSettings.enabled}
              onChange={(e) => onBgSettingsChange({ ...bgSettings, enabled: e.target.checked })}
              className="h-4.5 w-4.5 rounded accent-teal-700 shrink-0"
            />
          </label>

          <label className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3 cursor-pointer">
            <div className="space-y-0.5">
              <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                <Volume2 className="h-3.5 w-3.5 text-teal-600 dark:text-teal-400" aria-hidden="true" />
                <span>صدای هشدار سفارش جدید</span>
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                پخش زنگ کوتاه هنگام شناسایی سفارش تازه
              </p>
            </div>
            <input
              type="checkbox"
              checked={bgSettings.soundAlert}
              onChange={(e) => onBgSettingsChange({ ...bgSettings, soundAlert: e.target.checked })}
              className="h-4.5 w-4.5 rounded accent-teal-700 shrink-0"
            />
          </label>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex flex-col sm:flex-row sm:items-center gap-2 text-xs">
            <span className="text-slate-600 dark:text-slate-300 font-medium whitespace-nowrap">
              بازه بررسی خودکار:
            </span>
            <div className="inline-flex p-1 rounded-lg bg-slate-100 dark:bg-slate-800 self-start">
              {([1, 3, 5, 15] as PollIntervalMinutes[]).map((mins) => (
                <button
                  key={mins}
                  type="button"
                  disabled={!bgSettings.enabled}
                  onClick={() => onBgSettingsChange({ ...bgSettings, intervalMinutes: mins })}
                  className={`px-2.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap cursor-pointer transition-colors disabled:opacity-50 ${
                    bgSettings.intervalMinutes === mins
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {mins.toLocaleString('fa-IR')} دقیقه
                </button>
              ))}
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              playOrderAlertChime();
              onNotify('صدای هشدار سفارش جدید پخش شد.', 'success');
            }}
            className="min-h-[38px] px-3.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 self-start sm:self-auto whitespace-nowrap cursor-pointer"
          >
            تست صدا
          </button>
        </div>

        {hasNativeBg && (
          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-3">
            <p className="text-xs text-slate-600 dark:text-slate-300">
              وضعیت باتری اندروید:{' '}
              <span
                className={`font-semibold ${
                  batteryExempt
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-amber-700 dark:text-amber-400'
                }`}
              >
                {batteryExempt
                  ? 'معاف از بهینه‌سازی باتری (فعال در پس‌زمینه)'
                  : 'محدودشده توسط اندروید (توصیه می‌شود لغو شود)'}
              </span>
            </p>
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => {
                  requestIgnoreBatteryOptimizations();
                  window.setTimeout(refreshBatteryStatus, 1500);
                }}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 text-white text-xs font-medium inline-flex items-center gap-2 cursor-pointer"
              >
                <BatteryCharging className="h-4 w-4" aria-hidden="true" />
                <span>لغو محدودیت باتری</span>
              </button>
              <button
                type="button"
                onClick={() => openAppNotificationSettings()}
                className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-medium cursor-pointer"
              >
                تنظیمات اعلان گوشی
              </button>
              <button
                type="button"
                onClick={() => openAppDetailsSettings()}
                className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-medium cursor-pointer"
              >
                اطلاعات برنامه / <span dir="ltr" className="inline-block">Autostart</span>
              </button>
            </div>
          </div>
        )}

        <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-5">
          نکته: وقتی برنامه کاملاً بسته شود، دریافت اعلان فوری بدون مصرف باتری از طریق <span dir="ltr" className="inline-block font-mono-code">zebilo-push (FCM)</span> انجام می‌شود و این بخش برای همگام‌سازی زنده و پایداری در پس‌زمینه است.
        </p>
      </section>

      {/* Preferences & Android APK Build Guide */}
      <section className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
          <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
            تنظیمات نمایش
          </h3>

          <div className="flex items-center justify-between gap-3">
            <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
              واحد پول گزارش‌ها
            </span>
            <div className="inline-flex p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => onCurrencyChange('toman')}
                className={`px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer transition-colors ${
                  currency === 'toman'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                تومان
              </button>
              <button
                type="button"
                onClick={() => onCurrencyChange('rial')}
                className={`px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer transition-colors ${
                  currency === 'rial'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                ریال
              </button>
            </div>
          </div>

          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            واحد پایه ثبت‌شده در ووکامرس: <span className="font-semibold text-slate-700 dark:text-slate-300">{connection.storeCurrencyCode === 'IRR' ? 'ریال (IRR)' : 'تومان (IRT)'}</span> — تمام مبلغ‌ها هنگام نمایش و ذخیره به‌صورت دقیق تبدیل می‌شوند.
          </p>

          <div className="flex items-center justify-between gap-3 pt-3 border-t border-slate-100 dark:border-slate-800">
            <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
              پوسته برنامه
            </span>
            <button
              type="button"
              onClick={onToggleDarkMode}
              className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-medium text-slate-800 dark:text-slate-100 inline-flex items-center gap-2 cursor-pointer"
            >
              {darkMode ? (
                <>
                  <Sun className="h-4 w-4" aria-hidden="true" />
                  <span>حالت روشن</span>
                </>
              ) : (
                <>
                  <Moon className="h-4 w-4" aria-hidden="true" />
                  <span>حالت تاریک</span>
                </>
              )}
            </button>
          </div>
        </div>

        {!isWpPlugin && (
        <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3 flex flex-col justify-between">
          <div className="space-y-1.5">
            <h3 className="text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <Smartphone className="h-4 w-4 text-teal-600 dark:text-teal-400" aria-hidden="true" />
              <span>خروجی APK از گیت‌هاب و نصب روی گوشی</span>
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-6">
              ورک‌فلوی <span dir="ltr" className="inline-block font-mono-code">build-android-apk.yml</span> اضافه شده است؛ پس از ثبت Secret <span dir="ltr" className="inline-block font-mono-code">GOOGLE_SERVICES_JSON</span> در گیت‌هاب (با پکیج <span dir="ltr" className="inline-block font-mono-code">ir.zabilo.manager</span>)، فایل APK مستقیم از تب Actions دانلود می‌شود.
            </p>
          </div>

          {isInstalled ? (
            <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
              برنامه روی این دستگاه نصب شده است.
            </p>
          ) : isInstallable ? (
            <button
              type="button"
              onClick={install}
              className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-slate-900 dark:bg-teal-600 text-white text-sm font-medium inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              <span>نصب نسخه وب‌اپ (PWA)</span>
            </button>
          ) : isIOS ? (
            <button
              type="button"
              onClick={() => setShowIOSGuide(true)}
              className="w-full min-h-[44px] px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 text-xs font-medium cursor-pointer"
            >
              راهنمای نصب در آیفون (Safari)
            </button>
          ) : (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              برای نسخه وب در موبایل، از گزینه «افزودن به صفحه اصلی» مرورگر هم می‌توانید استفاده کنید.
            </p>
          )}
        </div>
        )}
      </section>

      {showIOSGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setShowIOSGuide(false)}
        >
          <div
            className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h4 className="text-base font-bold text-slate-900 dark:text-slate-100">
              نصب روی آیفون و آیپد
            </h4>
            <ol className="text-sm text-slate-600 dark:text-slate-300 space-y-2 list-decimal list-inside leading-7">
              <li>در مرورگر Safari دکمه اشتراک‌گذاری (Share) را لمس کنید.</li>
              <li>گزینه Add to Home Screen را انتخاب کنید.</li>
              <li>روی Add بزنید تا آیکون تراز روی گوشی شما قرار گیرد.</li>
            </ol>
            <button
              type="button"
              onClick={() => setShowIOSGuide(false)}
              className="w-full min-h-[44px] rounded-xl bg-teal-700 text-white text-sm font-medium cursor-pointer"
            >
              متوجه شدم
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
