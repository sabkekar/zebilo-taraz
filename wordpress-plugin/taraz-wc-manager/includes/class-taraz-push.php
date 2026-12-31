<?php
/**
 * Admin new-order push notification bridge for Taraz Manager Android app (ir.zabilo.manager).
 * Reuses the companion zabilo-push-notifications plugin (Zabilo_Push_FCM + zabilo_push_devices)
 * without mutating WooCommerce order status, stock, or customer emails.
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

define( 'TARAZ_ADMIN_PUSH_TOPIC', 'zabilo_admin_orders' );

function taraz_admin_push_hooks_init() {
	if ( ! class_exists( 'WooCommerce' ) ) {
		return;
	}
	add_action( 'woocommerce_checkout_order_processed', 'taraz_push_notify_admin_new_order', 20, 1 );
	add_action( 'woocommerce_store_api_checkout_order_processed', 'taraz_push_notify_admin_new_order', 20, 1 );
	add_action( 'woocommerce_payment_complete', 'taraz_push_notify_admin_new_order', 20, 1 );
	add_action( 'woocommerce_order_status_processing', 'taraz_push_notify_admin_new_order', 20, 1 );
	add_action( 'woocommerce_order_status_on-hold', 'taraz_push_notify_admin_new_order', 20, 1 );
}
add_action( 'plugins_loaded', 'taraz_admin_push_hooks_init', 25 );

/**
 * Send an FCM notification to active Taraz manager devices (topic = zabilo_admin_orders).
 *
 * @param WC_Order|int $order_or_id WooCommerce order object or ID.
 */
function taraz_push_notify_admin_new_order( $order_or_id ) {
	static $sent_in_request = array();

	$order_id = is_object( $order_or_id ) && method_exists( $order_or_id, 'get_id' )
		? (int) $order_or_id->get_id()
		: absint( $order_or_id );

	if ( $order_id <= 0 || isset( $sent_in_request[ $order_id ] ) || ! function_exists( 'wc_get_order' ) ) {
		return;
	}

	if ( ! class_exists( 'Zabilo_Push_FCM' ) || ! method_exists( 'Zabilo_Push_FCM', 'send' ) ) {
		return;
	}

	$order = wc_get_order( $order_id );
	if ( ! $order instanceof WC_Order ) {
		return;
	}

	// Prevent duplicate notifications (shared meta key with standalone snippet).
	if ( $order->get_meta( '_taraz_admin_push_sent' ) ) {
		return;
	}

	// Avoid empty draft orders before line items/totals are saved.
	if ( (float) $order->get_total() <= 0 && (int) $order->get_item_count() <= 0 ) {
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
			TARAZ_ADMIN_PUSH_TOPIC
		)
	);
	if ( empty( $tokens ) || ! is_array( $tokens ) ) {
		return;
	}

	$sent_in_request[ $order_id ] = true;

	$customer_name = trim( $order->get_billing_first_name() . ' ' . $order->get_billing_last_name() );
	$currency      = function_exists( 'get_woocommerce_currency_symbol' )
		? wp_strip_all_tags( get_woocommerce_currency_symbol( $order->get_currency() ) )
		: (string) $order->get_currency();
	$total_text    = number_format_i18n( (float) $order->get_total() ) . ' ' . $currency;
	$city          = trim( (string) $order->get_billing_city() );

	$title = sprintf( 'سفارش جدید #%s', $order->get_order_number() );
	$body  = sprintf(
		'%s — مبلغ: %s%s',
		$customer_name !== '' ? $customer_name : 'مشتری مهمان',
		$total_text,
		$city !== '' ? ' (' . $city . ')' : ''
	);

	$sent_count = 0;
	foreach ( array_unique( $tokens ) as $token ) {
		$clean_token = is_string( $token ) ? trim( $token ) : '';
		if ( $clean_token === '' ) {
			continue;
		}
		try {
			$res = Zabilo_Push_FCM::send(
				array(
					'title'        => $title,
					'body'         => $body,
					'target_type'  => 'token',
					'target_value' => $clean_token,
					'data'         => array(
						'type'      => 'new_order',
						'target_id' => (string) $order_id,
						'url'       => '/?order=' . $order_id,
					),
				)
			);
			if ( is_array( $res ) && ! empty( $res['sent'] ) ) {
				$sent_count += (int) $res['sent'];
			}
		} catch ( Throwable $e ) {
			// Keep checkout flow completely unaffected by push failures.
			unset( $e );
		}
	}

	if ( $sent_count > 0 ) {
		$order->update_meta_data( '_taraz_admin_push_sent', current_time( 'mysql' ) );
		$order->save_meta_data();
	}
}
