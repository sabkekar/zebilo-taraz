# راهنمای دریافت نوتیفیکیشن سفارش جدید و ساخت APK اندروید (تراز)

این پروژه بر اساس کد واقعی مخزن‌های عمومی `sabkekar/zebilo-app` و `sabkekar/zebilo-push` هماهنگ شده است تا از **همان پروژه Firebase (`zebilo`)** و **همان افزونه `zabilo-push-notifications`** استفاده کند و حتی وقتی اپ کاملاً بسته است اعلان ارسال شود.

## ۱. ثبت اپلیکیشن اندروید در Firebase (`zebilo`)

1. وارد [Firebase Console](https://console.firebase.google.com) شوید و پروژه **`zebilo`** را باز کنید.
2. یک اپلیکیشن **Android** جدید با Package Name دقیق زیر اضافه کنید:
   - `ir.zabilo.manager`
3. فایل **`google-services.json`** جدید (یا نسخه مشترک که شامل `ir.zabilo.manager` باشد) را دانلود کنید.

## ۲. ساخت خودکار APK از روی گیت‌هاب

1. تغییرات این پروژه را روی گیت‌هاب Push کنید.
2. در مخزن گیت‌هاب وارد `Settings > Secrets and variables > Actions` شوید و Secret زیر را اضافه کنید:
   - نام: `GOOGLE_SERVICES_JSON`
   - مقدار: کل محتوای فایل `google-services.json` مربوط به `ir.zabilo.manager`
3. (اختیاری برای امضای ثابت در آپدیت‌های بعدی) Secretهای `ANDROID_KEYSTORE_BASE64`، `ANDROID_KEYSTORE_PASSWORD`، `ANDROID_KEY_ALIAS` و `ANDROID_KEY_PASSWORD` را اضافه کنید.
4. از تب **Actions** روی **Build Taraz Android APK** بزنید و خروجی **`taraz-manager-android-apk`** را دانلود و روی گوشی نصب کنید.

## ۳. نکات مهم همگام‌سازی با `sabkekar/zebilo-push`

- افزونه `taraz-wc-manager` نسخه **`1.6.1`** به بعد، هوک اعلان سفارش جدید (`class-taraz-push.php`) را **به‌صورت داخلی** دارد؛ اگر افزونه را آپدیت کنید دیگر نیازی به افزودن دستی کد PHP در `functions.php` نیست.
- اپ اندروید تراز هر دو کانال `zabilo_admin_orders` و کانال پیش‌فرض افزونه `zebilo-push` یعنی **`zabilo_general_notifications`** را با اولویت بالا (`IMPORTANCE_HIGH`) و اکشن **`ZABILO_OPEN_CONTENT`** ثبت می‌کند تا وقتی برنامه بسته است هم نوتیف با صدا/لرزش نمایش داده شود و با لمس آن مستقیم همان سفارش باز شود.
- هنگام نصب APK و اتصال فروشگاه، توکن FCM با `topic: "zabilo_admin_orders"` در مسیر زیر ثبت می‌شود:
  - `POST https://zebilo.ir/wp-json/zabilo/v1/push/register`
- اگر در تنظیمات `zebilo-push` گزینه **Require API Secret** فعال است، مقدار هدر `X-App-Secret` را در تنظیمات تراز هم وارد کنید.
- **نکته رفتاری در نسخه فعلی `zebilo-push`:** هنگام ارسال اعلان همگانی به «همه کاربران» (`target_type: all`)، افزونه `zebilo-push` ستون `topic` را فیلتر نمی‌کند؛ بنابراین گوشی مدیر ممکن است اعلان‌های همگانی فروشگاه را هم دریافت کند (اما اعلان‌های سفارش جدید تراز **فقط** به دستگاه‌های `topic = zabilo_admin_orders` ارسال می‌شوند و هیچ‌گاه برای مشتریان نمی‌روند).
