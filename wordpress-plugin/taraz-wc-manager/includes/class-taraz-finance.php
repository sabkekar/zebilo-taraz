<?php
/**
 * Stage 3 — Financial Management & True Profit Calculation for Taraz (تراز).
 *
 * Uses existing tables:
 * - taraz_expenses (with additive Stage 3 columns: reference_code, deleted_at, updated_by, version)
 * - taraz_misc_income (with additive Stage 3 columns: reference_code, deleted_at, updated_by, version)
 * - taraz_order_item_costs
 * - taraz_order_ops (optional packaging_cost, shipping_cost, extra_cost)
 * - taraz_audit_logs
 * - taraz_idempotency
 *
 * Fully compatible with WordPress 6.0+ / PHP 7.4+ / WooCommerce HPOS.
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

function taraz_finance_expense_categories() {
	return array(
		'inventory_purchase' => 'خرید کالا',
		'shipping'           => 'هزینه حمل‌ونقل',
		'packaging'          => 'بسته‌بندی',
		'advertising'        => 'تبلیغات',
		'payroll'            => 'حقوق و دستمزد',
		'operating'          => 'هزینه‌های جاری',
		'other'              => 'سایر هزینه‌ها',
	);
}

function taraz_finance_misc_income_categories() {
	return array(
		'side_income'  => 'درآمد جانبی',
		'misc_receipt' => 'دریافت متفرقه',
		'adjustment'   => 'اصلاح حساب',
	);
}

function taraz_finance_store_currency() {
	if ( function_exists( 'get_woocommerce_currency' ) ) {
		$code = strtoupper( (string) get_woocommerce_currency() );
		return $code === 'IRR' ? 'IRR' : 'IRT';
	}
	return 'IRT';
}

function taraz_finance_valid_date( $raw ) {
	$str = trim( (string) $raw );
	if ( ! preg_match( '/^\d{4}-\d{2}-\d{2}$/', $str ) ) {
		return '';
	}
	$parts = explode( '-', $str );
	return checkdate( (int) $parts[1], (int) $parts[2], (int) $parts[0] ) ? $str : '';
}

function taraz_finance_sanitize_amount( $raw ) {
	if ( $raw === null || $raw === '' ) {
		return null;
	}
	$val = is_numeric( $raw ) ? (float) $raw : NAN;
	if ( ! is_finite( $val ) || $val < 0 ) {
		return null;
	}
	return round( $val, 2 );
}

function taraz_finance_user_display_name( $user_id ) {
	$uid = absint( $user_id );
	if ( $uid <= 0 ) {
		return 'سیستم';
	}
	$user = get_userdata( $uid );
	if ( $user instanceof WP_User ) {
		return (string) ( $user->display_name ?: $user->user_login );
	}
	return 'کاربر #' . $uid;
}

function taraz_finance_get_idempotency_key( WP_REST_Request $request ) {
	$raw = (string) $request->get_header( 'x-idempotency-key' );
	if ( $raw === '' ) {
		$body = $request->get_json_params();
		if ( is_array( $body ) && isset( $body['clientRequestId'] ) ) {
			$raw = (string) $body['clientRequestId'];
		}
	}
	$clean = preg_replace( '/[^a-zA-Z0-9_\-:.]/', '', trim( $raw ) );
	return strlen( $clean ) >= 8 ? substr( $clean, 0, 100 ) : '';
}

function taraz_finance_idempotency_replay_or_reserve( $key, $endpoint, $user_id, $payload ) {
	if ( $key === '' ) {
		return array( 'action' => 'proceed', 'hash' => '' );
	}
	$hash = taraz_idempotency_hash( $endpoint, $payload );
	$res  = taraz_idempotency_acquire( $key, $endpoint, $user_id, $hash );
	if ( $res['status'] === 'replay' ) {
		return array(
			'action'   => 'response',
			'response' => new WP_REST_Response( $res['response'], (int) ( $res['http_status'] ?? 200 ) ),
		);
	}
	if ( $res['status'] === 'conflict' ) {
		return array(
			'action'   => 'response',
			'response' => new WP_REST_Response(
				array(
					'ok'    => false,
					'code'  => 'idempotency_key_conflict',
					'error' => 'کلید یکتایی قبلاً با اطلاعات متفاوت استفاده شده است.',
				),
				409
			),
		);
	}
	if ( $res['status'] === 'in_progress' ) {
		$resp = new WP_REST_Response(
			array(
				'ok'    => false,
				'code'  => 'request_in_progress',
				'error' => 'درخواست مشابهی در حال پردازش است. چند لحظه دیگر تلاش کنید.',
			),
			409
		);
		$resp->header( 'Retry-After', '2' );
		return array( 'action' => 'response', 'response' => $resp );
	}
	return array( 'action' => 'proceed', 'hash' => $hash );
}

function taraz_finance_format_expense_row( array $row ) {
	return array(
		'id'            => (int) $row['id'],
		'title'         => (string) $row['title'],
		'amount'        => round( (float) $row['amount'], 2 ),
		'currency'      => strtoupper( (string) ( $row['currency'] ?? 'IRT' ) ) === 'IRR' ? 'IRR' : 'IRT',
		'expenseDate'   => (string) $row['expense_date'],
		'category'      => (string) $row['category'],
		'orderId'       => isset( $row['order_id'] ) && $row['order_id'] !== null ? (int) $row['order_id'] : null,
		'referenceCode' => isset( $row['reference_code'] ) && $row['reference_code'] !== null ? (string) $row['reference_code'] : '',
		'notes'         => isset( $row['notes'] ) && $row['notes'] !== null ? (string) $row['notes'] : '',
		'version'       => isset( $row['version'] ) ? max( 1, (int) $row['version'] ) : 1,
		'createdBy'     => (int) ( $row['created_by'] ?? 0 ),
		'createdByName' => taraz_finance_user_display_name( $row['created_by'] ?? 0 ),
		'updatedBy'     => isset( $row['updated_by'] ) && $row['updated_by'] !== null ? (int) $row['updated_by'] : null,
		'deletedAt'     => ! empty( $row['deleted_at'] ) ? (string) $row['deleted_at'] : null,
		'createdAt'     => (string) $row['created_at'],
		'updatedAt'     => (string) $row['updated_at'],
	);
}

function taraz_finance_format_income_row( array $row ) {
	return array(
		'id'            => (int) $row['id'],
		'title'         => (string) $row['title'],
		'amount'        => round( (float) $row['amount'], 2 ),
		'currency'      => strtoupper( (string) ( $row['currency'] ?? 'IRT' ) ) === 'IRR' ? 'IRR' : 'IRT',
		'incomeDate'    => (string) $row['income_date'],
		'category'      => (string) $row['category'],
		'referenceCode' => isset( $row['reference_code'] ) && $row['reference_code'] !== null ? (string) $row['reference_code'] : '',
		'notes'         => isset( $row['notes'] ) && $row['notes'] !== null ? (string) $row['notes'] : '',
		'version'       => isset( $row['version'] ) ? max( 1, (int) $row['version'] ) : 1,
		'createdBy'     => (int) ( $row['created_by'] ?? 0 ),
		'createdByName' => taraz_finance_user_display_name( $row['created_by'] ?? 0 ),
		'updatedBy'     => isset( $row['updated_by'] ) && $row['updated_by'] !== null ? (int) $row['updated_by'] : null,
		'deletedAt'     => ! empty( $row['deleted_at'] ) ? (string) $row['deleted_at'] : null,
		'createdAt'     => (string) $row['created_at'],
		'updatedAt'     => (string) $row['updated_at'],
	);
}

function taraz_finance_fetch_history( $entity_type, $entity_id, $limit = 40 ) {
	global $wpdb;
	$table = taraz_table( 'audit_logs' );
	$rows  = $wpdb->get_results(
		$wpdb->prepare(
			"SELECT id, event_type, severity, actor_user_id, entity_type, entity_id, message, context_json, created_at
			 FROM {$table}
			 WHERE entity_type = %s AND entity_id = %s
			 ORDER BY created_at DESC, id DESC
			 LIMIT %d", // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
			sanitize_key( $entity_type ),
			(string) absint( $entity_id ),
			max( 1, min( 100, (int) $limit ) )
		),
		ARRAY_A
	);
	$out = array();
	foreach ( is_array( $rows ) ? $rows : array() as $row ) {
		$ctx   = ! empty( $row['context_json'] ) ? json_decode( (string) $row['context_json'], true ) : null;
		$out[] = array(
			'id'         => (int) $row['id'],
			'eventType'  => (string) $row['event_type'],
			'severity'   => (string) $row['severity'],
			'actorId'    => (int) $row['actor_user_id'],
			'actorName'  => taraz_finance_user_display_name( $row['actor_user_id'] ),
			'entityType' => (string) $row['entity_type'],
			'entityId'   => (string) $row['entity_id'],
			'message'    => (string) $row['message'],
			'context'    => is_array( $ctx ) ? $ctx : null,
			'createdAt'  => (string) $row['created_at'],
		);
	}
	return $out;
}

/**
 * Compute authoritative HPOS-compatible revenue/COGS/profit summary for a date range.
 */
function taraz_finance_compute_period_summary( $date_from, $date_to, $is_owner = false ) {
	global $wpdb;
	$t_expenses    = taraz_table( 'expenses' );
	$t_misc_income = taraz_table( 'misc_income' );
	$t_item_costs  = taraz_table( 'order_item_costs' );
	$t_order_ops   = taraz_table( 'order_ops' );

	// 1) Expenses in range (active only). Managers cannot view payroll records.
	$expense_where = 'deleted_at IS NULL AND expense_date >= %s AND expense_date <= %s';
	$expense_args  = array( $date_from, $date_to );
	if ( ! $is_owner ) {
		$expense_where .= " AND category <> 'payroll'";
	}
	$expense_rows = $wpdb->get_results(
		$wpdb->prepare(
			"SELECT id, category, amount, order_id, expense_date FROM {$t_expenses} WHERE {$expense_where}", // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
			...$expense_args
		),
		ARRAY_A
	);

	$total_expenses             = 0.0;
	$inventory_purchase_total   = 0.0;
	$non_inventory_expenses     = 0.0;
	$expenses_by_category       = array();
	$linked_expenses_by_order   = array();

	foreach ( is_array( $expense_rows ) ? $expense_rows : array() as $row ) {
		$amt = (float) $row['amount'];
		$cat = (string) $row['category'];
		$total_expenses += $amt;
		if ( $cat === 'inventory_purchase' ) {
			$inventory_purchase_total += $amt;
		} else {
			$non_inventory_expenses += $amt;
		}
		$expenses_by_category[ $cat ] = ( $expenses_by_category[ $cat ] ?? 0.0 ) + $amt;
		if ( ! empty( $row['order_id'] ) ) {
			$oid = (int) $row['order_id'];
			$linked_expenses_by_order[ $oid ] = ( $linked_expenses_by_order[ $oid ] ?? 0.0 ) + $amt;
		}
	}

	// 2) Misc income in range (kept strictly separate from WooCommerce netSales).
	$income_rows = $wpdb->get_results(
		$wpdb->prepare(
			"SELECT id, category, amount, income_date FROM {$t_misc_income} WHERE deleted_at IS NULL AND income_date >= %s AND income_date <= %s", // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
			$date_from,
			$date_to
		),
		ARRAY_A
	);
	$misc_income_total = 0.0;
	foreach ( is_array( $income_rows ) ? $income_rows : array() as $row ) {
		$misc_income_total += (float) $row['amount'];
	}

	// 3) HPOS-safe WooCommerce order query in store timezone.
	$tz        = taraz_store_timezone();
	$start_dt  = new DateTimeImmutable( $date_from . ' 00:00:00', $tz );
	$end_dt    = new DateTimeImmutable( $date_to . ' 23:59:59', $tz );
	$start_utc = $start_dt->setTimezone( new DateTimeZone( 'UTC' ) )->getTimestamp();
	$end_utc   = $end_dt->setTimezone( new DateTimeZone( 'UTC' ) )->getTimestamp();

	$orders = array();
	if ( class_exists( 'WooCommerce' ) && function_exists( 'wc_get_orders' ) ) {
		$orders = wc_get_orders(
			array(
				'limit'        => -1,
				'status'       => array( 'processing', 'on-hold', 'completed' ),
				'date_created' => $start_utc . '...' . $end_utc,
				'return'       => 'objects',
			)
		);
	}

	$order_ids = array();
	foreach ( $orders as $order ) {
		if ( is_object( $order ) && method_exists( $order, 'get_id' ) ) {
			$order_ids[] = (int) $order->get_id();
		}
	}

	// 4) Batch load item costs & order_ops extra costs for these orders (no N+1 queries).
	$cost_by_order_item = array();
	$cost_by_order_prod = array();
	$ops_extra_by_order = array();

	if ( ! empty( $order_ids ) ) {
		$placeholders = implode( ', ', array_fill( 0, count( $order_ids ), '%d' ) );
		$cost_rows    = $wpdb->get_results(
			$wpdb->prepare(
				"SELECT order_id, order_item_id, product_id, unit_purchase_cost FROM {$t_item_costs} WHERE order_id IN ({$placeholders})", // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
				...$order_ids
			),
			ARRAY_A
		);
		foreach ( is_array( $cost_rows ) ? $cost_rows : array() as $cr ) {
			if ( $cr['unit_purchase_cost'] === null ) {
				continue;
			}
			$oid = (int) $cr['order_id'];
			$val = (float) $cr['unit_purchase_cost'];
			if ( ! empty( $cr['order_item_id'] ) ) {
				$cost_by_order_item[ $oid . ':' . (int) $cr['order_item_id'] ] = $val;
			}
			$cost_by_order_prod[ $oid . ':' . (int) $cr['product_id'] ] = $val;
		}

		$ops_rows = $wpdb->get_results(
			$wpdb->prepare(
				"SELECT order_id, packaging_cost, shipping_cost, extra_cost FROM {$t_order_ops} WHERE order_id IN ({$placeholders})", // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
				...$order_ids
			),
			ARRAY_A
		);
		foreach ( is_array( $ops_rows ) ? $ops_rows : array() as $or ) {
			$oid                        = (int) $or['order_id'];
			$ops_extra_by_order[ $oid ] = (float) ( $or['packaging_cost'] ?? 0 ) + (float) ( $or['shipping_cost'] ?? 0 ) + (float) ( $or['extra_cost'] ?? 0 );
		}
	}

	$gross_sales               = 0.0;
	$net_sales                 = 0.0;
	$product_sales_ex_shipping = 0.0;
	$discount_total            = 0.0;
	$shipping_total            = 0.0;
	$refunded_total            = 0.0;
	$known_cogs_total          = 0.0;
	$costed_net_sales          = 0.0;
	$costed_product_sales      = 0.0;
	$costed_cogs_total         = 0.0;
	$ops_extra_total           = 0.0;
	$order_count               = 0;
	$cogs_complete_count       = 0;

	foreach ( $orders as $order ) {
		if ( ! is_object( $order ) || ! method_exists( $order, 'get_total' ) ) {
			continue;
		}
		$oid      = (int) $order->get_id();
		$total    = (float) $order->get_total();
		$discount = (float) $order->get_discount_total();
		$shipping = (float) $order->get_shipping_total();
		$refunded = (float) $order->get_total_refunded();
		$net      = max( 0.0, $total - $refunded );
		$prod_net = max( 0.0, $total - $shipping - $refunded );

		$order_count++;
		$gross_sales               += $total;
		$net_sales                 += $net;
		$product_sales_ex_shipping += $prod_net;
		$discount_total            += $discount;
		$shipping_total            += $shipping;
		$refunded_total            += $refunded;
		$ops_extra_total           += ( $ops_extra_by_order[ $oid ] ?? 0.0 );

		$items          = $order->get_items();
		$order_cogs     = 0.0;
		$order_complete = count( $items ) > 0;
		foreach ( $items as $item_id => $item ) {
			$pid = (int) $item->get_product_id();
			$qty = max( 0, (int) $item->get_quantity() );
			$unit_cost = null;
			if ( array_key_exists( $oid . ':' . (int) $item_id, $cost_by_order_item ) ) {
				$unit_cost = $cost_by_order_item[ $oid . ':' . (int) $item_id ];
			} elseif ( array_key_exists( $oid . ':' . $pid, $cost_by_order_prod ) ) {
				$unit_cost = $cost_by_order_prod[ $oid . ':' . $pid ];
			}
			if ( $unit_cost === null ) {
				$order_complete = false;
			} else {
				$order_cogs += $unit_cost * $qty;
			}
		}

		$known_cogs_total += $order_cogs;
		if ( $order_complete ) {
			$cogs_complete_count++;
			$costed_net_sales     += $net;
			$costed_product_sales += $prod_net;
			$costed_cogs_total    += $order_cogs;
		}
	}

	$is_profit_complete = ( $order_count === 0 ) || ( $cogs_complete_count === $order_count );
	$cogs_coverage_pct  = $order_count > 0 ? round( ( $cogs_complete_count / $order_count ) * 100, 1 ) : 100.0;
	$avg_order_value    = $order_count > 0 ? round( $net_sales / $order_count, 2 ) : 0.0;

	$gross_profit     = $is_profit_complete ? round( $product_sales_ex_shipping - $known_cogs_total, 2 ) : null;
	$est_gross_profit = $cogs_complete_count > 0 ? round( $costed_product_sales - $costed_cogs_total, 2 ) : null;
	$net_profit_base  = ( $is_profit_complete ? $net_sales : $costed_net_sales ) - ( $is_profit_complete ? $known_cogs_total : $costed_cogs_total );
	$est_net_profit   = ( $order_count === 0 || $cogs_complete_count > 0 )
		? round( $net_profit_base - $non_inventory_expenses - $ops_extra_total + $misc_income_total, 2 )
		: null;

	return array(
		'dateFrom'                 => $date_from,
		'dateTo'                   => $date_to,
		'grossSales'               => round( $gross_sales, 2 ),
		'netSales'                 => round( $net_sales, 2 ),
		'productSalesExShipping'   => round( $product_sales_ex_shipping, 2 ),
		'discountTotal'            => round( $discount_total, 2 ),
		'shippingTotal'            => round( $shipping_total, 2 ),
		'refundedTotal'            => round( $refunded_total, 2 ),
		'miscIncomeTotal'          => round( $misc_income_total, 2 ),
		'totalExpenses'            => round( $total_expenses, 2 ),
		'inventoryPurchaseTotal'   => round( $inventory_purchase_total, 2 ),
		'nonInventoryExpenses'     => round( $non_inventory_expenses, 2 ),
		'opsExtraCostsTotal'       => round( $ops_extra_total, 2 ),
		'cogsTotal'                => round( $known_cogs_total, 2 ),
		'orderCount'               => $order_count,
		'cogsCompleteOrderCount'   => $cogs_complete_count,
		'cogsCoveragePct'          => $cogs_coverage_pct,
		'isProfitComplete'         => $is_profit_complete,
		'avgOrderValue'            => $avg_order_value,
		'grossProfit'              => $gross_profit,
		'estimatedGrossProfit'     => $est_gross_profit,
		'estimatedNetProfit'       => $est_net_profit,
		'expensesByCategory'       => $expenses_by_category,
	);
}

function taraz_finance_register_routes() {
	register_rest_route(
		'taraz/v1',
		'/finance/summary',
		array(
			'methods'             => WP_REST_Server::READABLE,
			'permission_callback' => 'taraz_wc_can_manage',
			'callback'            => 'taraz_finance_rest_summary',
		)
	);

	register_rest_route(
		'taraz/v1',
		'/finance/expenses',
		array(
			array(
				'methods'             => WP_REST_Server::READABLE,
				'permission_callback' => 'taraz_wc_can_manage',
				'callback'            => 'taraz_finance_rest_list_expenses',
			),
			array(
				'methods'             => WP_REST_Server::CREATABLE,
				'permission_callback' => 'taraz_wc_can_manage',
				'callback'            => 'taraz_finance_rest_create_expense',
			),
		)
	);

	register_rest_route(
		'taraz/v1',
		'/finance/expenses/(?P<id>\d+)',
		array(
			'methods'             => WP_REST_Server::CREATABLE,
			'permission_callback' => 'taraz_wc_can_manage',
			'callback'            => 'taraz_finance_rest_update_expense',
		)
	);

	register_rest_route(
		'taraz/v1',
		'/finance/expenses/(?P<id>\d+)/delete',
		array(
			'methods'             => WP_REST_Server::CREATABLE,
			'permission_callback' => 'taraz_wc_can_manage',
			'callback'            => 'taraz_finance_rest_delete_expense',
		)
	);

	register_rest_route(
		'taraz/v1',
		'/finance/expenses/(?P<id>\d+)/restore',
		array(
			'methods'             => WP_REST_Server::CREATABLE,
			'permission_callback' => 'taraz_wc_can_manage',
			'callback'            => 'taraz_finance_rest_restore_expense',
		)
	);

	register_rest_route(
		'taraz/v1',
		'/finance/expenses/(?P<id>\d+)/history',
		array(
			'methods'             => WP_REST_Server::READABLE,
			'permission_callback' => 'taraz_wc_can_manage',
			'callback'            => 'taraz_finance_rest_expense_history',
		)
	);

	register_rest_route(
		'taraz/v1',
		'/finance/misc-income',
		array(
			array(
				'methods'             => WP_REST_Server::READABLE,
				'permission_callback' => 'taraz_wc_can_manage',
				'callback'            => 'taraz_finance_rest_list_misc_income',
			),
			array(
				'methods'             => WP_REST_Server::CREATABLE,
				'permission_callback' => 'taraz_wc_can_manage',
				'callback'            => 'taraz_finance_rest_create_misc_income',
			),
		)
	);

	register_rest_route(
		'taraz/v1',
		'/finance/misc-income/(?P<id>\d+)',
		array(
			'methods'             => WP_REST_Server::CREATABLE,
			'permission_callback' => 'taraz_wc_can_manage',
			'callback'            => 'taraz_finance_rest_update_misc_income',
		)
	);

	register_rest_route(
		'taraz/v1',
		'/finance/misc-income/(?P<id>\d+)/delete',
		array(
			'methods'             => WP_REST_Server::CREATABLE,
			'permission_callback' => 'taraz_wc_can_manage',
			'callback'            => 'taraz_finance_rest_delete_misc_income',
		)
	);

	register_rest_route(
		'taraz/v1',
		'/finance/misc-income/(?P<id>\d+)/restore',
		array(
			'methods'             => WP_REST_Server::CREATABLE,
			'permission_callback' => 'taraz_wc_can_manage',
			'callback'            => 'taraz_finance_rest_restore_misc_income',
		)
	);

	register_rest_route(
		'taraz/v1',
		'/finance/misc-income/(?P<id>\d+)/history',
		array(
			'methods'             => WP_REST_Server::READABLE,
			'permission_callback' => 'taraz_wc_can_manage',
			'callback'            => 'taraz_finance_rest_misc_income_history',
		)
	);

	register_rest_route(
		'taraz/v1',
		'/finance/item-costs',
		array(
			'methods'             => WP_REST_Server::READABLE,
			'permission_callback' => 'taraz_wc_can_manage',
			'callback'            => 'taraz_finance_rest_batch_item_costs',
		)
	);

	register_rest_route(
		'taraz/v1',
		'/finance/orders/(?P<order_id>\d+)/costs',
		array(
			array(
				'methods'             => WP_REST_Server::READABLE,
				'permission_callback' => 'taraz_wc_can_manage',
				'callback'            => 'taraz_finance_rest_get_order_costs',
			),
			array(
				'methods'             => WP_REST_Server::CREATABLE,
				'permission_callback' => 'taraz_wc_can_manage',
				'callback'            => 'taraz_finance_rest_save_order_costs',
			),
		)
	);
}
add_action( 'rest_api_init', 'taraz_finance_register_routes' );

function taraz_finance_rest_summary( WP_REST_Request $request ) {
	$today     = taraz_store_today();
	$date_from = taraz_finance_valid_date( $request->get_param( 'date_from' ) );
	$date_to   = taraz_finance_valid_date( $request->get_param( 'date_to' ) );

	if ( $date_from === '' || $date_to === '' ) {
		$dt_to     = new DateTimeImmutable( $today, taraz_store_timezone() );
		$date_to   = $dt_to->format( 'Y-m-d' );
		$date_from = $dt_to->modify( '-29 days' )->format( 'Y-m-d' );
	}
	if ( $date_from > $date_to ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'تاریخ شروع نمی‌تواند بعد از تاریخ پایان باشد.' ), 400 );
	}

	$tz      = taraz_store_timezone();
	$d_from  = new DateTimeImmutable( $date_from, $tz );
	$d_to    = new DateTimeImmutable( $date_to, $tz );
	$days    = max( 1, (int) $d_from->diff( $d_to )->days + 1 );
	$p_to    = $d_from->modify( '-1 day' );
	$p_from  = $p_to->modify( '-' . ( $days - 1 ) . ' days' );
	$is_own  = taraz_current_user_is_owner();

	$current  = taraz_finance_compute_period_summary( $date_from, $date_to, $is_own );
	$previous = taraz_finance_compute_period_summary( $p_from->format( 'Y-m-d' ), $p_to->format( 'Y-m-d' ), $is_own );

	return new WP_REST_Response(
		array(
			'ok'            => true,
			'currency'      => taraz_finance_store_currency(),
			'storeTimezone' => taraz_store_timezone_string(),
			'currentRole'   => taraz_user_role(),
			'current'       => $current,
			'previous'      => $previous,
		),
		200
	);
}

function taraz_finance_rest_list_expenses( WP_REST_Request $request ) {
	global $wpdb;
	$t_expenses      = taraz_table( 'expenses' );
	$is_owner        = taraz_current_user_is_owner();
	$include_deleted = $is_owner && ( (string) $request->get_param( 'include_deleted' ) === '1' );
	$date_from       = taraz_finance_valid_date( $request->get_param( 'date_from' ) );
	$date_to         = taraz_finance_valid_date( $request->get_param( 'date_to' ) );
	$category        = sanitize_key( (string) $request->get_param( 'category' ) );
	$order_id        = absint( $request->get_param( 'order_id' ) );
	$search          = trim( sanitize_text_field( (string) $request->get_param( 'search' ) ) );

	$where = array( '1=1' );
	$args  = array();
	if ( ! $include_deleted ) {
		$where[] = 'deleted_at IS NULL';
	}
	if ( ! $is_owner ) {
		$where[] = "category <> 'payroll'";
	}
	if ( $date_from !== '' ) {
		$where[] = 'expense_date >= %s';
		$args[]  = $date_from;
	}
	if ( $date_to !== '' ) {
		$where[] = 'expense_date <= %s';
		$args[]  = $date_to;
	}
	if ( $category !== '' && $category !== 'all' ) {
		$where[] = 'category = %s';
		$args[]  = $category;
	}
	if ( $order_id > 0 ) {
		$where[] = 'order_id = %d';
		$args[]  = $order_id;
	}
	if ( $search !== '' ) {
		$like    = '%' . $wpdb->esc_like( $search ) . '%';
		$where[] = '(title LIKE %s OR notes LIKE %s OR reference_code LIKE %s)';
		$args[]  = $like;
		$args[]  = $like;
		$args[]  = $like;
	}

	$sql = "SELECT * FROM {$t_expenses} WHERE " . implode( ' AND ', $where ) . ' ORDER BY expense_date DESC, id DESC LIMIT 500';
	$rows = empty( $args )
		? $wpdb->get_results( $sql, ARRAY_A ) // phpcs:ignore WordPress.DB.PreparedSQL.NotPrepared
		: $wpdb->get_results( $wpdb->prepare( $sql, ...$args ), ARRAY_A ); // phpcs:ignore WordPress.DB.PreparedSQL.NotPrepared

	$items = array();
	foreach ( is_array( $rows ) ? $rows : array() as $row ) {
		$items[] = taraz_finance_format_expense_row( $row );
	}

	return new WP_REST_Response( array( 'ok' => true, 'expenses' => $items ), 200 );
}

function taraz_finance_rest_create_expense( WP_REST_Request $request ) {
	global $wpdb;
	$t_expenses = taraz_table( 'expenses' );
	$body       = $request->get_json_params();
	if ( ! is_array( $body ) ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'بدنه درخواست نامعتبر است.' ), 400 );
	}

	$title    = trim( sanitize_text_field( (string) ( $body['title'] ?? '' ) ) );
	$amount   = taraz_finance_sanitize_amount( $body['amount'] ?? null );
	$date     = taraz_finance_valid_date( $body['expenseDate'] ?? '' );
	$cats     = taraz_finance_expense_categories();
	$category = sanitize_key( (string) ( $body['category'] ?? '' ) );
	$notes    = sanitize_textarea_field( (string) ( $body['notes'] ?? '' ) );
	$ref_code = substr( trim( sanitize_text_field( (string) ( $body['referenceCode'] ?? '' ) ) ), 0, 100 );
	$order_id = ! empty( $body['orderId'] ) ? absint( $body['orderId'] ) : null;
	$user_id  = get_current_user_id();

	if ( mb_strlen( $title ) < 2 ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'عنوان هزینه باید حداقل ۲ کاراکتر باشد.' ), 400 );
	}
	if ( $amount === null || $amount <= 0 ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'مبلغ هزینه باید عدد مثبت باشد.' ), 400 );
	}
	if ( $date === '' ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'تاریخ هزینه نامعتبر است.' ), 400 );
	}
	if ( ! array_key_exists( $category, $cats ) ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'دسته‌بندی هزینه نامعتبر است.' ), 400 );
	}
	if ( $category === 'payroll' && ! taraz_current_user_is_owner() ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'ثبت هزینه حقوق و دستمزد فقط برای مالک فروشگاه مجاز است.' ), 403 );
	}

	$idem_key = taraz_finance_get_idempotency_key( $request );
	$idem     = taraz_finance_idempotency_replay_or_reserve( $idem_key, '/finance/expenses', $user_id, $body );
	if ( $idem['action'] === 'response' ) {
		return $idem['response'];
	}

	$now = gmdate( 'Y-m-d H:i:s' );
	$inserted = $wpdb->insert(
		$t_expenses,
		array(
			'title'           => $title,
			'amount'          => $amount,
			'currency'        => taraz_finance_store_currency(),
			'expense_date'    => $date,
			'category'        => $category,
			'order_id'        => $order_id,
			'reference_code'  => $ref_code !== '' ? $ref_code : null,
			'notes'           => $notes,
			'idempotency_key' => $idem_key !== '' ? $idem_key : null,
			'created_by'      => $user_id,
			'updated_by'      => $user_id,
			'version'         => 1,
			'created_at'      => $now,
			'updated_at'      => $now,
		),
		array( '%s', '%f', '%s', '%s', '%s', '%d', '%s', '%s', '%s', '%d', '%d', '%d', '%s', '%s' )
	);

	if ( $inserted === false ) {
		if ( $idem_key !== '' ) {
			taraz_idempotency_fail( $idem_key, '/finance/expenses', $user_id, $idem['hash'], 500 );
		}
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'خطا در ثبت هزینه در دیتابیس.' ), 500 );
	}

	$id  = (int) $wpdb->insert_id;
	$row = $wpdb->get_row( $wpdb->prepare( "SELECT * FROM {$t_expenses} WHERE id = %d", $id ), ARRAY_A ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
	$dto = taraz_finance_format_expense_row( $row );

	taraz_audit_log(
		'expense_created',
		sprintf( 'هزینه «%s» به مبلغ %s ثبت شد.', $title, number_format_i18n( $amount ) ),
		array(
			'entity_type' => 'expense',
			'entity_id'   => (string) $id,
			'context'     => array( 'category' => $category, 'amount' => $amount, 'expenseDate' => $date, 'orderId' => $order_id ),
		)
	);

	$payload = array( 'ok' => true, 'expense' => $dto );
	if ( $idem_key !== '' ) {
		taraz_idempotency_complete( $idem_key, '/finance/expenses', $user_id, $idem['hash'], $payload, 200 );
	}
	return new WP_REST_Response( $payload, 200 );
}

function taraz_finance_rest_update_expense( WP_REST_Request $request ) {
	global $wpdb;
	$t_expenses = taraz_table( 'expenses' );
	$id         = absint( $request->get_param( 'id' ) );
	$body       = $request->get_json_params();
	$user_id    = get_current_user_id();
	$is_owner   = taraz_current_user_is_owner();

	$existing = $wpdb->get_row( $wpdb->prepare( "SELECT * FROM {$t_expenses} WHERE id = %d", $id ), ARRAY_A ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
	if ( ! $existing ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'هزینه یافت نشد.' ), 404 );
	}
	if ( ! empty( $existing['deleted_at'] ) ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'هزینه حذف‌شده قابل ویرایش نیست. ابتدا آن را بازیابی کنید.' ), 400 );
	}
	if ( ! $is_owner && ( (string) $existing['category'] === 'payroll' || (int) $existing['created_by'] !== $user_id ) ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'شما فقط مجاز به ویرایش هزینه‌های ثبت‌شده توسط خودتان هستید.' ), 403 );
	}

	$expected = isset( $body['expectedVersion'] ) ? absint( $body['expectedVersion'] ) : (int) $existing['version'];
	if ( $expected !== (int) $existing['version'] ) {
		return new WP_REST_Response(
			array(
				'ok'      => false,
				'code'    => 'version_conflict',
				'error'   => 'این هزینه توسط کاربر دیگری تغییر کرده است. اطلاعات جدید را بررسی کنید.',
				'current' => taraz_finance_format_expense_row( $existing ),
			),
			409
		);
	}

	$cats     = taraz_finance_expense_categories();
	$title    = array_key_exists( 'title', $body ) ? trim( sanitize_text_field( (string) $body['title'] ) ) : (string) $existing['title'];
	$amount   = array_key_exists( 'amount', $body ) ? taraz_finance_sanitize_amount( $body['amount'] ) : (float) $existing['amount'];
	$date     = array_key_exists( 'expenseDate', $body ) ? taraz_finance_valid_date( $body['expenseDate'] ) : (string) $existing['expense_date'];
	$category = array_key_exists( 'category', $body ) ? sanitize_key( (string) $body['category'] ) : (string) $existing['category'];
	$notes    = array_key_exists( 'notes', $body ) ? sanitize_textarea_field( (string) $body['notes'] ) : (string) $existing['notes'];
	$ref_code = array_key_exists( 'referenceCode', $body ) ? substr( trim( sanitize_text_field( (string) $body['referenceCode'] ) ), 0, 100 ) : (string) ( $existing['reference_code'] ?? '' );
	$order_id = array_key_exists( 'orderId', $body ) ? ( ! empty( $body['orderId'] ) ? absint( $body['orderId'] ) : null ) : ( $existing['order_id'] !== null ? (int) $existing['order_id'] : null );

	if ( mb_strlen( $title ) < 2 || $amount === null || $amount <= 0 || $date === '' || ! array_key_exists( $category, $cats ) ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'مقادیر ویرایش‌شده نامعتبر هستند.' ), 400 );
	}
	if ( $category === 'payroll' && ! $is_owner ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'تغییر دسته‌بندی به حقوق و دستمزد فقط برای مالک مجاز است.' ), 403 );
	}

	$next_ver      = (int) $existing['version'] + 1;
	$order_id_sql  = $order_id !== null ? sprintf( '%d', $order_id ) : 'NULL';
	$ref_code_sql  = $ref_code !== '' ? $wpdb->prepare( '%s', $ref_code ) : 'NULL';
	$updated       = $wpdb->query(
		$wpdb->prepare(
			"UPDATE {$t_expenses}
			 SET title = %s, amount = %f, expense_date = %s, category = %s, order_id = {$order_id_sql}, reference_code = {$ref_code_sql}, notes = %s, updated_by = %d, version = %d, updated_at = %s
			 WHERE id = %d AND version = %d AND deleted_at IS NULL", // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
			$title,
			$amount,
			$date,
			$category,
			$notes,
			$user_id,
			$next_ver,
			gmdate( 'Y-m-d H:i:s' ),
			$id,
			$expected
		)
	);

	if ( ! $updated ) {
		$fresh = $wpdb->get_row( $wpdb->prepare( "SELECT * FROM {$t_expenses} WHERE id = %d", $id ), ARRAY_A ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		return new WP_REST_Response(
			array(
				'ok'      => false,
				'code'    => 'version_conflict',
				'error'   => 'تعارض هم‌زمان در ویرایش هزینه.',
				'current' => $fresh ? taraz_finance_format_expense_row( $fresh ) : null,
			),
			409
		);
	}

	$fresh = $wpdb->get_row( $wpdb->prepare( "SELECT * FROM {$t_expenses} WHERE id = %d", $id ), ARRAY_A ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
	taraz_audit_log(
		'expense_updated',
		sprintf( 'هزینه «%s» ویرایش شد (مبلغ جدید: %s).', $title, number_format_i18n( $amount ) ),
		array(
			'entity_type' => 'expense',
			'entity_id'   => (string) $id,
			'context'     => array( 'beforeAmount' => (float) $existing['amount'], 'afterAmount' => $amount, 'beforeCategory' => $existing['category'], 'afterCategory' => $category ),
		)
	);

	return new WP_REST_Response( array( 'ok' => true, 'expense' => taraz_finance_format_expense_row( $fresh ) ), 200 );
}

function taraz_finance_rest_delete_expense( WP_REST_Request $request ) {
	global $wpdb;
	if ( ! taraz_current_user_is_owner() ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'حذف منطقی هزینه‌ها فقط برای مالک فروشگاه مجاز است.' ), 403 );
	}
	$t_expenses = taraz_table( 'expenses' );
	$id         = absint( $request->get_param( 'id' ) );
	$existing   = $wpdb->get_row( $wpdb->prepare( "SELECT * FROM {$t_expenses} WHERE id = %d", $id ), ARRAY_A ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
	if ( ! $existing ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'هزینه یافت نشد.' ), 404 );
	}
	$now      = gmdate( 'Y-m-d H:i:s' );
	$next_ver = (int) $existing['version'] + 1;
	$wpdb->update(
		$t_expenses,
		array( 'deleted_at' => $now, 'updated_by' => get_current_user_id(), 'version' => $next_ver, 'updated_at' => $now ),
		array( 'id' => $id ),
		array( '%s', '%d', '%d', '%s' ),
		array( '%d' )
	);
	$fresh = $wpdb->get_row( $wpdb->prepare( "SELECT * FROM {$t_expenses} WHERE id = %d", $id ), ARRAY_A ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
	taraz_audit_log(
		'expense_deleted',
		sprintf( 'هزینه «%s» به‌صورت منطقی حذف شد.', $existing['title'] ),
		array( 'entity_type' => 'expense', 'entity_id' => (string) $id, 'severity' => 'warning' )
	);
	return new WP_REST_Response( array( 'ok' => true, 'expense' => taraz_finance_format_expense_row( $fresh ) ), 200 );
}

function taraz_finance_rest_restore_expense( WP_REST_Request $request ) {
	global $wpdb;
	if ( ! taraz_current_user_is_owner() ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'بازیابی هزینه‌های حذف‌شده فقط برای مالک فروشگاه مجاز است.' ), 403 );
	}
	$t_expenses = taraz_table( 'expenses' );
	$id         = absint( $request->get_param( 'id' ) );
	$existing   = $wpdb->get_row( $wpdb->prepare( "SELECT * FROM {$t_expenses} WHERE id = %d", $id ), ARRAY_A ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
	if ( ! $existing ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'هزینه یافت نشد.' ), 404 );
	}
	$now      = gmdate( 'Y-m-d H:i:s' );
	$next_ver = (int) $existing['version'] + 1;
	$wpdb->query(
		$wpdb->prepare(
			"UPDATE {$t_expenses} SET deleted_at = NULL, updated_by = %d, version = %d, updated_at = %s WHERE id = %d", // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
			get_current_user_id(),
			$next_ver,
			$now,
			$id
		)
	);
	$fresh = $wpdb->get_row( $wpdb->prepare( "SELECT * FROM {$t_expenses} WHERE id = %d", $id ), ARRAY_A ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
	taraz_audit_log(
		'expense_restored',
		sprintf( 'هزینه «%s» بازیابی شد.', $existing['title'] ),
		array( 'entity_type' => 'expense', 'entity_id' => (string) $id )
	);
	return new WP_REST_Response( array( 'ok' => true, 'expense' => taraz_finance_format_expense_row( $fresh ) ), 200 );
}

function taraz_finance_rest_expense_history( WP_REST_Request $request ) {
	$id = absint( $request->get_param( 'id' ) );
	return new WP_REST_Response( array( 'ok' => true, 'history' => taraz_finance_fetch_history( 'expense', $id ) ), 200 );
}

function taraz_finance_rest_list_misc_income( WP_REST_Request $request ) {
	global $wpdb;
	$t_income        = taraz_table( 'misc_income' );
	$is_owner        = taraz_current_user_is_owner();
	$include_deleted = $is_owner && ( (string) $request->get_param( 'include_deleted' ) === '1' );
	$date_from       = taraz_finance_valid_date( $request->get_param( 'date_from' ) );
	$date_to         = taraz_finance_valid_date( $request->get_param( 'date_to' ) );
	$category        = sanitize_key( (string) $request->get_param( 'category' ) );
	$search          = trim( sanitize_text_field( (string) $request->get_param( 'search' ) ) );

	$where = array( '1=1' );
	$args  = array();
	if ( ! $include_deleted ) {
		$where[] = 'deleted_at IS NULL';
	}
	if ( $date_from !== '' ) {
		$where[] = 'income_date >= %s';
		$args[]  = $date_from;
	}
	if ( $date_to !== '' ) {
		$where[] = 'income_date <= %s';
		$args[]  = $date_to;
	}
	if ( $category !== '' && $category !== 'all' ) {
		$where[] = 'category = %s';
		$args[]  = $category;
	}
	if ( $search !== '' ) {
		$like    = '%' . $wpdb->esc_like( $search ) . '%';
		$where[] = '(title LIKE %s OR notes LIKE %s OR reference_code LIKE %s)';
		$args[]  = $like;
		$args[]  = $like;
		$args[]  = $like;
	}

	$sql  = "SELECT * FROM {$t_income} WHERE " . implode( ' AND ', $where ) . ' ORDER BY income_date DESC, id DESC LIMIT 500';
	$rows = empty( $args )
		? $wpdb->get_results( $sql, ARRAY_A ) // phpcs:ignore WordPress.DB.PreparedSQL.NotPrepared
		: $wpdb->get_results( $wpdb->prepare( $sql, ...$args ), ARRAY_A ); // phpcs:ignore WordPress.DB.PreparedSQL.NotPrepared

	$items = array();
	foreach ( is_array( $rows ) ? $rows : array() as $row ) {
		$items[] = taraz_finance_format_income_row( $row );
	}
	return new WP_REST_Response( array( 'ok' => true, 'miscIncome' => $items ), 200 );
}

function taraz_finance_rest_create_misc_income( WP_REST_Request $request ) {
	global $wpdb;
	$t_income = taraz_table( 'misc_income' );
	$body     = $request->get_json_params();
	if ( ! is_array( $body ) ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'بدنه درخواست نامعتبر است.' ), 400 );
	}

	$title    = trim( sanitize_text_field( (string) ( $body['title'] ?? '' ) ) );
	$amount   = taraz_finance_sanitize_amount( $body['amount'] ?? null );
	$date     = taraz_finance_valid_date( $body['incomeDate'] ?? '' );
	$cats     = taraz_finance_misc_income_categories();
	$category = sanitize_key( (string) ( $body['category'] ?? '' ) );
	$notes    = sanitize_textarea_field( (string) ( $body['notes'] ?? '' ) );
	$ref_code = substr( trim( sanitize_text_field( (string) ( $body['referenceCode'] ?? '' ) ) ), 0, 100 );
	$user_id  = get_current_user_id();

	if ( mb_strlen( $title ) < 2 || $amount === null || $amount <= 0 || $date === '' || ! array_key_exists( $category, $cats ) ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'اطلاعات درآمد متفرقه نامعتبر است.' ), 400 );
	}

	$idem_key = taraz_finance_get_idempotency_key( $request );
	$idem     = taraz_finance_idempotency_replay_or_reserve( $idem_key, '/finance/misc-income', $user_id, $body );
	if ( $idem['action'] === 'response' ) {
		return $idem['response'];
	}

	$now      = gmdate( 'Y-m-d H:i:s' );
	$inserted = $wpdb->insert(
		$t_income,
		array(
			'title'           => $title,
			'amount'          => $amount,
			'currency'        => taraz_finance_store_currency(),
			'income_date'     => $date,
			'category'        => $category,
			'reference_code'  => $ref_code !== '' ? $ref_code : null,
			'notes'           => $notes,
			'idempotency_key' => $idem_key !== '' ? $idem_key : null,
			'created_by'      => $user_id,
			'updated_by'      => $user_id,
			'version'         => 1,
			'created_at'      => $now,
			'updated_at'      => $now,
		),
		array( '%s', '%f', '%s', '%s', '%s', '%s', '%s', '%s', '%d', '%d', '%d', '%s', '%s' )
	);

	if ( $inserted === false ) {
		if ( $idem_key !== '' ) {
			taraz_idempotency_fail( $idem_key, '/finance/misc-income', $user_id, $idem['hash'], 500 );
		}
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'خطا در ثبت درآمد متفرقه.' ), 500 );
	}

	$id  = (int) $wpdb->insert_id;
	$row = $wpdb->get_row( $wpdb->prepare( "SELECT * FROM {$t_income} WHERE id = %d", $id ), ARRAY_A ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
	$dto = taraz_finance_format_income_row( $row );

	taraz_audit_log(
		'misc_income_created',
		sprintf( 'درآمد متفرقه «%s» به مبلغ %s ثبت شد.', $title, number_format_i18n( $amount ) ),
		array(
			'entity_type' => 'misc_income',
			'entity_id'   => (string) $id,
			'context'     => array( 'category' => $category, 'amount' => $amount, 'incomeDate' => $date ),
		)
	);

	$payload = array( 'ok' => true, 'income' => $dto );
	if ( $idem_key !== '' ) {
		taraz_idempotency_complete( $idem_key, '/finance/misc-income', $user_id, $idem['hash'], $payload, 200 );
	}
	return new WP_REST_Response( $payload, 200 );
}

function taraz_finance_rest_update_misc_income( WP_REST_Request $request ) {
	global $wpdb;
	$t_income = taraz_table( 'misc_income' );
	$id       = absint( $request->get_param( 'id' ) );
	$body     = $request->get_json_params();
	$user_id  = get_current_user_id();
	$is_owner = taraz_current_user_is_owner();

	$existing = $wpdb->get_row( $wpdb->prepare( "SELECT * FROM {$t_income} WHERE id = %d", $id ), ARRAY_A ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
	if ( ! $existing ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'رکورد درآمد یافت نشد.' ), 404 );
	}
	if ( ! empty( $existing['deleted_at'] ) ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'رکورد حذف‌شده قابل ویرایش نیست.' ), 400 );
	}
	if ( ! $is_owner && (int) $existing['created_by'] !== $user_id ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'شما فقط مجاز به ویرایش رکوردهای ثبت‌شده توسط خودتان هستید.' ), 403 );
	}

	$expected = isset( $body['expectedVersion'] ) ? absint( $body['expectedVersion'] ) : (int) $existing['version'];
	if ( $expected !== (int) $existing['version'] ) {
		return new WP_REST_Response(
			array(
				'ok'      => false,
				'code'    => 'version_conflict',
				'error'   => 'این رکورد درآمد توسط کاربر دیگری تغییر کرده است.',
				'current' => taraz_finance_format_income_row( $existing ),
			),
			409
		);
	}

	$cats     = taraz_finance_misc_income_categories();
	$title    = array_key_exists( 'title', $body ) ? trim( sanitize_text_field( (string) $body['title'] ) ) : (string) $existing['title'];
	$amount   = array_key_exists( 'amount', $body ) ? taraz_finance_sanitize_amount( $body['amount'] ) : (float) $existing['amount'];
	$date     = array_key_exists( 'incomeDate', $body ) ? taraz_finance_valid_date( $body['incomeDate'] ) : (string) $existing['income_date'];
	$category = array_key_exists( 'category', $body ) ? sanitize_key( (string) $body['category'] ) : (string) $existing['category'];
	$notes    = array_key_exists( 'notes', $body ) ? sanitize_textarea_field( (string) $body['notes'] ) : (string) $existing['notes'];
	$ref_code = array_key_exists( 'referenceCode', $body ) ? substr( trim( sanitize_text_field( (string) $body['referenceCode'] ) ), 0, 100 ) : (string) ( $existing['reference_code'] ?? '' );

	if ( mb_strlen( $title ) < 2 || $amount === null || $amount <= 0 || $date === '' || ! array_key_exists( $category, $cats ) ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'مقادیر ویرایش‌شده نامعتبر هستند.' ), 400 );
	}

	$next_ver     = (int) $existing['version'] + 1;
	$ref_code_sql = $ref_code !== '' ? $wpdb->prepare( '%s', $ref_code ) : 'NULL';
	$updated      = $wpdb->query(
		$wpdb->prepare(
			"UPDATE {$t_income}
			 SET title = %s, amount = %f, income_date = %s, category = %s, reference_code = {$ref_code_sql}, notes = %s, updated_by = %d, version = %d, updated_at = %s
			 WHERE id = %d AND version = %d AND deleted_at IS NULL", // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
			$title,
			$amount,
			$date,
			$category,
			$notes,
			$user_id,
			$next_ver,
			gmdate( 'Y-m-d H:i:s' ),
			$id,
			$expected
		)
	);
	if ( ! $updated ) {
		$fresh = $wpdb->get_row( $wpdb->prepare( "SELECT * FROM {$t_income} WHERE id = %d", $id ), ARRAY_A ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		return new WP_REST_Response(
			array( 'ok' => false, 'code' => 'version_conflict', 'error' => 'تعارض هم‌زمان در ویرایش درآمد.', 'current' => $fresh ? taraz_finance_format_income_row( $fresh ) : null ),
			409
		);
	}

	$fresh = $wpdb->get_row( $wpdb->prepare( "SELECT * FROM {$t_income} WHERE id = %d", $id ), ARRAY_A ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
	taraz_audit_log(
		'misc_income_updated',
		sprintf( 'درآمد متفرقه «%s» ویرایش شد (مبلغ جدید: %s).', $title, number_format_i18n( $amount ) ),
		array( 'entity_type' => 'misc_income', 'entity_id' => (string) $id )
	);
	return new WP_REST_Response( array( 'ok' => true, 'income' => taraz_finance_format_income_row( $fresh ) ), 200 );
}

function taraz_finance_rest_delete_misc_income( WP_REST_Request $request ) {
	global $wpdb;
	if ( ! taraz_current_user_is_owner() ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'حذف منطقی درآمد متفرقه فقط برای مالک فروشگاه مجاز است.' ), 403 );
	}
	$t_income = taraz_table( 'misc_income' );
	$id       = absint( $request->get_param( 'id' ) );
	$existing = $wpdb->get_row( $wpdb->prepare( "SELECT * FROM {$t_income} WHERE id = %d", $id ), ARRAY_A ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
	if ( ! $existing ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'رکورد درآمد یافت نشد.' ), 404 );
	}
	$now      = gmdate( 'Y-m-d H:i:s' );
	$next_ver = (int) $existing['version'] + 1;
	$wpdb->update(
		$t_income,
		array( 'deleted_at' => $now, 'updated_by' => get_current_user_id(), 'version' => $next_ver, 'updated_at' => $now ),
		array( 'id' => $id ),
		array( '%s', '%d', '%d', '%s' ),
		array( '%d' )
	);
	$fresh = $wpdb->get_row( $wpdb->prepare( "SELECT * FROM {$t_income} WHERE id = %d", $id ), ARRAY_A ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
	taraz_audit_log(
		'misc_income_deleted',
		sprintf( 'درآمد متفرقه «%s» به‌صورت منطقی حذف شد.', $existing['title'] ),
		array( 'entity_type' => 'misc_income', 'entity_id' => (string) $id, 'severity' => 'warning' )
	);
	return new WP_REST_Response( array( 'ok' => true, 'income' => taraz_finance_format_income_row( $fresh ) ), 200 );
}

function taraz_finance_rest_restore_misc_income( WP_REST_Request $request ) {
	global $wpdb;
	if ( ! taraz_current_user_is_owner() ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'بازیابی درآمد متفرقه فقط برای مالک فروشگاه مجاز است.' ), 403 );
	}
	$t_income = taraz_table( 'misc_income' );
	$id       = absint( $request->get_param( 'id' ) );
	$existing = $wpdb->get_row( $wpdb->prepare( "SELECT * FROM {$t_income} WHERE id = %d", $id ), ARRAY_A ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
	if ( ! $existing ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'رکورد درآمد یافت نشد.' ), 404 );
	}
	$now      = gmdate( 'Y-m-d H:i:s' );
	$next_ver = (int) $existing['version'] + 1;
	$wpdb->query(
		$wpdb->prepare(
			"UPDATE {$t_income} SET deleted_at = NULL, updated_by = %d, version = %d, updated_at = %s WHERE id = %d", // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
			get_current_user_id(),
			$next_ver,
			$now,
			$id
		)
	);
	$fresh = $wpdb->get_row( $wpdb->prepare( "SELECT * FROM {$t_income} WHERE id = %d", $id ), ARRAY_A ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
	taraz_audit_log(
		'misc_income_restored',
		sprintf( 'درآمد متفرقه «%s» بازیابی شد.', $existing['title'] ),
		array( 'entity_type' => 'misc_income', 'entity_id' => (string) $id )
	);
	return new WP_REST_Response( array( 'ok' => true, 'income' => taraz_finance_format_income_row( $fresh ) ), 200 );
}

function taraz_finance_rest_misc_income_history( WP_REST_Request $request ) {
	$id = absint( $request->get_param( 'id' ) );
	return new WP_REST_Response( array( 'ok' => true, 'history' => taraz_finance_fetch_history( 'misc_income', $id ) ), 200 );
}

function taraz_finance_rest_batch_item_costs( WP_REST_Request $request ) {
	global $wpdb;
	$t_item_costs = taraz_table( 'order_item_costs' );
	$t_order_ops  = taraz_table( 'order_ops' );
	$raw_ids      = (string) $request->get_param( 'order_ids' );

	$ids = array();
	if ( $raw_ids !== '' ) {
		foreach ( explode( ',', $raw_ids ) as $part ) {
			$n = absint( trim( $part ) );
			if ( $n > 0 ) {
				$ids[ $n ] = $n;
			}
		}
	}
	$ids = array_slice( array_values( $ids ), 0, 250 );

	if ( empty( $ids ) ) {
		$rows     = $wpdb->get_results( "SELECT * FROM {$t_item_costs} ORDER BY updated_at DESC LIMIT 1000", ARRAY_A ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		$ops_rows = $wpdb->get_results( "SELECT order_id, packaging_cost, shipping_cost, extra_cost FROM {$t_order_ops} WHERE packaging_cost IS NOT NULL OR shipping_cost IS NOT NULL OR extra_cost IS NOT NULL LIMIT 500", ARRAY_A ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
	} else {
		$ph       = implode( ', ', array_fill( 0, count( $ids ), '%d' ) );
		$rows     = $wpdb->get_results( $wpdb->prepare( "SELECT * FROM {$t_item_costs} WHERE order_id IN ({$ph})", ...$ids ), ARRAY_A ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		$ops_rows = $wpdb->get_results( $wpdb->prepare( "SELECT order_id, packaging_cost, shipping_cost, extra_cost FROM {$t_order_ops} WHERE order_id IN ({$ph})", ...$ids ), ARRAY_A ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
	}

	$items = array();
	foreach ( is_array( $rows ) ? $rows : array() as $r ) {
		$items[] = array(
			'id'               => (int) $r['id'],
			'orderId'          => (int) $r['order_id'],
			'productId'        => (int) $r['product_id'],
			'orderItemId'      => $r['order_item_id'] !== null ? (int) $r['order_item_id'] : null,
			'unitPurchaseCost' => $r['unit_purchase_cost'] !== null ? round( (float) $r['unit_purchase_cost'], 2 ) : null,
			'quantity'         => max( 1, (int) $r['quantity'] ),
			'currency'         => strtoupper( (string) ( $r['currency'] ?? 'IRT' ) ) === 'IRR' ? 'IRR' : 'IRT',
			'source'           => (string) ( $r['source'] ?? 'manual' ),
			'updatedAt'        => (string) $r['updated_at'],
		);
	}

	$order_extra_costs = array();
	foreach ( is_array( $ops_rows ) ? $ops_rows : array() as $or ) {
		$order_extra_costs[ (string) (int) $or['order_id'] ] = array(
			'packagingCost' => $or['packaging_cost'] !== null ? round( (float) $or['packaging_cost'], 2 ) : null,
			'shippingCost'  => $or['shipping_cost'] !== null ? round( (float) $or['shipping_cost'], 2 ) : null,
			'extraCost'     => $or['extra_cost'] !== null ? round( (float) $or['extra_cost'], 2 ) : null,
		);
	}

	return new WP_REST_Response(
		array(
			'ok'              => true,
			'itemCosts'       => $items,
			'orderExtraCosts' => $order_extra_costs,
		),
		200
	);
}

function taraz_finance_rest_get_order_costs( WP_REST_Request $request ) {
	global $wpdb;
	$order_id     = absint( $request->get_param( 'order_id' ) );
	$t_item_costs = taraz_table( 'order_item_costs' );
	$t_order_ops  = taraz_table( 'order_ops' );
	$t_expenses   = taraz_table( 'expenses' );

	$cost_rows = $wpdb->get_results( $wpdb->prepare( "SELECT * FROM {$t_item_costs} WHERE order_id = %d", $order_id ), ARRAY_A ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
	$ops_row   = $wpdb->get_row( $wpdb->prepare( "SELECT packaging_cost, shipping_cost, extra_cost FROM {$t_order_ops} WHERE order_id = %d", $order_id ), ARRAY_A ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
	$exp_rows  = $wpdb->get_results( $wpdb->prepare( "SELECT * FROM {$t_expenses} WHERE order_id = %d AND deleted_at IS NULL ORDER BY expense_date DESC, id DESC", $order_id ), ARRAY_A ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared

	$items = array();
	foreach ( is_array( $cost_rows ) ? $cost_rows : array() as $r ) {
		$items[] = array(
			'id'               => (int) $r['id'],
			'orderId'          => (int) $r['order_id'],
			'productId'        => (int) $r['product_id'],
			'orderItemId'      => $r['order_item_id'] !== null ? (int) $r['order_item_id'] : null,
			'unitPurchaseCost' => $r['unit_purchase_cost'] !== null ? round( (float) $r['unit_purchase_cost'], 2 ) : null,
			'quantity'         => max( 1, (int) $r['quantity'] ),
			'currency'         => strtoupper( (string) ( $r['currency'] ?? 'IRT' ) ) === 'IRR' ? 'IRR' : 'IRT',
			'source'           => (string) ( $r['source'] ?? 'manual' ),
			'updatedAt'        => (string) $r['updated_at'],
		);
	}

	$expenses = array();
	foreach ( is_array( $exp_rows ) ? $exp_rows : array() as $er ) {
		$expenses[] = taraz_finance_format_expense_row( $er );
	}

	return new WP_REST_Response(
		array(
			'ok'         => true,
			'orderId'    => $order_id,
			'itemCosts'  => $items,
			'extraCosts' => array(
				'packagingCost' => $ops_row && $ops_row['packaging_cost'] !== null ? round( (float) $ops_row['packaging_cost'], 2 ) : null,
				'shippingCost'  => $ops_row && $ops_row['shipping_cost'] !== null ? round( (float) $ops_row['shipping_cost'], 2 ) : null,
				'extraCost'     => $ops_row && $ops_row['extra_cost'] !== null ? round( (float) $ops_row['extra_cost'], 2 ) : null,
			),
			'expenses'   => $expenses,
		),
		200
	);
}

function taraz_finance_rest_save_order_costs( WP_REST_Request $request ) {
	global $wpdb;
	$order_id     = absint( $request->get_param( 'order_id' ) );
	$body         = $request->get_json_params();
	$user_id      = get_current_user_id();
	$t_item_costs = taraz_table( 'order_item_costs' );
	$t_order_ops  = taraz_table( 'order_ops' );

	if ( $order_id <= 0 || ! is_array( $body ) ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'درخواست نامعتبر است.' ), 400 );
	}

	$idem_key = taraz_finance_get_idempotency_key( $request );
	$idem     = taraz_finance_idempotency_replay_or_reserve( $idem_key, "/finance/orders/{$order_id}/costs", $user_id, $body );
	if ( $idem['action'] === 'response' ) {
		return $idem['response'];
	}

	$now      = gmdate( 'Y-m-d H:i:s' );
	$currency = taraz_finance_store_currency();
	$items_in = isset( $body['items'] ) && is_array( $body['items'] ) ? $body['items'] : array();
	$cogs_sum = 0.0;
	$all_set  = ! empty( $items_in );

	foreach ( $items_in as $entry ) {
		if ( ! is_array( $entry ) ) {
			continue;
		}
		$pid       = absint( $entry['productId'] ?? 0 );
		$qty       = max( 1, absint( $entry['quantity'] ?? 1 ) );
		$item_id   = ! empty( $entry['orderItemId'] ) ? absint( $entry['orderItemId'] ) : null;
		$unit_cost = array_key_exists( 'unitPurchaseCost', $entry ) && $entry['unitPurchaseCost'] !== null && $entry['unitPurchaseCost'] !== ''
			? taraz_finance_sanitize_amount( $entry['unitPurchaseCost'] )
			: null;

		if ( $pid <= 0 ) {
			continue;
		}
		if ( $unit_cost === null ) {
			$all_set = false;
		} else {
			$cogs_sum += $unit_cost * $qty;
		}

		if ( $item_id !== null ) {
			$existing_id = $wpdb->get_var( $wpdb->prepare( "SELECT id FROM {$t_item_costs} WHERE order_id = %d AND order_item_id = %d LIMIT 1", $order_id, $item_id ) ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		} else {
			$existing_id = $wpdb->get_var( $wpdb->prepare( "SELECT id FROM {$t_item_costs} WHERE order_id = %d AND product_id = %d LIMIT 1", $order_id, $pid ) ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		}

		if ( $existing_id ) {
			$cost_sql = $unit_cost !== null ? sprintf( '%.2f', $unit_cost ) : 'NULL';
			$wpdb->query(
				$wpdb->prepare(
					"UPDATE {$t_item_costs} SET unit_purchase_cost = {$cost_sql}, quantity = %d, currency = %s, source = 'manual', updated_by = %d, updated_at = %s WHERE id = %d", // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
					$qty,
					$currency,
					$user_id,
					$now,
					(int) $existing_id
				)
			);
		} else {
			$wpdb->insert(
				$t_item_costs,
				array(
					'order_id'           => $order_id,
					'product_id'         => $pid,
					'order_item_id'      => $item_id,
					'unit_purchase_cost' => $unit_cost,
					'quantity'           => $qty,
					'currency'           => $currency,
					'source'             => 'manual',
					'updated_by'         => $user_id,
					'updated_at'         => $now,
				),
				array( '%d', '%d', '%d', '%f', '%d', '%s', '%s', '%d', '%s' )
			);
		}
	}

	// Optional packaging / shipping / extra costs on taraz_order_ops (create row if missing without touching op_status).
	$has_extra = array_key_exists( 'packagingCost', $body ) || array_key_exists( 'shippingCost', $body ) || array_key_exists( 'extraCost', $body );
	if ( $has_extra || $all_set ) {
		$ops_exists = $wpdb->get_var( $wpdb->prepare( "SELECT order_id FROM {$t_order_ops} WHERE order_id = %d LIMIT 1", $order_id ) ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		$pkg        = array_key_exists( 'packagingCost', $body ) ? taraz_finance_sanitize_amount( $body['packagingCost'] ) : null;
		$shp        = array_key_exists( 'shippingCost', $body ) ? taraz_finance_sanitize_amount( $body['shippingCost'] ) : null;
		$ext        = array_key_exists( 'extraCost', $body ) ? taraz_finance_sanitize_amount( $body['extraCost'] ) : null;
		$actual_cogs = $all_set ? round( $cogs_sum, 2 ) : null;

		if ( $ops_exists ) {
			$set_parts = array( 'updated_by = %d', 'updated_at = %s' );
			$set_args  = array( $user_id, $now );
			if ( array_key_exists( 'packagingCost', $body ) ) {
				$set_parts[] = 'packaging_cost = ' . ( $pkg !== null ? sprintf( '%.2f', $pkg ) : 'NULL' );
			}
			if ( array_key_exists( 'shippingCost', $body ) ) {
				$set_parts[] = 'shipping_cost = ' . ( $shp !== null ? sprintf( '%.2f', $shp ) : 'NULL' );
			}
			if ( array_key_exists( 'extraCost', $body ) ) {
				$set_parts[] = 'extra_cost = ' . ( $ext !== null ? sprintf( '%.2f', $ext ) : 'NULL' );
			}
			if ( ! empty( $items_in ) ) {
				$set_parts[] = 'actual_cogs = ' . ( $actual_cogs !== null ? sprintf( '%.2f', $actual_cogs ) : 'NULL' );
			}
			$set_args[] = $order_id;
			$wpdb->query( $wpdb->prepare( "UPDATE {$t_order_ops} SET " . implode( ', ', $set_parts ) . ' WHERE order_id = %d', ...$set_args ) ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		} else {
			$wpdb->insert(
				$t_order_ops,
				array(
					'order_id'       => $order_id,
					'op_status'      => 'new',
					'actual_cogs'    => $actual_cogs,
					'packaging_cost' => $pkg,
					'shipping_cost'  => $shp,
					'extra_cost'     => $ext,
					'currency'       => $currency,
					'updated_by'     => $user_id,
					'updated_at'     => $now,
				),
				array( '%d', '%s', '%f', '%f', '%f', '%f', '%s', '%d', '%s' )
			);
		}
	}

	taraz_audit_log(
		'order_costs_updated',
		sprintf( 'بهای تمام‌شده و هزینه‌های سفارش #%d به‌روزرسانی شد.', $order_id ),
		array(
			'entity_type' => 'order_cost',
			'entity_id'   => (string) $order_id,
			'context'     => array( 'itemsUpdated' => count( $items_in ), 'actualCogs' => $all_set ? round( $cogs_sum, 2 ) : null ),
		)
	);

	$result = taraz_finance_rest_get_order_costs( $request );
	$data   = $result->get_data();
	if ( $idem_key !== '' ) {
		taraz_idempotency_complete( $idem_key, "/finance/orders/{$order_id}/costs", $user_id, $idem['hash'], $data, 200 );
	}
	return $result;
}
