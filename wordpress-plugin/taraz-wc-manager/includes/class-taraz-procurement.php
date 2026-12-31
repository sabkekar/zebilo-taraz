<?php
/**
 * Stage 4: Procurement, Suppliers, Purchase Invoices, Landed Cost Allocation,
 * and Supplier Payments API for Taraz (تراز).
 *
 * Strictly guarantees:
 * - Zero interaction with Okala 3-hour sync.
 * - Zero mutation of WooCommerce product selling prices or stock quantities.
 * - Supplier payments reduce payable debt only and NEVER create operating expenses.
 * - Confirmed/paid invoices maintain a single linked `inventory_purchase` record
 *   in `taraz_expenses` (separated from operating expenses in Stage 3 finance).
 * - Applying purchase costs to orders only fills MISSING `unit_purchase_cost`
 *   rows in `taraz_order_item_costs` (preserving manual overrides).
 * - Compatible with WordPress 6.0+ / PHP 7.4+ / WooCommerce HPOS.
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

function taraz_proc_allowed_statuses() {
	return array( 'draft', 'confirmed', 'paid', 'cancelled' );
}

function taraz_proc_allowed_payment_methods() {
	return array( 'card_to_card', 'bank_transfer', 'cash', 'check', 'pos', 'other' );
}

/**
 * Pure landed-cost allocation matching the frontend TypeScript engine:
 * - Invoice-level discount, shipping, and other costs are distributed proportionally
 *   by each line's net value (`qty * unit_price - line_discount`).
 * - Rounding remainder is absorbed into the last positive-weight line so sums reconcile.
 */
function taraz_proc_calculate_invoice_totals( array $raw_items, $invoice_discount, $shipping_cost, $other_costs ) {
	$clean_items = array();
	$subtotal    = 0.0;
	$line_sum    = 0.0;

	foreach ( $raw_items as $entry ) {
		if ( ! is_array( $entry ) ) {
			continue;
		}
		$name = trim( sanitize_text_field( (string) ( $entry['productName'] ?? '' ) ) );
		$qty  = isset( $entry['quantity'] ) && is_numeric( $entry['quantity'] ) ? (float) $entry['quantity'] : 0.0;
		$unit = isset( $entry['unitPrice'] ) ? taraz_finance_sanitize_amount( $entry['unitPrice'] ) : null;
		$disc = isset( $entry['discountAmount'] ) ? taraz_finance_sanitize_amount( $entry['discountAmount'] ) : 0.0;
		if ( $name === '' || $qty <= 0 || $unit === null || $unit < 0 ) {
			continue;
		}
		$disc       = $disc !== null && $disc >= 0 ? $disc : 0.0;
		$gross_line = round( $qty * $unit, 2 );
		$disc       = min( $disc, $gross_line );
		$net_line   = round( max( 0.0, $gross_line - $disc ), 2 );

		$wc_pid = ! empty( $entry['wcProductId'] ) ? absint( $entry['wcProductId'] ) : null;
		$sku    = substr( sanitize_text_field( (string) ( $entry['sku'] ?? '' ) ), 0, 100 );

		$clean_items[] = array(
			'wc_product_id'         => $wc_pid,
			'product_name'          => mb_substr( $name, 0, 255 ),
			'sku'                   => $sku !== '' ? $sku : null,
			'quantity'              => round( $qty, 3 ),
			'unit_price'            => $unit,
			'discount_amount'       => $disc,
			'gross_line'            => $gross_line,
			'line_total'            => $net_line,
			'allocated_shipping'    => 0.0,
			'allocated_other_costs' => 0.0,
			'landed_unit_cost'      => 0.0,
		);
		$subtotal += $gross_line;
		$line_sum += $net_line;
	}

	$inv_disc = max( 0.0, min( (float) $invoice_discount, $line_sum ) );
	$ship     = max( 0.0, (float) $shipping_cost );
	$other    = max( 0.0, (float) $other_costs );

	$count       = count( $clean_items );
	$line_disc_t = max( 0.0, $subtotal - $line_sum );
	$total_disc  = round( $line_disc_t + $inv_disc, 2 );
	$grand_total = round( max( 0.0, $line_sum - $inv_disc + $ship + $other ), 2 );

	if ( $count > 0 ) {
		$total_weight = $line_sum > 0 ? $line_sum : 0.0;
		$last_idx     = $count - 1;
		$acc_ship     = 0.0;
		$acc_other    = 0.0;
		$acc_inv_disc = 0.0;

		for ( $i = 0; $i < $count; $i++ ) {
			$weight = $total_weight > 0 ? ( $clean_items[ $i ]['line_total'] / $total_weight ) : ( 1.0 / $count );
			if ( $i === $last_idx ) {
				$alloc_ship  = round( $ship - $acc_ship, 2 );
				$alloc_other = round( $other - $acc_other, 2 );
				$alloc_disc  = round( $inv_disc - $acc_inv_disc, 2 );
			} else {
				$alloc_ship   = round( $ship * $weight, 2 );
				$alloc_other  = round( $other * $weight, 2 );
				$alloc_disc   = round( $inv_disc * $weight, 2 );
				$acc_ship    += $alloc_ship;
				$acc_other   += $alloc_other;
				$acc_inv_disc += $alloc_disc;
			}
			$effective_line                          = max( 0.0, $clean_items[ $i ]['line_total'] - $alloc_disc + $alloc_ship + $alloc_other );
			$clean_items[ $i ]['allocated_shipping'] = $alloc_ship;
			$clean_items[ $i ]['allocated_other_costs'] = $alloc_other;
			$clean_items[ $i ]['landed_unit_cost']   = round( $effective_line / $clean_items[ $i ]['quantity'], 2 );
		}
	}

	return array(
		'items'          => $clean_items,
		'subtotal'       => round( $subtotal, 2 ),
		'discount_total' => $total_disc,
		'shipping_cost'  => round( $ship, 2 ),
		'other_costs'    => round( $other, 2 ),
		'grand_total'    => $grand_total,
	);
}

function taraz_proc_format_supplier( array $row, array $stats = array() ) {
	$id = (int) $row['id'];
	$st = isset( $stats[ $id ] ) ? $stats[ $id ] : array();
	return array(
		'id'              => $id,
		'name'            => (string) $row['name'],
		'contactName'     => (string) ( $row['contact_name'] ?? '' ),
		'phone'           => (string) ( $row['phone'] ?? '' ),
		'address'         => (string) ( $row['address'] ?? '' ),
		'notes'           => (string) ( $row['notes'] ?? '' ),
		'isActive'        => (bool) (int) $row['is_active'],
		'version'         => max( 1, (int) ( $row['version'] ?? 1 ) ),
		'invoiceCount'    => (int) ( $st['invoiceCount'] ?? 0 ),
		'totalPurchased'  => round( (float) ( $st['totalPurchased'] ?? 0 ), 2 ),
		'totalPaid'       => round( (float) ( $st['totalPaid'] ?? 0 ), 2 ),
		'totalBalanceDue' => round( (float) ( $st['totalBalanceDue'] ?? 0 ), 2 ),
		'createdAt'       => (string) $row['created_at'],
		'updatedAt'       => (string) $row['updated_at'],
	);
}

function taraz_proc_format_item( array $row ) {
	return array(
		'id'                  => (int) $row['id'],
		'purchaseId'          => (int) $row['purchase_id'],
		'wcProductId'         => $row['wc_product_id'] !== null ? (int) $row['wc_product_id'] : null,
		'productName'         => (string) $row['product_name'],
		'sku'                 => (string) ( $row['sku'] ?? '' ),
		'quantity'            => round( (float) $row['quantity'], 3 ),
		'unitPrice'           => round( (float) $row['unit_price'], 2 ),
		'discountAmount'      => round( (float) $row['discount_amount'], 2 ),
		'lineTotal'           => round( (float) $row['line_total'], 2 ),
		'allocatedShipping'   => round( (float) $row['allocated_shipping'], 2 ),
		'allocatedOtherCosts' => round( (float) $row['allocated_other_costs'], 2 ),
		'landedUnitCost'      => round( (float) $row['landed_unit_cost'], 2 ),
	);
}

function taraz_proc_format_payment( array $row, $supplier_name = '', $invoice_number = '' ) {
	return array(
		'id'            => (int) $row['id'],
		'purchaseId'    => (int) $row['purchase_id'],
		'supplierId'    => (int) $row['supplier_id'],
		'supplierName'  => (string) ( $supplier_name ?: ( $row['supplier_name'] ?? '' ) ),
		'invoiceNumber' => (string) ( $invoice_number ?: ( $row['invoice_number'] ?? '' ) ),
		'amount'        => round( (float) $row['amount'], 2 ),
		'paymentDate'   => (string) $row['payment_date'],
		'paymentMethod' => (string) ( $row['payment_method'] ?? 'bank_transfer' ),
		'referenceCode' => (string) ( $row['reference_code'] ?? '' ),
		'notes'         => (string) ( $row['notes'] ?? '' ),
		'deletedAt'     => ! empty( $row['deleted_at'] ) ? (string) $row['deleted_at'] : null,
		'version'       => max( 1, (int) ( $row['version'] ?? 1 ) ),
		'createdBy'     => (int) ( $row['created_by'] ?? 0 ),
		'createdByName' => taraz_finance_user_display_name( (int) ( $row['created_by'] ?? 0 ) ),
		'createdAt'     => (string) $row['created_at'],
	);
}

function taraz_proc_format_purchase( array $row, array $items = array(), $supplier_name = '' ) {
	return array(
		'id'              => (int) $row['id'],
		'supplierId'      => (int) $row['supplier_id'],
		'supplierName'    => (string) ( $supplier_name ?: ( $row['supplier_name'] ?? '' ) ),
		'invoiceNumber'   => (string) ( $row['invoice_number'] ?? '' ),
		'purchaseDate'    => (string) $row['purchase_date'],
		'status'          => (string) ( $row['status'] ?? 'draft' ),
		'subtotal'        => round( (float) $row['subtotal'], 2 ),
		'discountTotal'   => round( (float) $row['discount_total'], 2 ),
		'shippingCost'    => round( (float) $row['shipping_cost'], 2 ),
		'otherCosts'      => round( (float) $row['other_costs'], 2 ),
		'grandTotal'      => round( (float) $row['grand_total'], 2 ),
		'paidAmount'      => round( (float) $row['paid_amount'], 2 ),
		'balanceDue'      => round( (float) $row['balance_due'], 2 ),
		'currency'        => strtoupper( (string) ( $row['currency'] ?? 'IRT' ) ) === 'IRR' ? 'IRR' : 'IRT',
		'notes'           => (string) ( $row['notes'] ?? '' ),
		'linkedExpenseId' => $row['linked_expense_id'] !== null ? (int) $row['linked_expense_id'] : null,
		'deletedAt'       => ! empty( $row['deleted_at'] ) ? (string) $row['deleted_at'] : null,
		'version'         => max( 1, (int) ( $row['version'] ?? 1 ) ),
		'createdBy'       => (int) ( $row['created_by'] ?? 0 ),
		'createdByName'   => taraz_finance_user_display_name( (int) ( $row['created_by'] ?? 0 ) ),
		'items'           => $items,
		'createdAt'       => (string) $row['created_at'],
		'updatedAt'       => (string) $row['updated_at'],
	);
}

/**
 * Maintain a single linked `inventory_purchase` record in `taraz_expenses`
 * for confirmed/paid purchase invoices so Stage 3 finance reflects purchases
 * without ever mixing them into operating expenses or double-counting with payments.
 */
function taraz_proc_sync_linked_expense( $purchase_id, $user_id ) {
	global $wpdb;
	$t_purchases = taraz_table( 'purchases' );
	$t_expenses  = taraz_table( 'expenses' );
	$t_suppliers = taraz_table( 'suppliers' );

	$purchase = $wpdb->get_row(
		$wpdb->prepare( "SELECT * FROM {$t_purchases} WHERE id = %d LIMIT 1", absint( $purchase_id ) ), // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		ARRAY_A
	);
	if ( ! $purchase ) {
		return null;
	}

	$now         = gmdate( 'Y-m-d H:i:s' );
	$linked_id   = ! empty( $purchase['linked_expense_id'] ) ? absint( $purchase['linked_expense_id'] ) : 0;
	$should_post = in_array( $purchase['status'], array( 'confirmed', 'paid' ), true ) && empty( $purchase['deleted_at'] ) && (float) $purchase['grand_total'] > 0;

	if ( ! $should_post ) {
		if ( $linked_id > 0 ) {
			$wpdb->query(
				$wpdb->prepare(
					"UPDATE {$t_expenses} SET deleted_at = %s, updated_by = %d, updated_at = %s, version = version + 1 WHERE id = %d AND deleted_at IS NULL", // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
					$now,
					absint( $user_id ),
					$now,
					$linked_id
				)
			);
		}
		return $linked_id > 0 ? $linked_id : null;
	}

	$supplier_name = (string) $wpdb->get_var( $wpdb->prepare( "SELECT name FROM {$t_suppliers} WHERE id = %d LIMIT 1", absint( $purchase['supplier_id'] ) ) ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
	$inv_label     = trim( (string) $purchase['invoice_number'] ) !== '' ? $purchase['invoice_number'] : ( '#' . $purchase['id'] );
	$title         = mb_substr( "فاکتور خرید {$inv_label}" . ( $supplier_name !== '' ? " — {$supplier_name}" : '' ), 0, 255 );
	$notes         = 'ثبت‌شده خودکار از ماژول خرید و تأمین کالا (جدا از هزینه‌های عملیاتی).';

	if ( $linked_id > 0 ) {
		$wpdb->query(
			$wpdb->prepare(
				"UPDATE {$t_expenses} SET title = %s, amount = %f, currency = %s, expense_date = %s, category = 'inventory_purchase', reference_code = %s, notes = %s, deleted_at = NULL, updated_by = %d, updated_at = %s, version = version + 1 WHERE id = %d", // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
				$title,
				(float) $purchase['grand_total'],
				(string) $purchase['currency'],
				(string) $purchase['purchase_date'],
				substr( (string) $inv_label, 0, 100 ),
				$notes,
				absint( $user_id ),
				$now,
				$linked_id
			)
		);
		return $linked_id;
	}

	$idem_key = 'proc_exp_' . absint( $purchase_id );
	$wpdb->insert(
		$t_expenses,
		array(
			'title'           => $title,
			'amount'          => (float) $purchase['grand_total'],
			'currency'        => (string) $purchase['currency'],
			'expense_date'    => (string) $purchase['purchase_date'],
			'category'        => 'inventory_purchase',
			'order_id'        => null,
			'reference_code'  => substr( (string) $inv_label, 0, 100 ),
			'notes'           => $notes,
			'idempotency_key' => $idem_key,
			'version'         => 1,
			'created_by'      => absint( $user_id ),
			'updated_by'      => null,
			'deleted_at'      => null,
			'created_at'      => $now,
			'updated_at'      => $now,
		),
		array( '%s', '%f', '%s', '%s', '%s', '%s', '%s', '%s', '%s', '%d', '%d', '%s', '%s', '%s', '%s' )
	);
	$new_exp_id = (int) $wpdb->insert_id;
	if ( $new_exp_id > 0 ) {
		$wpdb->query(
			$wpdb->prepare(
				"UPDATE {$t_purchases} SET linked_expense_id = %d WHERE id = %d", // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
				$new_exp_id,
				absint( $purchase_id )
			)
		);
	}
	return $new_exp_id > 0 ? $new_exp_id : null;
}

/**
 * Recompute invoice paid_amount, balance_due, and status (`confirmed` <-> `paid`)
 * strictly from non-deleted rows in `taraz_supplier_payments`.
 */
function taraz_proc_recalculate_payment_balance( $purchase_id, $user_id ) {
	global $wpdb;
	$t_purchases = taraz_table( 'purchases' );
	$t_payments  = taraz_table( 'supplier_payments' );

	$purchase = $wpdb->get_row(
		$wpdb->prepare( "SELECT id, status, grand_total FROM {$t_purchases} WHERE id = %d LIMIT 1", absint( $purchase_id ) ), // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		ARRAY_A
	);
	if ( ! $purchase ) {
		return;
	}
	$paid_total = (float) $wpdb->get_var(
		$wpdb->prepare(
			"SELECT COALESCE(SUM(amount), 0) FROM {$t_payments} WHERE purchase_id = %d AND deleted_at IS NULL", // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
			absint( $purchase_id )
		)
	);
	$grand   = max( 0.0, (float) $purchase['grand_total'] );
	$balance = round( max( 0.0, $grand - $paid_total ), 2 );
	$status  = (string) $purchase['status'];

	if ( $status === 'confirmed' && $grand > 0 && $balance <= 0.01 ) {
		$status = 'paid';
	} elseif ( $status === 'paid' && $balance > 0.01 ) {
		$status = 'confirmed';
	}

	$wpdb->query(
		$wpdb->prepare(
			"UPDATE {$t_purchases} SET paid_amount = %f, balance_due = %f, status = %s, updated_by = %d, updated_at = %s WHERE id = %d", // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
			round( $paid_total, 2 ),
			$balance,
			$status,
			absint( $user_id ),
			gmdate( 'Y-m-d H:i:s' ),
			absint( $purchase_id )
		)
	);
}

function taraz_proc_register_routes() {
	$ns = 'taraz/v1';

	register_rest_route(
		$ns,
		'/procurement/suppliers',
		array(
			array(
				'methods'             => WP_REST_Server::READABLE,
				'permission_callback' => 'taraz_wc_can_manage',
				'callback'            => 'taraz_proc_rest_list_suppliers',
			),
			array(
				'methods'             => WP_REST_Server::CREATABLE,
				'permission_callback' => 'taraz_wc_can_manage',
				'callback'            => 'taraz_proc_rest_create_supplier',
			),
		)
	);

	register_rest_route(
		$ns,
		'/procurement/suppliers/(?P<id>\d+)',
		array(
			'methods'             => WP_REST_Server::CREATABLE,
			'permission_callback' => 'taraz_wc_can_manage',
			'callback'            => 'taraz_proc_rest_update_supplier',
		)
	);

	register_rest_route(
		$ns,
		'/procurement/suppliers/(?P<id>\d+)/history',
		array(
			'methods'             => WP_REST_Server::READABLE,
			'permission_callback' => 'taraz_wc_can_manage',
			'callback'            => 'taraz_proc_rest_supplier_history',
		)
	);

	register_rest_route(
		$ns,
		'/procurement/purchases',
		array(
			array(
				'methods'             => WP_REST_Server::READABLE,
				'permission_callback' => 'taraz_wc_can_manage',
				'callback'            => 'taraz_proc_rest_list_purchases',
			),
			array(
				'methods'             => WP_REST_Server::CREATABLE,
				'permission_callback' => 'taraz_wc_can_manage',
				'callback'            => 'taraz_proc_rest_create_purchase',
			),
		)
	);

	register_rest_route(
		$ns,
		'/procurement/purchases/(?P<id>\d+)',
		array(
			array(
				'methods'             => WP_REST_Server::READABLE,
				'permission_callback' => 'taraz_wc_can_manage',
				'callback'            => 'taraz_proc_rest_get_purchase',
			),
			array(
				'methods'             => WP_REST_Server::CREATABLE,
				'permission_callback' => 'taraz_wc_can_manage',
				'callback'            => 'taraz_proc_rest_update_purchase',
			),
		)
	);

	register_rest_route(
		$ns,
		'/procurement/purchases/(?P<id>\d+)/status',
		array(
			'methods'             => WP_REST_Server::CREATABLE,
			'permission_callback' => 'taraz_wc_can_manage',
			'callback'            => 'taraz_proc_rest_change_purchase_status',
		)
	);

	register_rest_route(
		$ns,
		'/procurement/purchases/(?P<id>\d+)/history',
		array(
			'methods'             => WP_REST_Server::READABLE,
			'permission_callback' => 'taraz_wc_can_manage',
			'callback'            => 'taraz_proc_rest_purchase_history',
		)
	);

	register_rest_route(
		$ns,
		'/procurement/purchases/(?P<id>\d+)/payments',
		array(
			'methods'             => WP_REST_Server::CREATABLE,
			'permission_callback' => 'taraz_wc_can_manage',
			'callback'            => 'taraz_proc_rest_create_payment',
		)
	);

	register_rest_route(
		$ns,
		'/procurement/payments',
		array(
			'methods'             => WP_REST_Server::READABLE,
			'permission_callback' => 'taraz_wc_can_manage',
			'callback'            => 'taraz_proc_rest_list_payments',
		)
	);

	register_rest_route(
		$ns,
		'/procurement/payments/(?P<id>\d+)/delete',
		array(
			'methods'             => WP_REST_Server::CREATABLE,
			'permission_callback' => 'taraz_wc_can_manage',
			'callback'            => 'taraz_proc_rest_delete_payment',
		)
	);

	register_rest_route(
		$ns,
		'/procurement/product-cost-history',
		array(
			'methods'             => WP_REST_Server::READABLE,
			'permission_callback' => 'taraz_wc_can_manage',
			'callback'            => 'taraz_proc_rest_product_cost_history',
		)
	);

	register_rest_route(
		$ns,
		'/procurement/apply-costs-to-orders',
		array(
			'methods'             => WP_REST_Server::CREATABLE,
			'permission_callback' => 'taraz_wc_can_manage',
			'callback'            => 'taraz_proc_rest_apply_costs_to_orders',
		)
	);
}
add_action( 'rest_api_init', 'taraz_proc_register_routes' );

function taraz_proc_rest_list_suppliers( WP_REST_Request $request ) {
	global $wpdb;
	$t_suppliers = taraz_table( 'suppliers' );
	$t_purchases = taraz_table( 'purchases' );
	$search      = trim( sanitize_text_field( (string) $request->get_param( 'search' ) ) );

	$where  = array( '1=1' );
	$params = array();
	if ( $search !== '' ) {
		$like     = '%' . $wpdb->esc_like( $search ) . '%';
		$where[]  = '(name LIKE %s OR contact_name LIKE %s OR phone LIKE %s)';
		$params[] = $like;
		$params[] = $like;
		$params[] = $like;
	}
	$where_sql = implode( ' AND ', $where );
	$sql       = "SELECT * FROM {$t_suppliers} WHERE {$where_sql} ORDER BY is_active DESC, name ASC LIMIT 500"; // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
	$rows      = ! empty( $params ) ? $wpdb->get_results( $wpdb->prepare( $sql, ...$params ), ARRAY_A ) : $wpdb->get_results( $sql, ARRAY_A ); // phpcs:ignore WordPress.DB.PreparedSQL.NotPrepared

	$stat_rows = $wpdb->get_results(
		"SELECT supplier_id,
		        COUNT(*) AS invoice_count,
		        COALESCE(SUM(grand_total), 0) AS total_purchased,
		        COALESCE(SUM(paid_amount), 0) AS total_paid,
		        COALESCE(SUM(balance_due), 0) AS total_balance_due
		 FROM {$t_purchases}
		 WHERE deleted_at IS NULL AND status IN ('confirmed', 'paid')
		 GROUP BY supplier_id", // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		ARRAY_A
	);
	$stats = array();
	foreach ( is_array( $stat_rows ) ? $stat_rows : array() as $sr ) {
		$stats[ (int) $sr['supplier_id'] ] = array(
			'invoiceCount'    => (int) $sr['invoice_count'],
			'totalPurchased'  => (float) $sr['total_purchased'],
			'totalPaid'       => (float) $sr['total_paid'],
			'totalBalanceDue' => (float) $sr['total_balance_due'],
		);
	}

	$out = array();
	foreach ( is_array( $rows ) ? $rows : array() as $r ) {
		$out[] = taraz_proc_format_supplier( $r, $stats );
	}
	return new WP_REST_Response( array( 'ok' => true, 'suppliers' => $out ), 200 );
}

function taraz_proc_rest_create_supplier( WP_REST_Request $request ) {
	global $wpdb;
	$t_suppliers = taraz_table( 'suppliers' );
	$user_id     = get_current_user_id();
	$body        = $request->get_json_params();
	if ( ! is_array( $body ) ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'بدنه درخواست نامعتبر است.' ), 400 );
	}

	$name = trim( sanitize_text_field( (string) ( $body['name'] ?? '' ) ) );
	if ( $name === '' ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'نام تأمین‌کننده الزامی است.' ), 400 );
	}

	$idem_key = taraz_finance_get_idempotency_key( $request );
	$idem     = taraz_finance_idempotency_replay_or_reserve( $idem_key, '/procurement/suppliers', $user_id, $body );
	if ( $idem['action'] === 'response' ) {
		return $idem['response'];
	}

	$now = gmdate( 'Y-m-d H:i:s' );
	$wpdb->insert(
		$t_suppliers,
		array(
			'name'         => mb_substr( $name, 0, 200 ),
			'contact_name' => mb_substr( trim( sanitize_text_field( (string) ( $body['contactName'] ?? '' ) ) ), 0, 150 ),
			'phone'        => mb_substr( trim( sanitize_text_field( (string) ( $body['phone'] ?? '' ) ) ), 0, 64 ),
			'address'      => mb_substr( trim( sanitize_textarea_field( (string) ( $body['address'] ?? '' ) ) ), 0, 1000 ),
			'notes'        => mb_substr( trim( sanitize_textarea_field( (string) ( $body['notes'] ?? '' ) ) ), 0, 1500 ),
			'is_active'    => array_key_exists( 'isActive', $body ) ? ( $body['isActive'] ? 1 : 0 ) : 1,
			'version'      => 1,
			'created_by'   => $user_id,
			'updated_by'   => null,
			'created_at'   => $now,
			'updated_at'   => $now,
		),
		array( '%s', '%s', '%s', '%s', '%s', '%d', '%d', '%d', '%s', '%s', '%s' )
	);
	$new_id = (int) $wpdb->insert_id;
	$row    = $wpdb->get_row( $wpdb->prepare( "SELECT * FROM {$t_suppliers} WHERE id = %d", $new_id ), ARRAY_A ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
	$resp   = array( 'ok' => true, 'supplier' => taraz_proc_format_supplier( $row ) );

	taraz_audit_log(
		'procurement_supplier_created',
		"تأمین‌کننده جدید ثبت شد: {$name}",
		array(
			'actor_user_id' => $user_id,
			'entity_type'   => 'supplier',
			'entity_id'     => $new_id,
		)
	);
	if ( $idem['action'] === 'acquired' ) {
		taraz_idempotency_complete( $idem_key, '/procurement/suppliers', $user_id, $idem['hash'], $resp, 200 );
	}
	return new WP_REST_Response( $resp, 200 );
}

function taraz_proc_rest_update_supplier( WP_REST_Request $request ) {
	global $wpdb;
	$t_suppliers = taraz_table( 'suppliers' );
	$id          = absint( $request->get_param( 'id' ) );
	$user_id     = get_current_user_id();
	$body        = $request->get_json_params();
	if ( $id <= 0 || ! is_array( $body ) ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'درخواست نامعتبر است.' ), 400 );
	}

	$existing = $wpdb->get_row( $wpdb->prepare( "SELECT * FROM {$t_suppliers} WHERE id = %d LIMIT 1", $id ), ARRAY_A ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
	if ( ! $existing ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'تأمین‌کننده یافت نشد.' ), 404 );
	}
	$cur_ver = max( 1, (int) ( $existing['version'] ?? 1 ) );
	if ( isset( $body['expectedVersion'] ) && absint( $body['expectedVersion'] ) !== $cur_ver ) {
		return new WP_REST_Response(
			array(
				'ok'       => false,
				'code'     => 'version_conflict',
				'error'    => 'اطلاعات تأمین‌کننده تغییر کرده است. لطفاً صفحه را تازه‌سازی کنید.',
				'supplier' => taraz_proc_format_supplier( $existing ),
			),
			409
		);
	}

	$name      = array_key_exists( 'name', $body ) ? trim( sanitize_text_field( (string) $body['name'] ) ) : (string) $existing['name'];
	$contact   = array_key_exists( 'contactName', $body ) ? trim( sanitize_text_field( (string) $body['contactName'] ) ) : (string) ( $existing['contact_name'] ?? '' );
	$phone     = array_key_exists( 'phone', $body ) ? trim( sanitize_text_field( (string) $body['phone'] ) ) : (string) ( $existing['phone'] ?? '' );
	$address   = array_key_exists( 'address', $body ) ? trim( sanitize_textarea_field( (string) $body['address'] ) ) : (string) ( $existing['address'] ?? '' );
	$notes     = array_key_exists( 'notes', $body ) ? trim( sanitize_textarea_field( (string) $body['notes'] ) ) : (string) ( $existing['notes'] ?? '' );
	$is_active = array_key_exists( 'isActive', $body ) ? ( $body['isActive'] ? 1 : 0 ) : (int) $existing['is_active'];

	if ( $name === '' ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'نام تأمین‌کننده نمی‌تواند خالی باشد.' ), 400 );
	}

	$wpdb->query(
		$wpdb->prepare(
			"UPDATE {$t_suppliers} SET name = %s, contact_name = %s, phone = %s, address = %s, notes = %s, is_active = %d, version = version + 1, updated_by = %d, updated_at = %s WHERE id = %d AND version = %d", // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
			mb_substr( $name, 0, 200 ),
			mb_substr( $contact, 0, 150 ),
			mb_substr( $phone, 0, 64 ),
			mb_substr( $address, 0, 1000 ),
			mb_substr( $notes, 0, 1500 ),
			$is_active,
			$user_id,
			gmdate( 'Y-m-d H:i:s' ),
			$id,
			$cur_ver
		)
	);
	$updated = $wpdb->get_row( $wpdb->prepare( "SELECT * FROM {$t_suppliers} WHERE id = %d", $id ), ARRAY_A ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
	taraz_audit_log(
		'procurement_supplier_updated',
		"ویرایش تأمین‌کننده: {$name}",
		array( 'actor_user_id' => $user_id, 'entity_type' => 'supplier', 'entity_id' => $id )
	);
	return new WP_REST_Response( array( 'ok' => true, 'supplier' => taraz_proc_format_supplier( $updated ) ), 200 );
}

function taraz_proc_rest_supplier_history( WP_REST_Request $request ) {
	$id = absint( $request->get_param( 'id' ) );
	return new WP_REST_Response( array( 'ok' => true, 'history' => taraz_finance_fetch_history( 'supplier', $id ) ), 200 );
}

function taraz_proc_load_purchase_items( array $purchase_ids ) {
	global $wpdb;
	if ( empty( $purchase_ids ) ) {
		return array();
	}
	$t_items = taraz_table( 'purchase_items' );
	$ids     = array_values( array_unique( array_map( 'absint', $purchase_ids ) ) );
	$ph      = implode( ', ', array_fill( 0, count( $ids ), '%d' ) );
	$rows    = $wpdb->get_results( $wpdb->prepare( "SELECT * FROM {$t_items} WHERE purchase_id IN ({$ph}) ORDER BY id ASC", ...$ids ), ARRAY_A ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
	$grouped = array();
	foreach ( is_array( $rows ) ? $rows : array() as $r ) {
		$pid               = (int) $r['purchase_id'];
		$grouped[ $pid ][] = taraz_proc_format_item( $r );
	}
	return $grouped;
}

function taraz_proc_rest_list_purchases( WP_REST_Request $request ) {
	global $wpdb;
	$t_purchases = taraz_table( 'purchases' );
	$t_suppliers = taraz_table( 'suppliers' );

	$where  = array( 'p.deleted_at IS NULL' );
	$params = array();

	$supplier_id = absint( $request->get_param( 'supplier_id' ) );
	if ( $supplier_id > 0 ) {
		$where[]  = 'p.supplier_id = %d';
		$params[] = $supplier_id;
	}
	$status = sanitize_key( (string) $request->get_param( 'status' ) );
	if ( in_array( $status, taraz_proc_allowed_statuses(), true ) ) {
		$where[]  = 'p.status = %s';
		$params[] = $status;
	}
	$date_from = taraz_finance_valid_date( $request->get_param( 'date_from' ) );
	$date_to   = taraz_finance_valid_date( $request->get_param( 'date_to' ) );
	if ( $date_from !== '' && $date_to !== '' ) {
		$where[]  = 'p.purchase_date BETWEEN %s AND %s';
		$params[] = $date_from;
		$params[] = $date_to;
	}
	$search = trim( sanitize_text_field( (string) $request->get_param( 'search' ) ) );
	if ( $search !== '' ) {
		$like     = '%' . $wpdb->esc_like( $search ) . '%';
		$where[]  = '(p.invoice_number LIKE %s OR s.name LIKE %s OR p.notes LIKE %s)';
		$params[] = $like;
		$params[] = $like;
		$params[] = $like;
	}

	$where_sql = implode( ' AND ', $where );
	$sql       = "SELECT p.*, s.name AS supplier_name FROM {$t_purchases} p LEFT JOIN {$t_suppliers} s ON s.id = p.supplier_id WHERE {$where_sql} ORDER BY p.purchase_date DESC, p.id DESC LIMIT 300"; // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
	$rows      = ! empty( $params ) ? $wpdb->get_results( $wpdb->prepare( $sql, ...$params ), ARRAY_A ) : $wpdb->get_results( $sql, ARRAY_A ); // phpcs:ignore WordPress.DB.PreparedSQL.NotPrepared

	$ids     = array_map( function ( $r ) { return (int) $r['id']; }, is_array( $rows ) ? $rows : array() );
	$grouped = taraz_proc_load_purchase_items( $ids );
	$out     = array();
	foreach ( is_array( $rows ) ? $rows : array() as $r ) {
		$id    = (int) $r['id'];
		$out[] = taraz_proc_format_purchase( $r, $grouped[ $id ] ?? array() );
	}
	return new WP_REST_Response( array( 'ok' => true, 'purchases' => $out ), 200 );
}

function taraz_proc_rest_get_purchase( WP_REST_Request $request ) {
	global $wpdb;
	$id          = absint( $request->get_param( 'id' ) );
	$t_purchases = taraz_table( 'purchases' );
	$t_suppliers = taraz_table( 'suppliers' );
	$row         = $wpdb->get_row(
		$wpdb->prepare( "SELECT p.*, s.name AS supplier_name FROM {$t_purchases} p LEFT JOIN {$t_suppliers} s ON s.id = p.supplier_id WHERE p.id = %d LIMIT 1", $id ), // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		ARRAY_A
	);
	if ( ! $row ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'فاکتور خرید یافت نشد.' ), 404 );
	}
	$items = taraz_proc_load_purchase_items( array( $id ) );
	return new WP_REST_Response( array( 'ok' => true, 'purchase' => taraz_proc_format_purchase( $row, $items[ $id ] ?? array() ) ), 200 );
}

function taraz_proc_insert_items( $purchase_id, array $calc_items, $now ) {
	global $wpdb;
	$t_items = taraz_table( 'purchase_items' );
	foreach ( $calc_items as $it ) {
		$wc_pid_sql = $it['wc_product_id'] !== null ? (string) absint( $it['wc_product_id'] ) : 'NULL';
		$sku_sql    = $it['sku'] !== null ? $wpdb->prepare( '%s', $it['sku'] ) : 'NULL';
		$wpdb->query(
			$wpdb->prepare(
				"INSERT INTO {$t_items} (purchase_id, wc_product_id, product_name, sku, quantity, unit_price, discount_amount, line_total, allocated_shipping, allocated_other_costs, landed_unit_cost, created_at, updated_at)
				 VALUES (%d, {$wc_pid_sql}, %s, {$sku_sql}, %f, %f, %f, %f, %f, %f, %f, %s, %s)", // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
				absint( $purchase_id ),
				$it['product_name'],
				$it['quantity'],
				$it['unit_price'],
				$it['discount_amount'],
				$it['line_total'],
				$it['allocated_shipping'],
				$it['allocated_other_costs'],
				$it['landed_unit_cost'],
				$now,
				$now
			)
		);
	}
}

function taraz_proc_rest_create_purchase( WP_REST_Request $request ) {
	global $wpdb;
	$t_purchases = taraz_table( 'purchases' );
	$t_suppliers = taraz_table( 'suppliers' );
	$t_payments  = taraz_table( 'supplier_payments' );
	$user_id     = get_current_user_id();
	$body        = $request->get_json_params();

	if ( ! is_array( $body ) ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'بدنه درخواست نامعتبر است.' ), 400 );
	}
	$supplier_id = absint( $body['supplierId'] ?? 0 );
	$sup_exists  = $supplier_id > 0 ? $wpdb->get_var( $wpdb->prepare( "SELECT id FROM {$t_suppliers} WHERE id = %d LIMIT 1", $supplier_id ) ) : null; // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
	if ( ! $sup_exists ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'تأمین‌کننده انتخاب‌شده معتبر نیست.' ), 400 );
	}
	$raw_items = isset( $body['items'] ) && is_array( $body['items'] ) ? $body['items'] : array();
	$inv_disc  = max( 0.0, (float) ( taraz_finance_sanitize_amount( $body['discountTotal'] ?? 0 ) ?? 0 ) );
	$ship      = max( 0.0, (float) ( taraz_finance_sanitize_amount( $body['shippingCost'] ?? 0 ) ?? 0 ) );
	$other     = max( 0.0, (float) ( taraz_finance_sanitize_amount( $body['otherCosts'] ?? 0 ) ?? 0 ) );
	$calc      = taraz_proc_calculate_invoice_totals( $raw_items, $inv_disc, $ship, $other );

	if ( empty( $calc['items'] ) ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'حداقل یک قلم کالای معتبر برای فاکتور الزامی است.' ), 400 );
	}

	$purchase_date = taraz_finance_valid_date( $body['purchaseDate'] ?? '' );
	if ( $purchase_date === '' ) {
		$purchase_date = taraz_store_today();
	}
	$status = sanitize_key( (string) ( $body['status'] ?? 'confirmed' ) );
	if ( ! in_array( $status, array( 'draft', 'confirmed', 'paid' ), true ) ) {
		$status = 'confirmed';
	}
	$initial_paid = max( 0.0, (float) ( taraz_finance_sanitize_amount( $body['paidAmount'] ?? 0 ) ?? 0 ) );
	if ( $status === 'paid' && $initial_paid <= 0 ) {
		$initial_paid = $calc['grand_total'];
	}
	$initial_paid = min( $initial_paid, $calc['grand_total'] );
	$balance_due  = round( max( 0.0, $calc['grand_total'] - $initial_paid ), 2 );
	if ( $status === 'confirmed' && $calc['grand_total'] > 0 && $balance_due <= 0.01 ) {
		$status = 'paid';
	}

	$idem_key = taraz_finance_get_idempotency_key( $request );
	$idem     = taraz_finance_idempotency_replay_or_reserve( $idem_key, '/procurement/purchases', $user_id, $body );
	if ( $idem['action'] === 'response' ) {
		return $idem['response'];
	}

	$now      = gmdate( 'Y-m-d H:i:s' );
	$currency = taraz_finance_store_currency();
	$inv_no   = mb_substr( trim( sanitize_text_field( (string) ( $body['invoiceNumber'] ?? '' ) ) ), 0, 100 );
	$notes    = mb_substr( trim( sanitize_textarea_field( (string) ( $body['notes'] ?? '' ) ) ), 0, 2000 );

	$wpdb->insert(
		$t_purchases,
		array(
			'supplier_id'       => $supplier_id,
			'invoice_number'    => $inv_no,
			'purchase_date'     => $purchase_date,
			'status'            => $status,
			'subtotal'          => $calc['subtotal'],
			'discount_total'    => $calc['discount_total'],
			'shipping_cost'     => $calc['shipping_cost'],
			'other_costs'       => $calc['other_costs'],
			'grand_total'       => $calc['grand_total'],
			'paid_amount'       => round( $initial_paid, 2 ),
			'balance_due'       => $balance_due,
			'currency'          => $currency,
			'notes'             => $notes,
			'linked_expense_id' => null,
			'revision_of_id'    => null,
			'deleted_at'        => null,
			'version'           => 1,
			'idempotency_key'   => $idem_key !== '' ? $idem_key : null,
			'created_by'        => $user_id,
			'updated_by'        => null,
			'created_at'        => $now,
			'updated_at'        => $now,
		),
		array( '%d', '%s', '%s', '%s', '%f', '%f', '%f', '%f', '%f', '%f', '%f', '%s', '%s', '%s', '%s', '%s', '%d', '%s', '%d', '%s', '%s', '%s' )
	);
	$purchase_id = (int) $wpdb->insert_id;
	taraz_proc_insert_items( $purchase_id, $calc['items'], $now );

	// Optional initial payment recorded as a real supplier payment row (never an operating expense).
	if ( $initial_paid > 0 && in_array( $status, array( 'confirmed', 'paid' ), true ) ) {
		$method = sanitize_key( (string) ( $body['paymentMethod'] ?? 'bank_transfer' ) );
		if ( ! in_array( $method, taraz_proc_allowed_payment_methods(), true ) ) {
			$method = 'bank_transfer';
		}
		$wpdb->insert(
			$t_payments,
			array(
				'purchase_id'     => $purchase_id,
				'supplier_id'     => $supplier_id,
				'amount'          => round( $initial_paid, 2 ),
				'payment_date'    => $purchase_date,
				'payment_method'  => $method,
				'reference_code'  => mb_substr( trim( sanitize_text_field( (string) ( $body['paymentReference'] ?? '' ) ) ), 0, 100 ),
				'notes'           => 'پرداخت هم‌زمان با ثبت فاکتور خرید',
				'deleted_at'      => null,
				'version'         => 1,
				'idempotency_key' => $idem_key !== '' ? ( $idem_key . ':initpay' ) : null,
				'created_by'      => $user_id,
				'updated_by'      => null,
				'created_at'      => $now,
				'updated_at'      => $now,
			),
			array( '%d', '%d', '%f', '%s', '%s', '%s', '%s', '%s', '%d', '%s', '%d', '%s', '%s', '%s' )
		);
	}

	taraz_proc_sync_linked_expense( $purchase_id, $user_id );
	taraz_audit_log(
		'procurement_purchase_created',
		'فاکتور خرید جدید ثبت شد: ' . ( $inv_no !== '' ? $inv_no : "#{$purchase_id}" ),
		array(
			'actor_user_id' => $user_id,
			'entity_type'   => 'purchase',
			'entity_id'     => $purchase_id,
			'context'       => array( 'grandTotal' => $calc['grand_total'], 'status' => $status, 'itemCount' => count( $calc['items'] ) ),
		)
	);

	$row   = $wpdb->get_row( $wpdb->prepare( "SELECT p.*, s.name AS supplier_name FROM {$t_purchases} p LEFT JOIN {$t_suppliers} s ON s.id = p.supplier_id WHERE p.id = %d", $purchase_id ), ARRAY_A ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
	$items = taraz_proc_load_purchase_items( array( $purchase_id ) );
	$resp  = array( 'ok' => true, 'purchase' => taraz_proc_format_purchase( $row, $items[ $purchase_id ] ?? array() ) );

	if ( $idem['action'] === 'acquired' ) {
		taraz_idempotency_complete( $idem_key, '/procurement/purchases', $user_id, $idem['hash'], $resp, 200 );
	}
	return new WP_REST_Response( $resp, 200 );
}

function taraz_proc_rest_update_purchase( WP_REST_Request $request ) {
	global $wpdb;
	$id          = absint( $request->get_param( 'id' ) );
	$t_purchases = taraz_table( 'purchases' );
	$t_items     = taraz_table( 'purchase_items' );
	$t_suppliers = taraz_table( 'suppliers' );
	$user_id     = get_current_user_id();
	$body        = $request->get_json_params();

	if ( $id <= 0 || ! is_array( $body ) ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'درخواست نامعتبر است.' ), 400 );
	}
	$existing = $wpdb->get_row( $wpdb->prepare( "SELECT * FROM {$t_purchases} WHERE id = %d LIMIT 1", $id ), ARRAY_A ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
	if ( ! $existing ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'فاکتور خرید یافت نشد.' ), 404 );
	}
	if ( ! taraz_current_user_is_owner() && (int) $existing['created_by'] !== $user_id ) {
		return new WP_REST_Response( array( 'ok' => false, 'code' => 'forbidden', 'error' => 'ویرایش فاکتور سایر کاربران فقط برای مالک مجاز است.' ), 403 );
	}
	$cur_ver = max( 1, (int) ( $existing['version'] ?? 1 ) );
	if ( isset( $body['expectedVersion'] ) && absint( $body['expectedVersion'] ) !== $cur_ver ) {
		return new WP_REST_Response(
			array( 'ok' => false, 'code' => 'version_conflict', 'error' => 'این فاکتور توسط نشست دیگری تغییر کرده است. لطفاً تازه‌سازی کنید.' ),
			409
		);
	}

	$raw_items = isset( $body['items'] ) && is_array( $body['items'] ) ? $body['items'] : array();
	$inv_disc  = array_key_exists( 'discountTotal', $body ) ? max( 0.0, (float) ( taraz_finance_sanitize_amount( $body['discountTotal'] ) ?? 0 ) ) : 0.0;
	$ship      = array_key_exists( 'shippingCost', $body ) ? max( 0.0, (float) ( taraz_finance_sanitize_amount( $body['shippingCost'] ) ?? 0 ) ) : (float) $existing['shipping_cost'];
	$other     = array_key_exists( 'otherCosts', $body ) ? max( 0.0, (float) ( taraz_finance_sanitize_amount( $body['otherCosts'] ) ?? 0 ) ) : (float) $existing['other_costs'];
	$calc      = taraz_proc_calculate_invoice_totals( $raw_items, $inv_disc, $ship, $other );
	if ( empty( $calc['items'] ) ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'حداقل یک قلم کالای معتبر الزامی است.' ), 400 );
	}

	$supplier_id = ! empty( $body['supplierId'] ) ? absint( $body['supplierId'] ) : (int) $existing['supplier_id'];
	$date        = ! empty( $body['purchaseDate'] ) ? ( taraz_finance_valid_date( $body['purchaseDate'] ) ?: (string) $existing['purchase_date'] ) : (string) $existing['purchase_date'];
	$inv_no      = array_key_exists( 'invoiceNumber', $body ) ? mb_substr( trim( sanitize_text_field( (string) $body['invoiceNumber'] ) ), 0, 100 ) : (string) $existing['invoice_number'];
	$notes       = array_key_exists( 'notes', $body ) ? mb_substr( trim( sanitize_textarea_field( (string) $body['notes'] ) ), 0, 2000 ) : (string) $existing['notes'];
	$now         = gmdate( 'Y-m-d H:i:s' );

	// Preserve previous grand_total & items snapshot in Audit Log before applying revision.
	$old_items = taraz_proc_load_purchase_items( array( $id ) );
	$wpdb->query(
		$wpdb->prepare(
			"UPDATE {$t_purchases} SET supplier_id = %d, invoice_number = %s, purchase_date = %s, subtotal = %f, discount_total = %f, shipping_cost = %f, other_costs = %f, grand_total = %f, notes = %s, version = version + 1, updated_by = %d, updated_at = %s WHERE id = %d AND version = %d", // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
			$supplier_id,
			$inv_no,
			$date,
			$calc['subtotal'],
			$calc['discount_total'],
			$calc['shipping_cost'],
			$calc['other_costs'],
			$calc['grand_total'],
			$notes,
			$user_id,
			$now,
			$id,
			$cur_ver
		)
	);
	$wpdb->delete( $t_items, array( 'purchase_id' => $id ), array( '%d' ) );
	taraz_proc_insert_items( $id, $calc['items'], $now );
	taraz_proc_recalculate_payment_balance( $id, $user_id );
	taraz_proc_sync_linked_expense( $id, $user_id );

	taraz_audit_log(
		'procurement_purchase_updated',
		'اصلاح فاکتور خرید: ' . ( $inv_no !== '' ? $inv_no : "#{$id}" ),
		array(
			'actor_user_id' => $user_id,
			'entity_type'   => 'purchase',
			'entity_id'     => $id,
			'context'       => array(
				'previousGrandTotal' => (float) $existing['grand_total'],
				'newGrandTotal'      => $calc['grand_total'],
				'previousItems'      => $old_items[ $id ] ?? array(),
			),
		)
	);

	$row   = $wpdb->get_row( $wpdb->prepare( "SELECT p.*, s.name AS supplier_name FROM {$t_purchases} p LEFT JOIN {$t_suppliers} s ON s.id = p.supplier_id WHERE p.id = %d", $id ), ARRAY_A ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
	$items = taraz_proc_load_purchase_items( array( $id ) );
	return new WP_REST_Response( array( 'ok' => true, 'purchase' => taraz_proc_format_purchase( $row, $items[ $id ] ?? array() ) ), 200 );
}

function taraz_proc_rest_change_purchase_status( WP_REST_Request $request ) {
	global $wpdb;
	$id          = absint( $request->get_param( 'id' ) );
	$t_purchases = taraz_table( 'purchases' );
	$t_suppliers = taraz_table( 'suppliers' );
	$user_id     = get_current_user_id();
	$body        = $request->get_json_params();
	$next_status = sanitize_key( (string) ( $body['status'] ?? '' ) );

	if ( ! in_array( $next_status, taraz_proc_allowed_statuses(), true ) ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'وضعیت فاکتور نامعتبر است.' ), 400 );
	}
	if ( $next_status === 'cancelled' && ! taraz_current_user_is_owner() ) {
		return new WP_REST_Response( array( 'ok' => false, 'code' => 'forbidden', 'error' => 'لغو فاکتور ثبت‌شده فقط برای مالک مجاز است.' ), 403 );
	}

	$existing = $wpdb->get_row( $wpdb->prepare( "SELECT * FROM {$t_purchases} WHERE id = %d LIMIT 1", $id ), ARRAY_A ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
	if ( ! $existing ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'فاکتور خرید یافت نشد.' ), 404 );
	}
	$cur_ver = max( 1, (int) ( $existing['version'] ?? 1 ) );
	if ( isset( $body['expectedVersion'] ) && absint( $body['expectedVersion'] ) !== $cur_ver ) {
		return new WP_REST_Response( array( 'ok' => false, 'code' => 'version_conflict', 'error' => 'نسخه فاکتور تغییر کرده است.' ), 409 );
	}

	$wpdb->query(
		$wpdb->prepare(
			"UPDATE {$t_purchases} SET status = %s, version = version + 1, updated_by = %d, updated_at = %s WHERE id = %d AND version = %d", // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
			$next_status,
			$user_id,
			gmdate( 'Y-m-d H:i:s' ),
			$id,
			$cur_ver
		)
	);
	if ( $next_status !== 'cancelled' ) {
		taraz_proc_recalculate_payment_balance( $id, $user_id );
	}
	taraz_proc_sync_linked_expense( $id, $user_id );

	taraz_audit_log(
		'procurement_purchase_status_changed',
		"تغییر وضعیت فاکتور #{$id} از {$existing['status']} به {$next_status}",
		array( 'actor_user_id' => $user_id, 'entity_type' => 'purchase', 'entity_id' => $id )
	);

	$row   = $wpdb->get_row( $wpdb->prepare( "SELECT p.*, s.name AS supplier_name FROM {$t_purchases} p LEFT JOIN {$t_suppliers} s ON s.id = p.supplier_id WHERE p.id = %d", $id ), ARRAY_A ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
	$items = taraz_proc_load_purchase_items( array( $id ) );
	return new WP_REST_Response( array( 'ok' => true, 'purchase' => taraz_proc_format_purchase( $row, $items[ $id ] ?? array() ) ), 200 );
}

function taraz_proc_rest_purchase_history( WP_REST_Request $request ) {
	$id = absint( $request->get_param( 'id' ) );
	return new WP_REST_Response( array( 'ok' => true, 'history' => taraz_finance_fetch_history( 'purchase', $id ) ), 200 );
}

function taraz_proc_rest_list_payments( WP_REST_Request $request ) {
	global $wpdb;
	$t_payments  = taraz_table( 'supplier_payments' );
	$t_suppliers = taraz_table( 'suppliers' );
	$t_purchases = taraz_table( 'purchases' );

	$where  = array( 'pm.deleted_at IS NULL' );
	$params = array();
	$sup_id = absint( $request->get_param( 'supplier_id' ) );
	if ( $sup_id > 0 ) {
		$where[]  = 'pm.supplier_id = %d';
		$params[] = $sup_id;
	}
	$pur_id = absint( $request->get_param( 'purchase_id' ) );
	if ( $pur_id > 0 ) {
		$where[]  = 'pm.purchase_id = %d';
		$params[] = $pur_id;
	}
	$where_sql = implode( ' AND ', $where );
	$sql       = "SELECT pm.*, s.name AS supplier_name, p.invoice_number FROM {$t_payments} pm LEFT JOIN {$t_suppliers} s ON s.id = pm.supplier_id LEFT JOIN {$t_purchases} p ON p.id = pm.purchase_id WHERE {$where_sql} ORDER BY pm.payment_date DESC, pm.id DESC LIMIT 400"; // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
	$rows      = ! empty( $params ) ? $wpdb->get_results( $wpdb->prepare( $sql, ...$params ), ARRAY_A ) : $wpdb->get_results( $sql, ARRAY_A ); // phpcs:ignore WordPress.DB.PreparedSQL.NotPrepared

	$out = array();
	foreach ( is_array( $rows ) ? $rows : array() as $r ) {
		$out[] = taraz_proc_format_payment( $r );
	}
	return new WP_REST_Response( array( 'ok' => true, 'payments' => $out ), 200 );
}

function taraz_proc_rest_create_payment( WP_REST_Request $request ) {
	global $wpdb;
	$purchase_id = absint( $request->get_param( 'id' ) );
	$t_purchases = taraz_table( 'purchases' );
	$t_payments  = taraz_table( 'supplier_payments' );
	$t_suppliers = taraz_table( 'suppliers' );
	$user_id     = get_current_user_id();
	$body        = $request->get_json_params();

	if ( $purchase_id <= 0 || ! is_array( $body ) ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'درخواست نامعتبر است.' ), 400 );
	}
	$purchase = $wpdb->get_row( $wpdb->prepare( "SELECT * FROM {$t_purchases} WHERE id = %d AND deleted_at IS NULL LIMIT 1", $purchase_id ), ARRAY_A ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
	if ( ! $purchase ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'فاکتور خرید یافت نشد.' ), 404 );
	}
	if ( $purchase['status'] === 'cancelled' || $purchase['status'] === 'draft' ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'ثبت پرداخت فقط برای فاکتورهای ثبت‌شده مجاز است.' ), 400 );
	}
	$amount = taraz_finance_sanitize_amount( $body['amount'] ?? null );
	if ( $amount === null || $amount <= 0 ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'مبلغ پرداخت باید عدد مثبت باشد.' ), 400 );
	}

	$idem_key = taraz_finance_get_idempotency_key( $request );
	$idem     = taraz_finance_idempotency_replay_or_reserve( $idem_key, "/procurement/purchases/{$purchase_id}/payments", $user_id, $body );
	if ( $idem['action'] === 'response' ) {
		return $idem['response'];
	}

	$pay_date = taraz_finance_valid_date( $body['paymentDate'] ?? '' ) ?: taraz_store_today();
	$method   = sanitize_key( (string) ( $body['paymentMethod'] ?? 'bank_transfer' ) );
	if ( ! in_array( $method, taraz_proc_allowed_payment_methods(), true ) ) {
		$method = 'bank_transfer';
	}
	$ref   = mb_substr( trim( sanitize_text_field( (string) ( $body['referenceCode'] ?? '' ) ) ), 0, 100 );
	$notes = mb_substr( trim( sanitize_textarea_field( (string) ( $body['notes'] ?? '' ) ) ), 0, 1000 );
	$now   = gmdate( 'Y-m-d H:i:s' );

	$wpdb->insert(
		$t_payments,
		array(
			'purchase_id'     => $purchase_id,
			'supplier_id'     => (int) $purchase['supplier_id'],
			'amount'          => $amount,
			'payment_date'    => $pay_date,
			'payment_method'  => $method,
			'reference_code'  => $ref,
			'notes'           => $notes,
			'deleted_at'      => null,
			'version'         => 1,
			'idempotency_key' => $idem_key !== '' ? $idem_key : null,
			'created_by'      => $user_id,
			'updated_by'      => null,
			'created_at'      => $now,
			'updated_at'      => $now,
		),
		array( '%d', '%d', '%f', '%s', '%s', '%s', '%s', '%s', '%d', '%s', '%d', '%s', '%s', '%s' )
	);
	$pay_id = (int) $wpdb->insert_id;

	// Recompute debt balance ONLY — NEVER create an expense row in `taraz_expenses`.
	taraz_proc_recalculate_payment_balance( $purchase_id, $user_id );

	taraz_audit_log(
		'procurement_payment_created',
		"ثبت پرداخت تأمین‌کننده به مبلغ {$amount} برای فاکتور #{$purchase_id}",
		array( 'actor_user_id' => $user_id, 'entity_type' => 'purchase', 'entity_id' => $purchase_id, 'context' => array( 'paymentId' => $pay_id, 'amount' => $amount ) )
	);

	$pay_row = $wpdb->get_row( $wpdb->prepare( "SELECT pm.*, s.name AS supplier_name, p.invoice_number FROM {$t_payments} pm LEFT JOIN {$t_suppliers} s ON s.id = pm.supplier_id LEFT JOIN {$t_purchases} p ON p.id = pm.purchase_id WHERE pm.id = %d", $pay_id ), ARRAY_A ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
	$pur_row = $wpdb->get_row( $wpdb->prepare( "SELECT p.*, s.name AS supplier_name FROM {$t_purchases} p LEFT JOIN {$t_suppliers} s ON s.id = p.supplier_id WHERE p.id = %d", $purchase_id ), ARRAY_A ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
	$items   = taraz_proc_load_purchase_items( array( $purchase_id ) );
	$resp    = array(
		'ok'       => true,
		'payment'  => taraz_proc_format_payment( $pay_row ),
		'purchase' => taraz_proc_format_purchase( $pur_row, $items[ $purchase_id ] ?? array() ),
	);
	if ( $idem['action'] === 'acquired' ) {
		taraz_idempotency_complete( $idem_key, "/procurement/purchases/{$purchase_id}/payments", $user_id, $idem['hash'], $resp, 200 );
	}
	return new WP_REST_Response( $resp, 200 );
}

function taraz_proc_rest_delete_payment( WP_REST_Request $request ) {
	global $wpdb;
	if ( ! taraz_current_user_is_owner() ) {
		return new WP_REST_Response( array( 'ok' => false, 'code' => 'forbidden', 'error' => 'حذف پرداخت فقط برای مالک فروشگاه مجاز است.' ), 403 );
	}
	$id         = absint( $request->get_param( 'id' ) );
	$t_payments = taraz_table( 'supplier_payments' );
	$user_id    = get_current_user_id();
	$row        = $wpdb->get_row( $wpdb->prepare( "SELECT * FROM {$t_payments} WHERE id = %d AND deleted_at IS NULL LIMIT 1", $id ), ARRAY_A ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
	if ( ! $row ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'پرداخت یافت نشد.' ), 404 );
	}
	$wpdb->query(
		$wpdb->prepare(
			"UPDATE {$t_payments} SET deleted_at = %s, version = version + 1, updated_by = %d, updated_at = %s WHERE id = %d", // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
			gmdate( 'Y-m-d H:i:s' ),
			$user_id,
			gmdate( 'Y-m-d H:i:s' ),
			$id
		)
	);
	taraz_proc_recalculate_payment_balance( (int) $row['purchase_id'], $user_id );
	taraz_audit_log(
		'procurement_payment_deleted',
		"حذف نرم پرداخت #{$id} از فاکتور #{$row['purchase_id']}",
		array( 'actor_user_id' => $user_id, 'entity_type' => 'purchase', 'entity_id' => $row['purchase_id'] )
	);
	return new WP_REST_Response( array( 'ok' => true, 'paymentId' => $id, 'purchaseId' => (int) $row['purchase_id'] ), 200 );
}

function taraz_proc_rest_product_cost_history() {
	global $wpdb;
	$t_items     = taraz_table( 'purchase_items' );
	$t_purchases = taraz_table( 'purchases' );
	$t_suppliers = taraz_table( 'suppliers' );

	$rows = $wpdb->get_results(
		"SELECT i.*, p.invoice_number, p.purchase_date, p.supplier_id, s.name AS supplier_name
		 FROM {$t_items} i
		 INNER JOIN {$t_purchases} p ON p.id = i.purchase_id
		 LEFT JOIN {$t_suppliers} s ON s.id = p.supplier_id
		 WHERE p.deleted_at IS NULL AND p.status IN ('confirmed', 'paid')
		 ORDER BY p.purchase_date DESC, i.id DESC
		 LIMIT 1000", // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		ARRAY_A
	);
	$out = array();
	foreach ( is_array( $rows ) ? $rows : array() as $r ) {
		$out[] = array(
			'purchaseId'     => (int) $r['purchase_id'],
			'invoiceNumber'  => (string) ( $r['invoice_number'] ?? '' ),
			'purchaseDate'   => (string) $r['purchase_date'],
			'supplierId'     => (int) $r['supplier_id'],
			'supplierName'   => (string) ( $r['supplier_name'] ?? '' ),
			'wcProductId'    => $r['wc_product_id'] !== null ? (int) $r['wc_product_id'] : null,
			'productName'    => (string) $r['product_name'],
			'sku'            => (string) ( $r['sku'] ?? '' ),
			'quantity'       => round( (float) $r['quantity'], 3 ),
			'unitPrice'      => round( (float) $r['unit_price'], 2 ),
			'landedUnitCost' => round( (float) $r['landed_unit_cost'], 2 ),
		);
	}
	return new WP_REST_Response( array( 'ok' => true, 'history' => $out ), 200 );
}

/**
 * Fill ONLY missing `unit_purchase_cost` entries in `taraz_order_item_costs`
 * using the latest landed unit cost per WooCommerce product ID from confirmed/paid purchases.
 * Never overwrites manual overrides and never touches WooCommerce prices or stock.
 */
function taraz_proc_rest_apply_costs_to_orders( WP_REST_Request $request ) {
	global $wpdb;
	$t_items      = taraz_table( 'purchase_items' );
	$t_purchases  = taraz_table( 'purchases' );
	$t_item_costs = taraz_table( 'order_item_costs' );
	$user_id      = get_current_user_id();
	$now          = gmdate( 'Y-m-d H:i:s' );
	$currency     = taraz_finance_store_currency();

	$latest_rows = $wpdb->get_results(
		"SELECT i.wc_product_id, i.landed_unit_cost, p.purchase_date, i.id
		 FROM {$t_items} i
		 INNER JOIN {$t_purchases} p ON p.id = i.purchase_id
		 WHERE p.deleted_at IS NULL
		   AND p.status IN ('confirmed', 'paid')
		   AND i.wc_product_id IS NOT NULL
		   AND i.landed_unit_cost > 0
		 ORDER BY p.purchase_date DESC, i.id DESC", // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		ARRAY_A
	);
	$cost_by_product = array();
	foreach ( is_array( $latest_rows ) ? $latest_rows : array() as $lr ) {
		$pid = (int) $lr['wc_product_id'];
		if ( ! isset( $cost_by_product[ $pid ] ) ) {
			$cost_by_product[ $pid ] = round( (float) $lr['landed_unit_cost'], 2 );
		}
	}

	if ( empty( $cost_by_product ) ) {
		return new WP_REST_Response( array( 'ok' => true, 'updatedCount' => 0 ), 200 );
	}

	// Query recent HPOS-compatible orders.
	$orders = wc_get_orders(
		array(
			'limit'   => 200,
			'orderby' => 'date',
			'order'   => 'DESC',
		)
	);
	$updated = 0;
	foreach ( $orders as $order ) {
		if ( ! $order instanceof WC_Order ) {
			continue;
		}
		$order_id = (int) $order->get_id();
		foreach ( $order->get_items() as $item ) {
			if ( ! $item instanceof WC_Order_Item_Product ) {
				continue;
			}
			$pid = (int) $item->get_product_id();
			if ( ! isset( $cost_by_product[ $pid ] ) ) {
				continue;
			}
			$existing = $wpdb->get_row(
				$wpdb->prepare(
					"SELECT id, unit_purchase_cost FROM {$t_item_costs} WHERE order_id = %d AND product_id = %d LIMIT 1", // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
					$order_id,
					$pid
				),
				ARRAY_A
			);
			if ( $existing && $existing['unit_purchase_cost'] !== null ) {
				continue; // Preserve manually set or previously filled costs.
			}
			$qty = max( 1, (int) $item->get_quantity() );
			if ( $existing ) {
				$wpdb->query(
					$wpdb->prepare(
						"UPDATE {$t_item_costs} SET unit_purchase_cost = %f, source = 'purchase_invoice', updated_by = %d, updated_at = %s WHERE id = %d", // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
						$cost_by_product[ $pid ],
						$user_id,
						$now,
						(int) $existing['id']
					)
				);
			} else {
				$wpdb->insert(
					$t_item_costs,
					array(
						'order_id'           => $order_id,
						'product_id'         => $pid,
						'order_item_id'      => (int) $item->get_id(),
						'unit_purchase_cost' => $cost_by_product[ $pid ],
						'quantity'           => $qty,
						'currency'           => $currency,
						'source'             => 'purchase_invoice',
						'updated_by'         => $user_id,
						'updated_at'         => $now,
					),
					array( '%d', '%d', '%d', '%f', '%d', '%s', '%s', '%d', '%s' )
				);
			}
			$updated++;
		}
	}

	taraz_audit_log(
		'procurement_costs_applied_to_orders',
		"اعمال آخرین بهای تمام‌شده خرید روی {$updated} قلم سفارش بدون قیمت خرید.",
		array( 'actor_user_id' => $user_id, 'entity_type' => 'procurement', 'entity_id' => 'sync' )
	);

	return new WP_REST_Response( array( 'ok' => true, 'updatedCount' => $updated ), 200 );
}
