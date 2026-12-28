# راهنمای دریافت نوتیفیکیشن سفارش جدید و ساخت APK اندروید (تراز)

این پروژه بر اساس ساختار واقعی مخزن‌های `sabkekar/zebilo-app` و `sabkekar/zebilo-push` آماده شده است تا از **همان پروژه Firebase (`zebilo`)** و **همان افزونه پوش وردپرس** استفاده کند.

## ۱. فعال‌سازی اپلیکیشن اندروید در پروژه Firebase موجود (`zebilo`)

1. وارد [Firebase Console](https://console.firebase.google.com) شوید و پروژه **`zebilo`** را باز کنید.
2. یک اپلیکیشن **Android** جدید با Package Name دقیق زیر اضافه کنید:
   - `ir.zabilo.manager`
3. فایل **`google-services.json`** جدید را دانلود کنید.

## ۲. ساخت خودکار APK از روی گیت‌هاب (بدون نیاز به سیستم)

1. تغییرات این پروژه را روی گیت‌هاب Push کنید.
2. در مخزن گیت‌هاب وارد مسیر `Settings > Secrets and variables > Actions` شوید.
3. Secret زیر را اضافه کنید:
   - نام: `GOOGLE_SERVICES_JSON`
   - مقدار: کل محتوای فایل `google-services.json` مربوط به `ir.zabilo.manager`
4. (اختیاری برای امضای ثابت در آپدیت‌های بعدی) Secretهای `ANDROID_KEYSTORE_BASE64`، `ANDROID_KEYSTORE_PASSWORD`، `ANDROID_KEY_ALIAS` و `ANDROID_KEY_PASSWORD` را مثل پروژه `zebilo-app` اضافه کنید.
5. از تب **Actions** روی **Build Taraz Android APK** بزنید و خروجی **`taraz-manager-android-apk`** را مستقیم روی گوشی دانلود و نصب کنید.

## ۳. ارسال خودکار اعلان هنگام ثبت سفارش جدید در وردپرس

افزونه `zebilo-push` فعلاً روی `woocommerce_order_status_changed` به **مشتری** نوتیف می‌دهد. برای ارسال اعلان فوری به **اپ مدیر فروشگاه** (`topic = zabilo_admin_orders`):

- کد PHP آماده داخل صفحه **تنظیمات ← اعلان فوری سفارش جدید** در همین اپلیکیشن قرار دارد؛ آن را کپی کرده و در `functions.php` قالب فرزند یا یک فایل کوچک داخل `wp-content/mu-plugins/taraz-admin-push.php` ذخیره کنید.
- هنگام نصب اپ اندروید و اتصال فروشگاه در تنظیمات، توکن FCM گوشی شما به‌صورت خودکار در آدرس زیر ثبت می‌شود:
  - `POST https://zebilo.ir/wp-json/zabilo/v1/push/register` با `topic: "zabilo_admin_orders"`
