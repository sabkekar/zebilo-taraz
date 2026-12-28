<?php
/**
 * Plugin Name:       تراز — مدیریت سفارش‌ها و گزارش‌های ووکامرس
 * Description:       همان داشبورد موبایل‌محور و گزارش‌های مدیریتی «تراز» به‌صورت مستقیم داخل پیشخوان وردپرس، بدون نیاز به کلید REST API.
 * Version:           1.0.0
 * Author:            تراز
 * Text Domain:       taraz-wc-manager
 * Requires at least: 6.0
 * Requires PHP:      7.4
 * WC requires at least: 6.5
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

define( 'TARAZ_WC_VERSION', '1.0.0' );
define( 'TARAZ_WC_PLUGIN_DIR', plugin_dir_path( __FILE__ ) );
define( 'TARAZ_WC_PLUGIN_URL', plugin_dir_url( __FILE__ ) );

// Declare WooCommerce HPOS (High-Performance Order Storage) compatibility.
add_action( 'before_woocommerce_init', function () {
	if ( class_exists( '\Automattic\WooCommerce\Utilities\FeaturesUtil' ) ) {
		\Automattic\WooCommerce\Utilities\FeaturesUtil::declare_compatibility( 'custom_order_tables', __FILE__, true );
	}
} );

function taraz_wc_can_manage() {
	return current_user_can( 'manage_woocommerce' ) || current_user_can( 'manage_options' );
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
	if ( ! taraz_wc_can_manage() ) {
		return;
	}
	add_menu_page(
		'تراز — مدیریت و گزارش‌های فروش',
		'تراز (گزارش‌ها)',
		'manage_woocommerce',
		'taraz-wc-manager',
		'taraz_wc_render_admin_page',
		'dashicons-chart-bar',
		56
	);
} );

// Notice if WooCommerce is inactive.
add_action( 'admin_notices', function () {
	if ( ! class_exists( 'WooCommerce' ) && taraz_wc_can_manage() ) {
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
	if ( ! taraz_wc_can_manage() ) {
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

	$assets_url = TARAZ_WC_PLUGIN_URL . 'assets/';
	$config     = array(
		'restUrl'   => rest_url( 'taraz/v1/' ),
		'nonce'     => wp_create_nonce( 'wp_rest' ),
		'siteUrl'   => home_url( '/' ),
		'storeName' => get_bloginfo( 'name' ) ?: 'فروشگاه من',
		'currency'  => function_exists( 'get_woocommerce_currency' ) ? get_woocommerce_currency() : 'IRT',
		'version'   => TARAZ_WC_VERSION,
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

function taraz_wc_render_admin_page() {
	if ( ! taraz_wc_can_manage() ) {
		wp_die( 'شما دسترسی لازم برای مشاهده این صفحه را ندارید.', 403 );
	}

	if ( ! class_exists( 'WooCommerce' ) ) {
		echo '<div class="wrap"><h1>تراز</h1><p>لطفاً ابتدا افزونه ووکامرس را نصب و فعال کنید.</p></div>';
		return;
	}

	$embed_url = admin_url( 'admin.php?page=taraz-wc-manager&taraz_embed=1' );
	?>
	<style>
		#wpcontent { padding-left: 0 !important; padding-right: 0 !important; }
		#wpbody-content { padding-bottom: 0 !important; }
		.taraz-admin-toolbar {
			display: flex;
			align-items: center;
			justify-content: space-between;
			padding: 8px 16px;
			background: #ffffff;
			border-bottom: 1px solid #e2e8f0;
			font-family: inherit;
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
		<span style="font-weight: 600; color: #0f172a;">تراز — داشبورد مدیریت و گزارش‌های فروش</span>
		<a class="button button-secondary" href="<?php echo esc_url( $embed_url ); ?>" target="_blank" rel="noopener noreferrer">
			باز کردن تمام‌صفحه
		</a>
	</div>
	<iframe
		class="taraz-admin-frame"
		src="<?php echo esc_url( $embed_url ); ?>"
		title="تراز — مدیریت سفارش‌ها و گزارش‌های ووکامرس"
		loading="eager"
	></iframe>
	<?php
}

// Register authenticated REST API routes under /wp-json/taraz/v1/
add_action( 'rest_api_init', function () {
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
} );

function taraz_wc_map_product( WC_Product $product ) {
	$image_id  = $product->get_image_id();
	$image_url = $image_id ? wp_get_attachment_image_url( $image_id, 'thumbnail' ) : '';
	$cat_names = wp_get_post_terms( $product->get_id(), 'product_cat', array( 'fields' => 'names' ) );
	$category  = ( ! is_wp_error( $cat_names ) && ! empty( $cat_names ) ) ? (string) $cat_names[0] : 'عمومی';

	$raw_stock = $product->get_stock_quantity();
	if ( $raw_stock === null ) {
		$stock_qty = $product->get_stock_status() === 'outofstock' ? 0 : 25;
	} else {
		$stock_qty = max( 0, (int) $raw_stock );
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
		$pid   = (int) $item->get_product_id();
		$qty   = max( 1, (int) $item->get_quantity() );
		$total = (float) $item->get_total();
		$items[] = array(
			'productId' => $pid,
			'name'      => (string) $item->get_name(),
			'category'  => isset( $category_map[ $pid ] ) ? $category_map[ $pid ] : 'فروشگاه',
			'quantity'  => $qty,
			'price'     => $qty > 0 ? round( $total / $qty ) : 0,
			'total'     => $total,
		);
	}

	$notes = array();
	if ( function_exists( 'wc_get_order_notes' ) ) {
		$raw_notes = wc_get_order_notes(
			array(
				'order_id' => $order->get_id(),
				'limit'    => 10,
			)
		);
		foreach ( $raw_notes as $note ) {
			$notes[] = array(
				'id'           => 'wc-note-' . absint( $note->id ),
				'text'         => wp_strip_all_tags( (string) $note->content ),
				'createdAt'    => $note->date_created ? $note->date_created->date( 'c' ) : gmdate( 'c' ),
				'customerNote' => (bool) $note->customer_note,
			);
		}
	}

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
		'notes'              => $notes,
	);
}

function taraz_wc_rest_sync( WP_REST_Request $request ) {
	if ( ! class_exists( 'WooCommerce' ) ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'ووکامرس فعال نیست.' ), 400 );
	}

	$per_page = absint( $request->get_param( 'per_page' ) );
	if ( $per_page === 1 ) {
		return rest_ensure_response(
			array(
				'ok'       => true,
				'syncedAt' => gmdate( 'c' ),
			)
		);
	}

	$raw_products = wc_get_products(
		array(
			'status'  => 'publish',
			'limit'   => 200,
			'orderby' => 'date',
			'order'   => 'DESC',
		)
	);

	$products     = array();
	$category_map = array();
	foreach ( $raw_products as $product ) {
		if ( ! $product instanceof WC_Product ) {
			continue;
		}
		$mapped                                 = taraz_wc_map_product( $product );
		$products[]                             = $mapped;
		$category_map[ $mapped['id'] ]          = $mapped['category'];
	}

	$ninety_days_ago = gmdate( 'Y-m-d H:i:s', time() - ( 90 * DAY_IN_SECONDS ) );
	$raw_orders      = wc_get_orders(
		array(
			'limit'        => 150,
			'orderby'      => 'date',
			'order'        => 'DESC',
			'date_created' => '>=' . $ninety_days_ago,
		)
	);

	$orders = array();
	foreach ( $raw_orders as $order ) {
		if ( ! $order instanceof WC_Order ) {
			continue;
		}
		$orders[] = taraz_wc_map_order( $order, $category_map );
	}

	return rest_ensure_response(
		array(
			'ok'            => true,
			'syncedAt'      => gmdate( 'c' ),
			'storeCurrency' => function_exists( 'get_woocommerce_currency' ) ? get_woocommerce_currency() : 'IRT',
			'orders'        => $orders,
			'products'      => $products,
		)
	);
}

function taraz_wc_rest_update_order( WP_REST_Request $request ) {
	if ( ! class_exists( 'WooCommerce' ) ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'ووکامرس فعال نیست.' ), 400 );
	}

	$order_id = absint( $request->get_param( 'orderId' ) );
	if ( $order_id <= 0 ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'شناسه سفارش نامعتبر است.' ), 400 );
	}

	$order = wc_get_order( $order_id );
	if ( ! $order instanceof WC_Order ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'سفارش یافت نشد.' ), 404 );
	}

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

	return rest_ensure_response(
		array(
			'ok'      => true,
			'orderId' => $order_id,
			'status'  => $status !== '' ? $status : null,
		)
	);
}

function taraz_wc_rest_update_product( WP_REST_Request $request ) {
	if ( ! class_exists( 'WooCommerce' ) ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'ووکامرس فعال نیست.' ), 400 );
	}

	$product_id     = absint( $request->get_param( 'productId' ) );
	$stock_quantity = $request->get_param( 'stockQuantity' );
	$price          = $request->get_param( 'price' );

	if ( $product_id <= 0 ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'شناسه محصول نامعتبر است.' ), 400 );
	}

	$product = wc_get_product( $product_id );
	if ( ! $product instanceof WC_Product ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'محصول یافت نشد.' ), 404 );
	}

	if ( ! is_numeric( $stock_quantity ) || (int) $stock_quantity < 0 || (int) $stock_quantity > 1000000 ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'تعداد موجودی باید یک عدد صحیح غیرمنفی باشد.' ), 400 );
	}

	$qty = (int) $stock_quantity;
	$product->set_manage_stock( true );
	$product->set_stock_quantity( $qty );
	$product->set_stock_status( $qty > 0 ? 'instock' : 'outofstock' );

	if ( $price !== null ) {
		if ( ! is_numeric( $price ) || (float) $price < 0 ) {
			return new WP_REST_Response( array( 'ok' => false, 'error' => 'قیمت وارد شده نامعتبر است.' ), 400 );
		}
		$clean_price = (string) round( (float) $price );
		$product->set_regular_price( $clean_price );
		$product->set_price( $clean_price );
	}

	$product->save();

	return rest_ensure_response(
		array(
			'ok'            => true,
			'productId'     => $product_id,
			'stockQuantity' => $qty,
			'price'         => $price !== null ? round( (float) $price ) : null,
		)
	);
}
