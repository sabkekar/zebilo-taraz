export const MANAGER_PUSH_TOPIC = 'zabilo_admin_orders';
export const MANAGER_PUSH_CHANNEL_ID = 'zabilo_admin_orders';
export const ZEBILO_PLUGIN_CHANNEL_ID = 'zabilo_general_notifications';
export const MANAGER_ANDROID_PACKAGE = 'ir.zabilo.manager';
export const FCM_TOKEN_STORAGE_KEY = 'taraz_fcm_token_v1';

export function extractOrderIdFromPushData(data: Record<string, unknown> | null | undefined): number | null {
  if (!data || typeof data !== 'object') {
    return null;
  }

  const directOrderId = Number(data.order_id);
  if (Number.isInteger(directOrderId) && directOrderId > 0) {
    return directOrderId;
  }

  const type = typeof data.type === 'string' ? data.type.trim().toLowerCase() : '';
  const targetId = Number(data.target_id);
  if (Number.isInteger(targetId) && targetId > 0 && (type === '' || type === 'new_order' || type === 'order')) {
    return targetId;
  }

  const rawUrl = typeof data.url === 'string' ? data.url : '';
  if (rawUrl) {
    const match = rawUrl.match(/[?&]order=(\d+)/);
    if (match) {
      const fromUrl = Number(match[1]);
      if (Number.isInteger(fromUrl) && fromUrl > 0) {
        return fromUrl;
      }
    }
  }

  return null;
}

export function consumePendingNativeOrderId(): number | null {
  if (typeof window === 'undefined') {
    return null;
  }
  const bridge = (window as unknown as {
    TarazNative?: { consumePendingOrderId?: () => string };
  }).TarazNative;
  if (!bridge?.consumePendingOrderId) {
    return null;
  }
  try {
    const raw = bridge.consumePendingOrderId();
    const parsed = Number(raw);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
  } catch {
    return null;
  }
}

interface CapacitorPluginHandle {
  remove: () => Promise<void>;
}

interface CapacitorPushNotificationsPlugin {
  requestPermissions: () => Promise<{ receive: string }>;
  register: () => Promise<void>;
  createChannel?: (options: {
    id: string;
    name: string;
    description: string;
    importance: number;
    visibility: number;
    sound?: string;
    vibration?: boolean;
  }) => Promise<void>;
  addListener: (
    eventName: string,
    listener: (data: Record<string, unknown>) => void,
  ) => Promise<CapacitorPluginHandle>;
}

interface CapacitorGlobal {
  isNativePlatform?: () => boolean;
  Plugins?: {
    PushNotifications?: CapacitorPushNotificationsPlugin;
  };
}

function getCapacitor(): CapacitorGlobal | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as { Capacitor?: CapacitorGlobal };
  return win.Capacitor ?? null;
}

export function isNativeAndroidApp(): boolean {
  const cap = getCapacitor();
  return Boolean(cap?.isNativePlatform?.() && cap?.Plugins?.PushNotifications);
}

export function getSavedFcmToken(): string {
  try {
    return localStorage.getItem(FCM_TOKEN_STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

export function saveFcmToken(token: string) {
  try {
    if (token) {
      localStorage.setItem(FCM_TOKEN_STORAGE_KEY, token);
    }
  } catch {
    // Ignore storage write errors
  }
}

export interface RegisterPushOptions {
  siteUrl: string;
  fcmToken: string;
  appSecret?: string;
}

export async function registerTokenWithZebiloPlugin({
  siteUrl,
  fcmToken,
  appSecret,
}: RegisterPushOptions): Promise<{ ok: boolean; message: string }> {
  const cleanUrl = siteUrl.trim().replace(/\/+$/, '');
  if (!cleanUrl || !fcmToken.trim()) {
    return { ok: false, message: 'آدرس فروشگاه یا توکن دستگاه ناقص است.' };
  }

  const payload = {
    fcm_token: fcmToken.trim(),
    device_id: `taraz-manager-${fcmToken.slice(0, 12)}`,
    platform: 'android',
    app_version: '1.6.1',
    topic: MANAGER_PUSH_TOPIC,
  };

  try {
    if (Boolean(getCapacitor()?.isNativePlatform?.())) {
      // CapacitorHttp handles native HTTP with zero CORS issues
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (appSecret?.trim()) {
        headers['X-App-Secret'] = appSecret.trim();
      }
      const res = await fetch(`${cleanUrl}/wp-json/zabilo/v1/push/register`, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        return { ok: false, message: `خطا در ثبت توکن در افزونه وردپرس (کد ${res.status}).` };
      }
      return { ok: true, message: 'دستگاه اندروید در افزونه zebilo-push ثبت شد.' };
    }

    // On web preview, proxy through Express to avoid CORS
    const res = await fetch('/api/woo/push/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        siteUrl: cleanUrl,
        appSecret: appSecret?.trim() || '',
        ...payload,
      }),
    });
    const data = (await res.json()) as { ok?: boolean; message?: string; error?: string };
    if (!res.ok || !data.ok) {
      return { ok: false, message: data.error || 'ثبت دستگاه در وردپرس انجام نشد.' };
    }
    return { ok: true, message: data.message || 'دستگاه با موفقیت ثبت شد.' };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'خطای شبکه هنگام ثبت دستگاه.',
    };
  }
}

export async function initializeNativePushListeners(callbacks: {
  onToken: (token: string) => void;
  onOrderNotification: (orderId: number | null, title: string, body: string) => void;
  onOrderTap: (orderId: number | null) => void;
}): Promise<() => void> {
  const onOpenOrderEvent = (event: Event) => {
    const detail = (event as CustomEvent<{ orderId?: number }>).detail;
    const rawId = Number(detail?.orderId);
    callbacks.onOrderTap(Number.isInteger(rawId) && rawId > 0 ? rawId : null);
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('taraz:open-order', onOpenOrderEvent);
  }

  const cap = getCapacitor();
  const push = cap?.Plugins?.PushNotifications;
  if (!cap?.isNativePlatform?.() || !push) {
    return () => {
      if (typeof window !== 'undefined') {
        window.removeEventListener('taraz:open-order', onOpenOrderEvent);
      }
    };
  }

  const handles: CapacitorPluginHandle[] = [];

  try {
    if (push.createChannel) {
      await push.createChannel({
        id: MANAGER_PUSH_CHANNEL_ID,
        name: 'سفارش‌های جدید ووکامرس',
        description: 'اعلان فوری هنگام ثبت سفارش جدید در فروشگاه',
        importance: 5,
        visibility: 1,
        vibration: true,
      });
      // Match sabkekar/zebilo-push default channel_id so closed-app FCM alerts always pop with sound
      await push.createChannel({
        id: ZEBILO_PLUGIN_CHANNEL_ID,
        name: 'اعلان‌های فوری فروشگاه زبیلو',
        description: 'کانال پیش‌فرض افزونه zebilo-push برای دریافت اعلان در پس‌زمینه',
        importance: 5,
        visibility: 1,
        vibration: true,
      });
    }

    const perm = await push.requestPermissions();
    if (perm.receive !== 'granted') {
      return () => {
        if (typeof window !== 'undefined') {
          window.removeEventListener('taraz:open-order', onOpenOrderEvent);
        }
      };
    }

    const regHandle = await push.addListener('registration', (event) => {
      const value = typeof event.value === 'string' ? event.value : '';
      if (value) {
        saveFcmToken(value);
        callbacks.onToken(value);
      }
    });
    handles.push(regHandle);

    const recvHandle = await push.addListener('pushNotificationReceived', (notification) => {
      const data = (notification.data ?? {}) as Record<string, unknown>;
      const orderId = extractOrderIdFromPushData(data);
      const title = typeof notification.title === 'string' ? notification.title : 'سفارش جدید ثبت شد';
      const body = typeof notification.body === 'string' ? notification.body : '';
      callbacks.onOrderNotification(orderId, title, body);
    });
    handles.push(recvHandle);

    const actionHandle = await push.addListener('pushNotificationActionPerformed', (event) => {
      const notification = (event.notification ?? {}) as Record<string, unknown>;
      const data = (notification.data ?? {}) as Record<string, unknown>;
      const orderId = extractOrderIdFromPushData(data);
      callbacks.onOrderTap(orderId);
    });
    handles.push(actionHandle);

    await push.register();
  } catch {
    // Gracefully skip if Google Play Services / Firebase config is missing
  }

  return () => {
    if (typeof window !== 'undefined') {
      window.removeEventListener('taraz:open-order', onOpenOrderEvent);
    }
    for (const h of handles) {
      void h.remove();
    }
  };
}

export async function showBrowserNotification(
  title: string,
  body: string,
  orderId = 0,
): Promise<boolean> {
  if (typeof window === 'undefined') {
    return false;
  }
  const bridge = (window as unknown as {
    TarazNative?: { showOrderNotification?: (t: string, b: string, id: number) => void };
  }).TarazNative;
  if (bridge?.showOrderNotification) {
    try {
      bridge.showOrderNotification(title, body, orderId);
      return true;
    } catch {
      // Fall through to browser Notification API
    }
  }
  if (!('Notification' in window)) {
    return false;
  }
  if (Notification.permission === 'default') {
    await Notification.requestPermission();
  }
  if (Notification.permission !== 'granted') {
    return false;
  }
  try {
    new Notification(title, {
      body,
      icon: '/pwa-192x192.png',
      dir: 'rtl',
      lang: 'fa',
    });
    return true;
  } catch {
    return false;
  }
}

export const ZEBILO_PUSH_WP_SNIPPET = `<?php
/**
 * اعلان فوری سفارش جدید برای اپلیکیشن مدیر فروشگاه (تراز / ir.zabilo.manager)
 * نکته: این کد در نسخه ۱.۶.۱ به بعد افزونه taraz-wc-manager به‌صورت داخلی فعال است.
 * فقط در صورتی که از افزونه تراز استفاده نمی‌کنید، آن را در wp-content/mu-plugins/taraz-admin-push.php قرار دهید.
 */
add_action( 'woocommerce_checkout_order_processed', 'taraz_notify_admin_new_order', 20, 1 );
add_action( 'woocommerce_store_api_checkout_order_processed', 'taraz_notify_admin_new_order', 20, 1 );
add_action( 'woocommerce_payment_complete', 'taraz_notify_admin_new_order', 20, 1 );
add_action( 'woocommerce_order_status_processing', 'taraz_notify_admin_new_order', 20, 1 );
add_action( 'woocommerce_order_status_on-hold', 'taraz_notify_admin_new_order', 20, 1 );

function taraz_notify_admin_new_order( $order_or_id ) {
    static $sent_in_request = array();
    $order_id = is_object( $order_or_id ) && method_exists( $order_or_id, 'get_id' )
        ? (int) $order_or_id->get_id()
        : absint( $order_or_id );

    if ( ! $order_id || isset( $sent_in_request[ $order_id ] ) || ! function_exists( 'wc_get_order' ) ) {
        return;
    }
    $order = wc_get_order( $order_id );
    if ( ! $order instanceof WC_Order || $order->get_meta( '_taraz_admin_push_sent' ) ) {
        return;
    }
    if ( (float) $order->get_total() <= 0 && (int) $order->get_item_count() <= 0 ) {
        return;
    }
    if ( ! class_exists( 'Zabilo_Push_FCM' ) || ! method_exists( 'Zabilo_Push_FCM', 'send' ) ) {
        return;
    }

    global $wpdb;
    $table  = $wpdb->prefix . 'zabilo_push_devices';
    $exists = $wpdb->get_var( $wpdb->prepare( 'SHOW TABLES LIKE %s', $table ) );
    if ( $exists !== $table ) {
        return;
    }
    $tokens = $wpdb->get_col(
        $wpdb->prepare(
            "SELECT fcm_token FROM {$table} WHERE topic = %s AND is_active = 1",
            '${MANAGER_PUSH_TOPIC}'
        )
    );
    if ( empty( $tokens ) ) {
        return;
    }

    $sent_in_request[ $order_id ] = true;
    $customer = trim( $order->get_billing_first_name() . ' ' . $order->get_billing_last_name() );
    $total    = number_format_i18n( (float) $order->get_total() ) . ' ' . $order->get_currency();
    $title    = sprintf( 'سفارش جدید #%s', $order->get_order_number() );
    $body     = sprintf( '%s — مبلغ: %s (%s)', $customer ?: 'مشتری مهمان', $total, $order->get_billing_city() );

    $sent = 0;
    foreach ( array_unique( $tokens ) as $token ) {
        $res = Zabilo_Push_FCM::send( array(
            'title'        => $title,
            'body'         => $body,
            'target_type'  => 'token',
            'target_value' => $token,
            'data'         => array(
                'type'      => 'new_order',
                'target_id' => (string) $order->get_id(),
                'url'       => '/?order=' . $order->get_id(),
            ),
        ) );
        if ( is_array( $res ) && ! empty( $res['sent'] ) ) {
            $sent += (int) $res['sent'];
        }
    }

    if ( $sent > 0 ) {
        $order->update_meta_data( '_taraz_admin_push_sent', current_time( 'mysql' ) );
        $order->save_meta_data();
    }
}`;
