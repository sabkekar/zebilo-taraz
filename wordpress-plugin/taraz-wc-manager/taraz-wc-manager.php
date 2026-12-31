<?php
/**
 * Plugin Name:       تراز — مرکز مدیریت و گزارش‌های ووکامرس
 * Description:       مدیریت سفارش‌ها، محصولات و گزارش‌های «تراز» داخل پیشخوان وردپرس همراه با احراز هویت امن مبتنی بر وردپرس، صفحه‌بندی واقعی و دیتابیس مرکزی.
 * Version:           1.6.1
 * Author:            تراز
 * Text Domain:       taraz-wc-manager
 * Requires at least: 6.0
 * Requires PHP:      7.4
 * WC requires at least: 6.5
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

define( 'TARAZ_WC_VERSION', '1.6.1' );
define( 'TARAZ_WC_PLUGIN_DIR', plugin_dir_path( __FILE__ ) );
define( 'TARAZ_WC_PLUGIN_URL', plugin_dir_url( __FILE__ ) );

require_once TARAZ_WC_PLUGIN_DIR . 'includes/class-taraz-db.php';
require_once TARAZ_WC_PLUGIN_DIR . 'includes/class-taraz-tasks.php';
require_once TARAZ_WC_PLUGIN_DIR . 'includes/class-taraz-order-ops.php';
require_once TARAZ_WC_PLUGIN_DIR . 'includes/class-taraz-finance.php';
require_once TARAZ_WC_PLUGIN_DIR . 'includes/class-taraz-procurement.php';
require_once TARAZ_WC_PLUGIN_DIR . 'includes/class-taraz-inventory.php';
require_once TARAZ_WC_PLUGIN_DIR . 'includes/class-taraz-push.php';

register_activation_hook( __FILE__, function () {
	taraz_db_migrate();
	taraz_audit_log( 'plugin_activated', 'افزونه تراز فعال و ساختار دیتابیس به‌روزرسانی شد.' );
} );

add_action( 'plugins_loaded', 'taraz_db_maybe_migrate' );

// Declare WooCommerce HPOS (High-Performance Order Storage) compatibility.
add_action( 'before_woocommerce_init', function () {
	if ( class_exists( '\Automattic\WooCommerce\Utilities\FeaturesUtil' ) ) {
		\Automattic\WooCommerce\Utilities\FeaturesUtil::declare_compatibility( 'custom_order_tables', __FILE__, true );
	}
} );

function taraz_wc_current_user_can_manage() {
	return current_user_can( 'manage_woocommerce' ) || current_user_can( 'manage_options' );
}

/**
 * Authorize REST requests via EITHER:
 * 1) Authenticated wp-admin cookie + wp_rest nonce, OR
 * 2) Revocable Taraz Bearer session issued from WordPress Application Password login.
 */
function taraz_wc_can_manage( WP_REST_Request $request = null ) {
	if ( taraz_wc_current_user_can_manage() ) {
		return true;
	}
	$bearer = taraz_get_bearer_token();
	if ( $bearer !== '' ) {
		$validated = taraz_session_validate_bearer( $bearer );
		if ( $validated && isset( $validated['user'] ) && $validated['user'] instanceof WP_User ) {
			wp_set_current_user( $validated['user']->ID );
			return true;
		}
	}
	return false;
}

/**
 * Timing-safe secret verification for the independent Okala 3-hour sync reporter.
 */
function taraz_okala_verify_secret( WP_REST_Request $request ) {
	$configured = (string) get_option( 'taraz_okala_sync_secret', '' );
	if ( strlen( $configured ) < 16 ) {
		return new WP_Error(
			'taraz_okala_unconfigured',
			'کلید گزارش‌دهی همگام‌سازی اکالا هنوز در تنظیمات افزونه تراز تعریف نشده است.',
			array( 'status' => 503 )
		);
	}
	$provided = (string) $request->get_header( 'x-taraz-sync-secret' );
	if ( $provided === '' || ! hash_equals( $configured, $provided ) ) {
		return new WP_Error(
			'taraz_okala_unauthorized',
			'کلید گزارش‌دهی نامعتبر است.',
			array( 'status' => 401 )
		);
	}
	return true;
}

function taraz_wc_allowed_statuses() {
	return array(
		'pending',
		'processing',
		'on-hold',
		'completed',
		'cancelled',
		'refunded',
		'failed',
	);
}

// Register top-level admin menu right below WooCommerce.
add_action( 'admin_menu', function () {
	if ( ! taraz_wc_current_user_can_manage() ) {
		return;
	}
	$cap = current_user_can( 'manage_woocommerce' ) ? 'manage_woocommerce' : 'manage_options';
	add_menu_page(
		'تراز — مدیریت و گزارش‌های فروش',
		'تراز (گزارش‌ها)',
		$cap,
		'taraz-wc-manager',
		'taraz_wc_render_admin_page',
		'dashicons-chart-bar',
		56
	);
} );

// Notice if WooCommerce is inactive.
add_action( 'admin_notices', function () {
	if ( ! class_exists( 'WooCommerce' ) && taraz_wc_current_user_can_manage() ) {
		echo '<div class="notice notice-warning"><p>افزونه <strong>تراز</strong> برای نمایش گزارش‌ها و مدیریت سفارش‌ها نیاز به فعال بودن <strong>ووکامرس</strong> دارد.</p></div>';
	}
} );

// Serve isolated SPA inside same-origin iframe so wp-admin CSS never breaks Tailwind/Recharts.
add_action( 'admin_init', function () {
	if ( ! isset( $_GET['page'], $_GET['taraz_embed'] ) ) {
		return;
	}
	if ( sanitize_key( wp_unslash( $_GET['page'] ) ) !== 'taraz-wc-manager' ) {
		return;
	}
	if ( sanitize_text_field( wp_unslash( $_GET['taraz_embed'] ) ) !== '1' ) {
		return;
	}
	if ( ! taraz_wc_current_user_can_manage() ) {
		wp_die( 'شما دسترسی لازم برای مشاهده این صفحه را ندارید.', 403 );
	}

	$index_file = TARAZ_WC_PLUGIN_DIR . 'assets/index.html';
	if ( ! file_exists( $index_file ) ) {
		wp_die( 'فایل‌های ظاهری افزونه یافت نشد. لطفاً نسخه بیلدشده افزونه (taraz-wc-manager.zip) را نصب کنید.', 500 );
	}

	$html = file_get_contents( $index_file );
	if ( ! is_string( $html ) || $html === '' ) {
		wp_die( 'خطا در خواندن فایل‌های افزونه تراز.', 500 );
	}

	$current_user = wp_get_current_user();
	$assets_url   = TARAZ_WC_PLUGIN_URL . 'assets/';
	$config       = array(
		'restUrl'       => rest_url( 'taraz/v1/' ),
		'nonce'         => wp_create_nonce( 'wp_rest' ),
		'siteUrl'       => home_url( '/' ),
		'storeName'     => get_bloginfo( 'name' ) ?: 'فروشگاه من',
		'currency'      => function_exists( 'get_woocommerce_currency' ) ? get_woocommerce_currency() : 'IRT',
		'storeTimezone' => taraz_store_timezone_string(),
		'storeToday'    => taraz_store_today(),
		'version'       => TARAZ_WC_VERSION,
		'dbVersion'     => TARAZ_DB_VERSION,
		'currentUser'   => $current_user && $current_user->ID ? array(
			'id'          => (int) $current_user->ID,
			'displayName' => (string) $current_user->display_name,
			'username'    => (string) $current_user->user_login,
			'role'        => taraz_user_role( $current_user ),
		) : null,
	);

	// Rewrite relative ./ paths safely via <base> and inject authenticated REST config.
	$inject = sprintf(
		'<base href="%s" /><script>window.TARAZ_WP_CONFIG = %s;</script>',
		esc_url( $assets_url ),
		wp_json_encode( $config, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES )
	);
	$html = preg_replace_callback(
		'/<head([^>]*)>/i',
		function ( $matches ) use ( $inject ) {
			return '<head' . $matches[1] . '>' . $inject;
		},
		$html,
		1
	);

	header( 'Content-Type: text/html; charset=utf-8' );
	header( 'X-Frame-Options: SAMEORIGIN' );
	header( 'Cache-Control: no-store, no-cache, must-revalidate, max-age=0' );
	echo $html; // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped
	exit;
} );

// Download JSON backup directly from wp-admin (nonce protected).
add_action( 'admin_post_taraz_download_backup', function () {
	if ( ! taraz_wc_current_user_can_manage() ) {
		wp_die( 'شما دسترسی لازم ندارید.', 403 );
	}
	check_admin_referer( 'taraz_download_backup' );
	$payload  = taraz_export_backup_data();
	$filename = 'taraz-backup-' . gmdate( 'Y-m-d' ) . '.json';
	nocache_headers();
	header( 'Content-Type: application/json; charset=utf-8' );
	header( 'Content-Disposition: attachment; filename="' . $filename . '"' );
	echo wp_json_encode( $payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT );
	exit;
} );

// Generate or rotate Okala sync reporting secret from wp-admin.
add_action( 'admin_post_taraz_rotate_okala_secret', function () {
	if ( ! current_user_can( 'manage_options' ) ) {
		wp_die( 'فقط مدیر کل سایت مجاز به تغییر این کلید است.', 403 );
	}
	check_admin_referer( 'taraz_rotate_okala_secret' );
	$secret = 'tzs_' . bin2hex( random_bytes( 24 ) );
	update_option( 'taraz_okala_sync_secret', $secret, false );
	set_transient( 'taraz_okala_secret_once_' . get_current_user_id(), $secret, 120 );
	taraz_audit_log( 'okala_secret_rotated', 'کلید امن گزارش‌دهی همگام‌سازی اکالا بازتولید شد.' );
	wp_safe_redirect( admin_url( 'admin.php?page=taraz-wc-manager&taraz_secret_updated=1' ) );
	exit;
} );

function taraz_wc_render_admin_page() {
	if ( ! taraz_wc_current_user_can_manage() ) {
		wp_die( 'شما دسترسی لازم برای مشاهده این صفحه را ندارید.', 403 );
	}

	if ( ! class_exists( 'WooCommerce' ) ) {
		echo '<div class="wrap"><h1>تراز</h1><p>لطفاً ابتدا افزونه ووکامرس را نصب و فعال کنید.</p></div>';
		return;
	}

	$embed_url  = admin_url( 'admin.php?page=taraz-wc-manager&taraz_embed=1' );
	$backup_url = wp_nonce_url( admin_url( 'admin-post.php?action=taraz_download_backup' ), 'taraz_download_backup' );
	$has_okala  = strlen( (string) get_option( 'taraz_okala_sync_secret', '' ) ) >= 16;

	$one_time_okala_secret = '';
	if ( current_user_can( 'manage_options' ) ) {
		$transient_key = 'taraz_okala_secret_once_' . get_current_user_id();
		$stored_once   = get_transient( $transient_key );
		if ( is_string( $stored_once ) && $stored_once !== '' ) {
			$one_time_okala_secret = $stored_once;
			delete_transient( $transient_key );
		}
	}
	?>
	<style>
		#wpcontent { padding-left: 0 !important; padding-right: 0 !important; }
		#wpbody-content { padding-bottom: 0 !important; }
		.taraz-admin-toolbar {
			display: flex;
			flex-wrap: wrap;
			align-items: center;
			justify-content: space-between;
			gap: 8px;
			padding: 8px 16px;
			background: #ffffff;
			border-bottom: 1px solid #e2e8f0;
			font-family: inherit;
		}
		.taraz-admin-actions { display: flex; align-items: center; gap: 8px; }
		.taraz-secret-notice {
			margin: 0;
			padding: 12px 16px;
			background: #ecfdf5;
			border-bottom: 1px solid #6ee7b7;
			color: #064e3b;
			display: flex;
			flex-wrap: wrap;
			align-items: center;
			justify-content: space-between;
			gap: 10px;
		}
		.taraz-secret-code {
			direction: ltr;
			font-family: monospace;
			background: #ffffff;
			border: 1px solid #a7f3d0;
			padding: 4px 10px;
			border-radius: 6px;
			font-size: 13px;
			user-select: all;
		}
		.taraz-admin-frame {
			width: 100%;
			height: calc(100vh - 76px);
			min-height: 680px;
			border: 0;
			display: block;
			background: #f8fafc;
		}
	</style>
	<div class="taraz-admin-toolbar">
		<span style="font-weight: 600; color: #0f172a;">
			تراز v<?php echo esc_html( TARAZ_WC_VERSION ); ?> — داشبورد مدیریت و گزارش‌های فروش
			<?php if ( isset( $_GET['taraz_secret_updated'] ) ) : ?>
				<span style="color: #047857; font-weight: 400; margin-right: 8px;">(کلید گزارش اکالا به‌روزرسانی شد)</span>
			<?php endif; ?>
		</span>
		<div class="taraz-admin-actions">
			<a class="button button-secondary" href="<?php echo esc_url( $backup_url ); ?>">
				پشتیبان JSON دیتابیس تراز
			</a>
			<?php if ( current_user_can( 'manage_options' ) ) : ?>
				<form method="post" action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>" style="margin:0;">
					<input type="hidden" name="action" value="taraz_rotate_okala_secret" />
					<?php wp_nonce_field( 'taraz_rotate_okala_secret' ); ?>
					<button type="submit" class="button button-secondary">
						<?php echo $has_okala ? 'بازتولید کلید اکالا' : 'ساخت کلید گزارش اکالا'; ?>
					</button>
				</form>
			<?php endif; ?>
			<a class="button button-secondary" href="<?php echo esc_url( $embed_url ); ?>" target="_blank" rel="noopener noreferrer">
				باز کردن تمام‌صفحه
			</a>
		</div>
	</div>
	<?php if ( $one_time_okala_secret !== '' ) : ?>
		<div class="taraz-secret-notice">
			<div>
				<strong>کلید امن گزارش‌دهی اکالا (فقط همین یک‌بار نمایش داده می‌شود):</strong>
				<span style="margin-right: 6px;">این مقدار را در هدر <code>X-Taraz-Sync-Secret</code> پروژه اکالا ذخیره کنید.</span>
			</div>
			<div style="display:flex;align-items:center;gap:8px;">
				<code id="taraz-okala-once" class="taraz-secret-code"><?php echo esc_html( $one_time_okala_secret ); ?></code>
				<button
					type="button"
					class="button button-primary"
					onclick="navigator.clipboard && navigator.clipboard.writeText(document.getElementById('taraz-okala-once').textContent.trim()).then(function(){this.textContent='کپی شد';}.bind(this));"
				>کپی کلید</button>
			</div>
		</div>
	<?php endif; ?>
	<iframe
		class="taraz-admin-frame"
		src="<?php echo esc_url( $embed_url ); ?>"
		title="تراز — مدیریت سفارش‌ها و گزارش‌های ووکامرس"
		loading="eager"
	></iframe>
	<?php
}

// Register REST API routes under /wp-json/taraz/v1/
add_action( 'rest_api_init', function () {
	// Minimal public capability discovery (NO PII, NO secrets).
	register_rest_route(
		'taraz/v1',
		'/status',
		array(
			'methods'             => WP_REST_Server::READABLE,
			'permission_callback' => '__return_true',
			'callback'            => 'taraz_wc_rest_status',
		)
	);

	// WordPress Application Password login -> revocable Taraz Bearer session.
	register_rest_route(
		'taraz/v1',
		'/auth/login',
		array(
			'methods'             => WP_REST_Server::CREATABLE,
			'permission_callback' => '__return_true',
			'callback'            => 'taraz_wc_rest_auth_login',
		)
	);

	register_rest_route(
		'taraz/v1',
		'/auth/me',
		array(
			'methods'             => WP_REST_Server::READABLE,
			'permission_callback' => 'taraz_wc_can_manage',
			'callback'            => 'taraz_wc_rest_auth_me',
		)
	);

	register_rest_route(
		'taraz/v1',
		'/auth/logout',
		array(
			'methods'             => WP_REST_Server::CREATABLE,
			'permission_callback' => 'taraz_wc_can_manage',
			'callback'            => 'taraz_wc_rest_auth_logout',
		)
	);

	// Core store sync & paginated read endpoints.
	register_rest_route(
		'taraz/v1',
		'/sync',
		array(
			'methods'             => WP_REST_Server::READABLE,
			'permission_callback' => 'taraz_wc_can_manage',
			'callback'            => 'taraz_wc_rest_sync',
		)
	);

	register_rest_route(
		'taraz/v1',
		'/orders',
		array(
			'methods'             => WP_REST_Server::READABLE,
			'permission_callback' => 'taraz_wc_can_manage',
			'callback'            => 'taraz_wc_rest_list_orders',
		)
	);

	register_rest_route(
		'taraz/v1',
		'/orders/(?P<id>\d+)/notes',
		array(
			'methods'             => WP_REST_Server::READABLE,
			'permission_callback' => 'taraz_wc_can_manage',
			'callback'            => 'taraz_wc_rest_order_notes',
		)
	);

	register_rest_route(
		'taraz/v1',
		'/products',
		array(
			'methods'             => WP_REST_Server::READABLE,
			'permission_callback' => 'taraz_wc_can_manage',
			'callback'            => 'taraz_wc_rest_list_products',
		)
	);

	// Authenticated mutations with idempotency support.
	register_rest_route(
		'taraz/v1',
		'/orders/update',
		array(
			'methods'             => WP_REST_Server::CREATABLE,
			'permission_callback' => 'taraz_wc_can_manage',
			'callback'            => 'taraz_wc_rest_update_order',
		)
	);

	register_rest_route(
		'taraz/v1',
		'/products/update',
		array(
			'methods'             => WP_REST_Server::CREATABLE,
			'permission_callback' => 'taraz_wc_can_manage',
			'callback'            => 'taraz_wc_rest_update_product',
		)
	);

	// Backup & audit diagnostics.
	register_rest_route(
		'taraz/v1',
		'/backup/export',
		array(
			'methods'             => WP_REST_Server::READABLE,
			'permission_callback' => 'taraz_wc_can_manage',
			'callback'            => 'taraz_wc_rest_backup_export',
		)
	);

	// Okala sync reporting infrastructure stub (no sync logic implemented in Phase 1).
	register_rest_route(
		'taraz/v1',
		'/okala/report',
		array(
			'methods'             => WP_REST_Server::CREATABLE,
			'permission_callback' => 'taraz_okala_verify_secret',
			'callback'            => 'taraz_wc_rest_okala_report',
		)
	);

	register_rest_route(
		'taraz/v1',
		'/okala/runs',
		array(
			'methods'             => WP_REST_Server::READABLE,
			'permission_callback' => 'taraz_wc_can_manage',
			'callback'            => 'taraz_wc_rest_okala_runs',
		)
	);

	// Stage 2.1: Task management routes.
	taraz_tasks_register_routes();

	// Stage 2.2: Order operations and issues management routes.
	taraz_order_ops_register_routes();
} );

function taraz_wc_rest_status() {
	return rest_ensure_response(
		array(
			'ok'            => true,
			'plugin'        => 'taraz-wc-manager',
			'version'       => TARAZ_WC_VERSION,
			'dbVersion'     => TARAZ_DB_VERSION,
			'storeName'     => get_bloginfo( 'name' ) ?: 'فروشگاه من',
			'storeCurrency' => function_exists( 'get_woocommerce_currency' ) ? get_woocommerce_currency() : 'IRT',
			'authModes'     => array( 'wp-cookie-nonce', 'wp-app-password-bearer' ),
		)
	);
}

function taraz_wc_rest_auth_login( WP_REST_Request $request ) {
	if ( ! is_ssl() && ! apply_filters( 'taraz_allow_http_auth', false ) ) {
		return new WP_REST_Response(
			array( 'ok' => false, 'error' => 'ورود امن فقط از طریق HTTPS مجاز است.' ),
			400
		);
	}

	if ( ! function_exists( 'wp_authenticate_application_password' ) ) {
		return new WP_REST_Response(
			array( 'ok' => false, 'error' => 'قابلیت Application Password در این نسخه وردپرس فعال نیست.' ),
			501
		);
	}

	$username = sanitize_user( (string) $request->get_param( 'username' ) );
	$password = (string) $request->get_param( 'applicationPassword' );
	$device   = sanitize_text_field( (string) $request->get_param( 'deviceName' ) );
	$platform = sanitize_key( (string) $request->get_param( 'platform' ) );

	if ( $username === '' || trim( $password ) === '' ) {
		return new WP_REST_Response(
			array( 'ok' => false, 'error' => 'نام کاربری و رمز برنامه (Application Password) الزامی هستند.' ),
			400
		);
	}

	// Basic brute-force protection: max 10 failed attempts per IP+username within 15 minutes.
	$client_ip     = isset( $_SERVER['REMOTE_ADDR'] ) ? sanitize_text_field( wp_unslash( $_SERVER['REMOTE_ADDR'] ) ) : 'unknown';
	$throttle_key  = 'taraz_login_fail_' . substr( hash( 'sha256', $client_ip . '|' . strtolower( $username ) ), 0, 24 );
	$failed_counts = (int) get_transient( $throttle_key );
	if ( $failed_counts >= 10 ) {
		return new WP_REST_Response(
			array( 'ok' => false, 'error' => 'تعداد تلاش‌های ناموفق زیاد بوده است. لطفاً ۱۵ دقیقه دیگر دوباره امتحان کنید.' ),
			429
		);
	}

	$clean_password = preg_replace( '/\s+/', '', $password );
	$user           = wp_authenticate_application_password( null, $username, $clean_password );
	if ( is_wp_error( $user ) || ! $user instanceof WP_User ) {
		set_transient( $throttle_key, $failed_counts + 1, 15 * MINUTE_IN_SECONDS );
		taraz_audit_log(
			'auth_login_failed',
			'تلاش ناموفق برای ورود با رمز برنامه وردپرس.',
			array(
				'severity' => 'warning',
				'context'  => array( 'username' => $username, 'platform' => $platform ),
			)
		);
		return new WP_REST_Response(
			array( 'ok' => false, 'error' => 'نام کاربری یا رمز برنامه وردپرس نامعتبر است.' ),
			401
		);
	}

	delete_transient( $throttle_key );

	if ( ! user_can( $user, 'manage_woocommerce' ) && ! user_can( $user, 'manage_options' ) ) {
		return new WP_REST_Response(
			array( 'ok' => false, 'error' => 'این حساب کاربری مجوز مدیریت فروشگاه ووکامرس ندارد.' ),
			403
		);
	}

	$ttl     = $platform === 'android' ? 30 * DAY_IN_SECONDS : 12 * HOUR_IN_SECONDS;
	$session = taraz_session_create( $user->ID, $device ?: 'Taraz Client', $platform ?: 'web', $ttl );
	if ( ! $session ) {
		return new WP_REST_Response(
			array( 'ok' => false, 'error' => 'خطا در ایجاد نشست امن در دیتابیس وردپرس.' ),
			500
		);
	}

	taraz_audit_log(
		'auth_login_success',
		'ورود موفق مدیر از طریق احراز هویت وردپرس.',
		array(
			'actor_user_id' => $user->ID,
			'entity_type'   => 'session',
			'entity_id'     => $session['sessionId'],
			'context'       => array( 'platform' => $platform ?: 'web' ),
		)
	);

	return rest_ensure_response(
		array(
			'ok'            => true,
			'token'         => $session['token'],
			'expiresAt'     => $session['expiresAt'],
			'siteUrl'       => home_url( '/' ),
			'storeName'     => get_bloginfo( 'name' ) ?: 'فروشگاه من',
			'storeCurrency' => function_exists( 'get_woocommerce_currency' ) ? get_woocommerce_currency() : 'IRT',
			'storeTimezone' => taraz_store_timezone_string(),
			'storeToday'    => taraz_store_today(),
			'user'          => array(
				'id'          => (int) $user->ID,
				'displayName' => (string) $user->display_name,
				'username'    => (string) $user->user_login,
				'role'        => taraz_user_role( $user ),
			),
		)
	);
}

function taraz_wc_rest_auth_me() {
	$user = wp_get_current_user();
	return rest_ensure_response(
		array(
			'ok'            => true,
			'siteUrl'       => home_url( '/' ),
			'storeName'     => get_bloginfo( 'name' ) ?: 'فروشگاه من',
			'storeCurrency' => function_exists( 'get_woocommerce_currency' ) ? get_woocommerce_currency() : 'IRT',
			'storeTimezone' => taraz_store_timezone_string(),
			'storeToday'    => taraz_store_today(),
			'user'          => array(
				'id'          => (int) $user->ID,
				'displayName' => (string) $user->display_name,
				'username'    => (string) $user->user_login,
				'role'        => taraz_user_role( $user ),
			),
		)
	);
}

function taraz_wc_rest_auth_logout() {
	$bearer = taraz_get_bearer_token();
	if ( $bearer !== '' ) {
		taraz_session_revoke_token( $bearer );
	}
	taraz_audit_log( 'auth_logout', 'خروج مدیر و ابطال نشست.' );
	return rest_ensure_response( array( 'ok' => true ) );
}

function taraz_wc_map_product( WC_Product $product ) {
	$image_id  = $product->get_image_id();
	$image_url = $image_id ? wp_get_attachment_image_url( $image_id, 'thumbnail' ) : '';
	$cat_names = wp_get_post_terms( $product->get_id(), 'product_cat', array( 'fields' => 'names' ) );
	$category  = ( ! is_wp_error( $cat_names ) && ! empty( $cat_names ) ) ? (string) $cat_names[0] : 'عمومی';

	$manage_stock = (bool) $product->get_manage_stock();
	$stock_status = (string) $product->get_stock_status();
	$raw_stock    = $product->get_stock_quantity();

	if ( $manage_stock && $raw_stock !== null ) {
		$stock_qty = max( 0, (int) $raw_stock );
	} elseif ( $stock_status === 'outofstock' ) {
		$stock_qty = 0;
	} else {
		// Do NOT fabricate a fake quantity (like 25) for unmanaged products.
		$stock_qty = null;
	}

	$low_threshold = (int) $product->get_low_stock_amount();
	if ( $low_threshold <= 0 ) {
		$low_threshold = 5;
	}

	return array(
		'id'                => (int) $product->get_id(),
		'name'              => (string) $product->get_name(),
		'sku'               => $product->get_sku() ?: ( 'WC-' . $product->get_id() ),
		'category'          => $category,
		'price'             => (float) ( $product->get_price() !== '' ? $product->get_price() : $product->get_regular_price() ),
		'manageStock'       => $manage_stock,
		'stockStatus'       => in_array( $stock_status, array( 'instock', 'outofstock', 'onbackorder' ), true ) ? $stock_status : 'instock',
		'stockQuantity'     => $stock_qty,
		'lowStockThreshold' => $low_threshold,
		'totalSales'        => (int) $product->get_total_sales(),
		'imageUrl'          => $image_url ? esc_url_raw( $image_url ) : null,
	);
}

function taraz_wc_map_order( WC_Order $order, array $category_map ) {
	$allowed = taraz_wc_allowed_statuses();
	$status  = $order->get_status();
	if ( ! in_array( $status, $allowed, true ) ) {
		$status = 'pending';
	}

	$date_created = $order->get_date_created();
	$date_iso     = $date_created ? $date_created->date( 'c' ) : gmdate( 'c' );
	$customer     = trim( $order->get_billing_first_name() . ' ' . $order->get_billing_last_name() );

	$items = array();
	foreach ( $order->get_items() as $item ) {
		if ( ! $item instanceof WC_Order_Item_Product ) {
			continue;
		}
		$pid      = (int) $item->get_product_id();
		$qty      = max( 1, (int) $item->get_quantity() );
		$subtotal = (float) $item->get_subtotal();
		$total    = (float) $item->get_total();
		// Unified unit price rule: pre-discount line subtotal / qty, fallback to total / qty.
		$unit_price = $subtotal > 0 ? round( $subtotal / $qty ) : round( $total / $qty );

		$items[] = array(
			'productId' => $pid,
			'name'      => (string) $item->get_name(),
			'category'  => isset( $category_map[ $pid ] ) ? $category_map[ $pid ] : 'فروشگاه',
			'quantity'  => $qty,
			'price'     => $unit_price,
			'subtotal'  => $subtotal,
			'total'     => $total,
		);
	}

	// Notes are intentionally lazy-loaded via /orders/{id}/notes to avoid N+1 DB queries.
	return array(
		'id'                 => (int) $order->get_id(),
		'number'             => (string) $order->get_order_number(),
		'status'             => $status,
		'dateCreated'        => $date_iso,
		'total'              => (float) $order->get_total(),
		'shippingTotal'      => (float) $order->get_shipping_total(),
		'discountTotal'      => (float) $order->get_discount_total(),
		'refundedTotal'      => abs( (float) $order->get_total_refunded() ),
		'paymentMethodTitle' => $order->get_payment_method_title() ?: 'درگاه پرداخت',
		'customerName'       => $customer !== '' ? $customer : 'مشتری مهمان',
		'customerEmail'      => (string) $order->get_billing_email(),
		'customerPhone'      => (string) $order->get_billing_phone(),
		'city'               => $order->get_billing_city() ?: 'نامشخص',
		'address'            => (string) $order->get_billing_address_1(),
		'customerId'         => (int) $order->get_customer_id(),
		'items'              => $items,
		'notes'              => array(),
		'notesLoaded'        => false,
	);
}

function taraz_wc_query_paginated_products( $page = 1, $per_page = 100 ) {
	$page     = max( 1, (int) $page );
	$per_page = max( 1, min( 100, (int) $per_page ) );

	$result = wc_get_products(
		array(
			'status'   => 'publish',
			'limit'    => $per_page,
			'page'     => $page,
			'orderby'  => 'date',
			'order'    => 'DESC',
			'paginate' => true,
		)
	);

	$items       = is_object( $result ) && isset( $result->products ) ? $result->products : array();
	$total       = is_object( $result ) && isset( $result->total ) ? (int) $result->total : count( $items );
	$total_pages = is_object( $result ) && isset( $result->max_num_pages ) ? (int) $result->max_num_pages : 1;

	$products     = array();
	$category_map = array();
	foreach ( $items as $product ) {
		if ( ! $product instanceof WC_Product ) {
			continue;
		}
		$mapped                        = taraz_wc_map_product( $product );
		$products[]                    = $mapped;
		$category_map[ $mapped['id'] ] = $mapped['category'];
	}

	return array(
		'items'        => $products,
		'category_map' => $category_map,
		'meta'         => array(
			'page'       => $page,
			'perPage'    => $per_page,
			'total'      => $total,
			'totalPages' => max( 1, $total_pages ),
			'hasMore'    => $page < $total_pages,
		),
	);
}

function taraz_wc_query_paginated_orders( $page = 1, $per_page = 100, array $category_map = array(), $days = 90 ) {
	$page     = max( 1, (int) $page );
	$per_page = max( 1, min( 100, (int) $per_page ) );
	$days     = max( 1, min( 365, (int) $days ) );

	$after  = gmdate( 'Y-m-d H:i:s', time() - ( $days * DAY_IN_SECONDS ) );
	$result = wc_get_orders(
		array(
			'limit'        => $per_page,
			'page'         => $page,
			'orderby'      => 'date',
			'order'        => 'DESC',
			'date_created' => '>=' . $after,
			'paginate'     => true,
		)
	);

	$items       = is_object( $result ) && isset( $result->orders ) ? $result->orders : array();
	$total       = is_object( $result ) && isset( $result->total ) ? (int) $result->total : count( $items );
	$total_pages = is_object( $result ) && isset( $result->max_num_pages ) ? (int) $result->max_num_pages : 1;

	$orders = array();
	foreach ( $items as $order ) {
		if ( ! $order instanceof WC_Order ) {
			continue;
		}
		$orders[] = taraz_wc_map_order( $order, $category_map );
	}

	return array(
		'items' => $orders,
		'meta'  => array(
			'page'       => $page,
			'perPage'    => $per_page,
			'total'      => $total,
			'totalPages' => max( 1, $total_pages ),
			'hasMore'    => $page < $total_pages,
		),
	);
}

function taraz_wc_rest_sync( WP_REST_Request $request ) {
	if ( ! class_exists( 'WooCommerce' ) ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'ووکامرس فعال نیست.' ), 400 );
	}

	$per_page_param = absint( $request->get_param( 'per_page' ) );
	if ( $per_page_param === 1 ) {
		return rest_ensure_response(
			array(
				'ok'            => true,
				'syncedAt'      => gmdate( 'c' ),
				'storeCurrency' => function_exists( 'get_woocommerce_currency' ) ? get_woocommerce_currency() : 'IRT',
			)
		);
	}

	$orders_page   = max( 1, absint( $request->get_param( 'orders_page' ) ) ?: 1 );
	$products_page = max( 1, absint( $request->get_param( 'products_page' ) ) ?: 1 );
	$per_page      = $per_page_param > 0 ? min( 100, $per_page_param ) : 100;
	$days          = absint( $request->get_param( 'days' ) ) ?: 90;

	$products_res = taraz_wc_query_paginated_products( $products_page, $per_page );
	$orders_res   = taraz_wc_query_paginated_orders( $orders_page, $per_page, $products_res['category_map'], $days );

	return rest_ensure_response(
		array(
			'ok'            => true,
			'syncedAt'      => gmdate( 'c' ),
			'storeCurrency' => function_exists( 'get_woocommerce_currency' ) ? get_woocommerce_currency() : 'IRT',
			'orders'        => $orders_res['items'],
			'products'      => $products_res['items'],
			'pagination'    => array(
				'orders'   => $orders_res['meta'],
				'products' => $products_res['meta'],
			),
		)
	);
}

function taraz_wc_rest_list_orders( WP_REST_Request $request ) {
	if ( ! class_exists( 'WooCommerce' ) ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'ووکامرس فعال نیست.' ), 400 );
	}
	$page     = max( 1, absint( $request->get_param( 'page' ) ) ?: 1 );
	$per_page = absint( $request->get_param( 'per_page' ) ) ?: 100;
	$days     = absint( $request->get_param( 'days' ) ) ?: 90;

	$orders_res = taraz_wc_query_paginated_orders( $page, $per_page, array(), $days );
	return rest_ensure_response(
		array(
			'ok'         => true,
			'orders'     => $orders_res['items'],
			'pagination' => $orders_res['meta'],
		)
	);
}

function taraz_wc_rest_list_products( WP_REST_Request $request ) {
	if ( ! class_exists( 'WooCommerce' ) ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'ووکامرس فعال نیست.' ), 400 );
	}
	$page     = max( 1, absint( $request->get_param( 'page' ) ) ?: 1 );
	$per_page = absint( $request->get_param( 'per_page' ) ) ?: 100;

	$products_res = taraz_wc_query_paginated_products( $page, $per_page );
	return rest_ensure_response(
		array(
			'ok'         => true,
			'products'   => $products_res['items'],
			'pagination' => $products_res['meta'],
		)
	);
}

function taraz_wc_rest_order_notes( WP_REST_Request $request ) {
	if ( ! class_exists( 'WooCommerce' ) || ! function_exists( 'wc_get_order_notes' ) ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'ووکامرس فعال نیست.' ), 400 );
	}
	$order_id = absint( $request->get_param( 'id' ) );
	if ( $order_id <= 0 ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'شناسه سفارش نامعتبر است.' ), 400 );
	}
	$order = wc_get_order( $order_id );
	if ( ! $order instanceof WC_Order ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'سفارش یافت نشد.' ), 404 );
	}
	$raw_notes = wc_get_order_notes(
		array(
			'order_id' => $order_id,
			'limit'    => 30,
		)
	);
	$notes = array();
	foreach ( $raw_notes as $note ) {
		$notes[] = array(
			'id'           => 'wc-note-' . absint( $note->id ),
			'text'         => wp_strip_all_tags( (string) $note->content ),
			'createdAt'    => $note->date_created ? $note->date_created->date( 'c' ) : gmdate( 'c' ),
			'customerNote' => (bool) $note->customer_note,
		);
	}
	return rest_ensure_response(
		array(
			'ok'      => true,
			'orderId' => $order_id,
			'notes'   => $notes,
		)
	);
}

function taraz_wc_rest_update_order( WP_REST_Request $request ) {
	if ( ! class_exists( 'WooCommerce' ) ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'ووکامرس فعال نیست.' ), 400 );
	}

	$actor_id = get_current_user_id();
	$idem_key = taraz_extract_idempotency_key( $request );
	if ( $idem_key !== '' ) {
		$cached = taraz_idempotency_get( $idem_key, 'orders/update', $actor_id );
		if ( $cached !== null ) {
			return rest_ensure_response( $cached );
		}
	}

	$order_id = absint( $request->get_param( 'orderId' ) );
	if ( $order_id <= 0 ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'شناسه سفارش نامعتبر است.' ), 400 );
	}

	$order = wc_get_order( $order_id );
	if ( ! $order instanceof WC_Order ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'سفارش یافت نشد.' ), 404 );
	}

	$prev_status   = (string) $order->get_status();
	$status        = sanitize_key( (string) $request->get_param( 'status' ) );
	$note          = trim( sanitize_textarea_field( (string) $request->get_param( 'note' ) ) );
	$customer_note = (bool) $request->get_param( 'customerNote' );

	if ( $status === '' && $note === '' ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'وضعیت یا یادداشت جدید مشخص نشده است.' ), 400 );
	}

	if ( $status !== '' ) {
		if ( ! in_array( $status, taraz_wc_allowed_statuses(), true ) ) {
			return new WP_REST_Response( array( 'ok' => false, 'error' => 'وضعیت سفارش مجاز نیست.' ), 400 );
		}
		$order->update_status( $status, 'تغییر وضعیت از طریق افزونه تراز', true );
	}

	if ( $note !== '' ) {
		$order->add_order_note( mb_substr( $note, 0, 500 ), $customer_note ? 1 : 0, true );
	}

	$response = array(
		'ok'      => true,
		'orderId' => $order_id,
		'status'  => $status !== '' ? $status : null,
	);

	taraz_idempotency_save( $idem_key, 'orders/update', $response, $actor_id );
	taraz_audit_log(
		'order_updated',
		'سفارش از طریق تراز به‌روزرسانی شد.',
		array(
			'actor_user_id' => $actor_id,
			'entity_type'   => 'order',
			'entity_id'     => $order_id,
			'context'       => array(
				'previousStatus' => $prev_status,
				'status'         => $status !== '' ? $status : $prev_status,
				'hasNote'        => $note !== '',
				'customerNote'   => $customer_note,
			),
		)
	);

	return rest_ensure_response( $response );
}

function taraz_wc_rest_update_product( WP_REST_Request $request ) {
	if ( ! class_exists( 'WooCommerce' ) ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'ووکامرس فعال نیست.' ), 400 );
	}

	$actor_id = get_current_user_id();
	$idem_key = taraz_extract_idempotency_key( $request );
	if ( $idem_key !== '' ) {
		$cached = taraz_idempotency_get( $idem_key, 'products/update', $actor_id );
		if ( $cached !== null ) {
			return rest_ensure_response( $cached );
		}
	}

	$product_id     = absint( $request->get_param( 'productId' ) );
	$stock_quantity = $request->get_param( 'stockQuantity' );
	$manage_stock   = $request->get_param( 'manageStock' );
	$price          = $request->get_param( 'price' );

	if ( $product_id <= 0 ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'شناسه محصول نامعتبر است.' ), 400 );
	}

	$product = wc_get_product( $product_id );
	if ( ! $product instanceof WC_Product ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'محصول یافت نشد.' ), 404 );
	}

	$prev_manage_stock = (bool) $product->get_manage_stock();
	$prev_stock        = $product->get_stock_quantity();
	$prev_price        = $product->get_price();
	$prev_sale_price   = $product->get_sale_price();
	$sale_cleared      = false;
	$sale_warning      = false;

	$saved_qty = $prev_stock;
	if ( $stock_quantity !== null ) {
		if ( ! is_numeric( $stock_quantity ) || (int) $stock_quantity < 0 || (int) $stock_quantity > 1000000 ) {
			return new WP_REST_Response( array( 'ok' => false, 'error' => 'تعداد موجودی باید یک عدد صحیح غیرمنفی باشد.' ), 400 );
		}
		$qty = (int) $stock_quantity;
		$product->set_manage_stock( true );
		$product->set_stock_quantity( $qty );
		$product->set_stock_status( $qty > 0 ? 'instock' : 'outofstock' );
		$saved_qty = $qty;
	} elseif ( $manage_stock === false ) {
		$product->set_manage_stock( false );
		$product->set_stock_status( 'instock' );
		$saved_qty = null;
	}

	if ( $price !== null ) {
		if ( ! is_numeric( $price ) || (float) $price < 0 ) {
			return new WP_REST_Response( array( 'ok' => false, 'error' => 'قیمت وارد شده نامعتبر است.' ), 400 );
		}
		$new_price_num = round( (float) $price );
		$clean_price   = (string) $new_price_num;
		$product->set_regular_price( $clean_price );
		// Prevent invalid WooCommerce sale price >= new regular price; flag lower active sale prices.
		if ( $prev_sale_price !== '' && is_numeric( $prev_sale_price ) ) {
			if ( (float) $prev_sale_price >= $new_price_num ) {
				$product->set_sale_price( '' );
				$product->set_price( $clean_price );
				$sale_cleared = true;
			} else {
				$sale_warning = true;
			}
		} else {
			$product->set_price( $clean_price );
		}
	}

	$product->save();

	$response = array(
		'ok'            => true,
		'productId'     => $product_id,
		'manageStock'   => (bool) $product->get_manage_stock(),
		'stockQuantity' => $saved_qty,
		'price'         => $price !== null ? round( (float) $price ) : null,
		'saleCleared'   => $sale_cleared,
		'activeSale'    => $sale_warning ? (float) $prev_sale_price : null,
		'storeCurrency' => function_exists( 'get_woocommerce_currency' ) ? get_woocommerce_currency() : 'IRT',
	);

	taraz_idempotency_save( $idem_key, 'products/update', $response, $actor_id );
	taraz_audit_log(
		'product_updated',
		'محصول از طریق تراز به‌روزرسانی شد.',
		array(
			'actor_user_id' => $actor_id,
			'entity_type'   => 'product',
			'entity_id'     => $product_id,
			'context'       => array(
				'previousManageStock' => $prev_manage_stock,
				'previousStock'       => $prev_stock,
				'newStock'            => $saved_qty,
				'previousPrice'       => $prev_price !== '' ? (float) $prev_price : null,
				'newPrice'            => $price !== null ? round( (float) $price ) : null,
				'saleCleared'         => $sale_cleared,
				'hasActiveSale'       => $sale_warning,
			),
		)
	);

	return rest_ensure_response( $response );
}

function taraz_wc_rest_backup_export() {
	return rest_ensure_response(
		array(
			'ok'     => true,
			'backup' => taraz_export_backup_data(),
		)
	);
}

/**
 * Infrastructure endpoint for the existing independent 3-hour Okala sync project.
 * Does NOT perform any Okala scraping/syncing itself — only records run reports.
 */
function taraz_wc_rest_okala_report( WP_REST_Request $request ) {
	global $wpdb;
	$table = taraz_table( 'sync_runs' );

	$status              = sanitize_key( (string) $request->get_param( 'status' ) ) ?: 'success';
	$allowed_run_status  = array( 'success', 'partial', 'error' );
	if ( ! in_array( $status, $allowed_run_status, true ) ) {
		$status = 'error';
	}

	$started_raw = (string) $request->get_param( 'startedAt' );
	$started_ts  = $started_raw !== '' ? strtotime( $started_raw ) : time();
	$started_at  = gmdate( 'Y-m-d H:i:s', $started_ts ?: time() );

	$finished_raw = (string) $request->get_param( 'finishedAt' );
	$finished_ts  = $finished_raw !== '' ? strtotime( $finished_raw ) : time();
	$finished_at  = gmdate( 'Y-m-d H:i:s', $finished_ts ?: time() );

	$next_raw         = (string) $request->get_param( 'nextExpectedAt' );
	$next_ts          = $next_raw !== '' ? strtotime( $next_raw ) : ( time() + ( 3 * HOUR_IN_SECONDS ) );
	$next_expected_at = gmdate( 'Y-m-d H:i:s', $next_ts ?: ( time() + ( 3 * HOUR_IN_SECONDS ) ) );

	$checked_count       = absint( $request->get_param( 'checkedCount' ) );
	$updated_count       = absint( $request->get_param( 'updatedCount' ) );
	$price_changed_count = absint( $request->get_param( 'priceChangedCount' ) );
	$stock_changed_count = absint( $request->get_param( 'stockChangedCount' ) );
	$error_count         = absint( $request->get_param( 'errorCount' ) );
	$summary_text        = mb_substr( sanitize_textarea_field( (string) $request->get_param( 'summary' ) ), 0, 1000 );
	$error_details       = $request->get_param( 'errors' );
	$error_json          = is_array( $error_details )
		? wp_json_encode( array_slice( $error_details, 0, 50 ), JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES )
		: null;

	$wpdb->insert(
		$table,
		array(
			'source'              => 'okala',
			'status'              => $status,
			'started_at'          => $started_at,
			'finished_at'         => $finished_at,
			'next_expected_at'    => $next_expected_at,
			'checked_count'       => $checked_count,
			'updated_count'       => $updated_count,
			'price_changed_count' => $price_changed_count,
			'stock_changed_count' => $stock_changed_count,
			'error_count'         => $error_count,
			'summary_text'        => $summary_text,
			'error_details_json'  => $error_json,
			'created_at'          => gmdate( 'Y-m-d H:i:s' ),
		),
		array( '%s', '%s', '%s', '%s', '%s', '%d', '%d', '%d', '%d', '%d', '%s', '%s', '%s' )
	);

	if ( $status === 'error' || $error_count > 0 ) {
		taraz_audit_log(
			'okala_sync_issue',
			'گزارش خطا در اجرای همگام‌سازی اکالا دریافت شد.',
			array(
				'severity'    => $status === 'error' ? 'error' : 'warning',
				'entity_type' => 'sync_run',
				'entity_id'   => $wpdb->insert_id,
				'context'     => array( 'errorCount' => $error_count, 'status' => $status ),
			)
		);
	}

	return rest_ensure_response(
		array(
			'ok'    => true,
			'runId' => (int) $wpdb->insert_id,
		)
	);
}

function taraz_wc_rest_okala_runs( WP_REST_Request $request ) {
	global $wpdb;
	$table = taraz_table( 'sync_runs' );
	$limit = max( 1, min( 100, absint( $request->get_param( 'limit' ) ) ?: 20 ) );

	$rows = $wpdb->get_results(
		$wpdb->prepare(
			"SELECT id, source, status, started_at, finished_at, next_expected_at, checked_count, updated_count, price_changed_count, stock_changed_count, error_count, summary_text, error_details_json FROM {$table} WHERE source = 'okala' ORDER BY started_at DESC LIMIT %d",
			$limit
		),
		ARRAY_A
	);

	return rest_ensure_response(
		array(
			'ok'   => true,
			'runs' => is_array( $rows ) ? $rows : array(),
		)
	);
}
