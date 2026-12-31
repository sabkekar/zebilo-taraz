<?php
/**
 * Stage 5: Internal Warehouse Ledger, Waste/Discrepancy Tracking,
 * Purchase Receipts, Order Dispatch/Return, and Read-Only WC Reconciliation
 * for Taraz (تراز).
 *
 * Strictly guarantees:
 * - Zero mutation of WooCommerce product stock quantities or selling prices.
 * - Zero interaction with, or duplication of, the independent Okala 3-hour sync.
 * - Immutable append-only ledger: errors are resolved via corrective reversing entries.
 * - Unique `reference_line_key` guards prevent duplicate purchase receipts and duplicate order dispatches.
 * - Read-only Okala sync metadata returns null when no report exists (never invents timestamps).
 * - Compatible with WordPress 6.0+ / PHP 7.4+ / WooCommerce HPOS.
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

function taraz_inv_allowed_movement_types() {
	return array(
		'purchase_in',
		'purchase_reversal',
		'order_out',
		'return_in',
		'waste_out',
		'adjustment_in',
		'adjustment_out',
	);
}

function taraz_inv_direction_for_type( $type ) {
	switch ( $type ) {
		case 'purchase_in':
		case 'return_in':
		case 'adjustment_in':
			return 'in';
		case 'purchase_reversal':
		case 'order_out':
		case 'waste_out':
		case 'adjustment_out':
		default:
			return 'out';
	}
}

function taraz_inv_allowed_issue_types() {
	return array(
		'damaged',
		'expired',
		'shortage',
		'count_mismatch',
		'entry_error',
		'other',
	);
}

function taraz_inv_allowed_issue_statuses() {
	return array( 'open', 'investigating', 'resolved', 'dismissed' );
}

function taraz_inv_idempotency_acquire( $key, $endpoint, $user_id, $payload ) {
	if ( $key === '' ) {
		return array( 'action' => 'proceed', 'hash' => '' );
	}
	$hash = taraz_idempotency_hash( $endpoint, $payload );
	$res  = taraz_idempotency_acquire( $key, $endpoint, $user_id, $hash );
	$st   = isset( $res['state'] ) ? (string) $res['state'] : '';

	if ( $st === 'replay' ) {
		return array(
			'action'   => 'response',
			'response' => new WP_REST_Response( $res['response'], (int) ( $res['httpStatus'] ?? 200 ) ),
		);
	}
	if ( $st === 'conflict' ) {
		return array(
			'action'   => 'response',
			'response' => new WP_REST_Response(
				array(
					'ok'    => false,
					'code'  => 'idempotency_key_conflict',
					'error' => isset( $res['error'] ) ? (string) $res['error'] : 'کلید یکتایی قبلاً با بدنه متفاوت استفاده شده است.',
				),
				409
			),
		);
	}
	if ( $st === 'in_progress' ) {
		$resp = new WP_REST_Response(
			array(
				'ok'    => false,
				'code'  => 'request_in_progress',
				'error' => isset( $res['error'] ) ? (string) $res['error'] : 'این درخواست هم‌اکنون در حال پردازش است.',
			),
			409
		);
		$resp->header( 'Retry-After', (string) ( $res['retryAfter'] ?? 2 ) );
		return array( 'action' => 'response', 'response' => $resp );
	}
	if ( $st === 'acquired' ) {
		return array( 'action' => 'acquired', 'hash' => $hash );
	}
	return array( 'action' => 'proceed', 'hash' => '' );
}

function taraz_inv_sanitize_qty( $raw ) {
	if ( $raw === null || $raw === '' || ! is_numeric( $raw ) ) {
		return null;
	}
	$val = (float) $raw;
	if ( ! is_finite( $val ) || $val <= 0 || $val > 1000000 ) {
		return null;
	}
	return round( $val, 3 );
}

function taraz_inv_parse_datetime_utc( $raw ) {
	$str = trim( (string) $raw );
	if ( $str !== '' ) {
		$ts = strtotime( $str );
		if ( $ts !== false && $ts > 0 ) {
			return gmdate( 'Y-m-d H:i:s', $ts );
		}
	}
	return gmdate( 'Y-m-d H:i:s' );
}

function taraz_inv_day_from_utc( $utc_mysql ) {
	try {
		$dt = new DateTimeImmutable( $utc_mysql, new DateTimeZone( 'UTC' ) );
		return $dt->setTimezone( taraz_store_timezone() )->format( 'Y-m-d' );
	} catch ( Exception $e ) {
		return taraz_store_today();
	}
}

function taraz_inv_format_movement( array $row ) {
	return array(
		'id'                 => (int) $row['id'],
		'wcProductId'        => $row['wc_product_id'] !== null ? (int) $row['wc_product_id'] : null,
		'productName'        => (string) $row['product_name'],
		'sku'                => (string) ( $row['sku'] ?? '' ),
		'movementType'       => (string) $row['movement_type'],
		'direction'          => (string) $row['direction'],
		'quantity'           => round( (float) $row['quantity'], 3 ),
		'movementDate'       => gmdate( 'c', strtotime( (string) $row['movement_date'] . ' UTC' ) ?: time() ),
		'movementDay'        => (string) $row['movement_day'],
		'referenceType'      => (string) ( $row['reference_type'] ?? 'manual' ),
		'referenceId'        => $row['reference_id'] !== null ? (int) $row['reference_id'] : null,
		'referenceCode'      => (string) ( $row['reference_code'] ?? '' ),
		'reversesMovementId' => $row['reverses_movement_id'] !== null ? (int) $row['reverses_movement_id'] : null,
		'status'             => (string) ( $row['status'] ?? 'posted' ),
		'notes'              => (string) ( $row['notes'] ?? '' ),
		'version'            => max( 1, (int) ( $row['version'] ?? 1 ) ),
		'createdBy'          => (int) ( $row['created_by'] ?? 0 ),
		'createdByName'      => taraz_finance_user_display_name( (int) ( $row['created_by'] ?? 0 ) ),
		'createdAt'          => gmdate( 'c', strtotime( (string) $row['created_at'] . ' UTC' ) ?: time() ),
		'updatedAt'          => gmdate( 'c', strtotime( (string) $row['updated_at'] . ' UTC' ) ?: time() ),
	);
}

function taraz_inv_format_issue( array $row ) {
	return array(
		'id'               => (int) $row['id'],
		'wcProductId'      => $row['wc_product_id'] !== null ? (int) $row['wc_product_id'] : null,
		'productName'      => (string) $row['product_name'],
		'sku'              => (string) ( $row['sku'] ?? '' ),
		'issueType'        => (string) $row['issue_type'],
		'quantity'         => round( (float) $row['quantity'], 3 ),
		'description'      => (string) $row['description'],
		'attachmentId'     => $row['attachment_id'] !== null ? (int) $row['attachment_id'] : null,
		'attachmentUrl'    => (string) ( $row['attachment_url'] ?? '' ),
		'status'           => (string) ( $row['status'] ?? 'open' ),
		'resolutionNote'   => (string) ( $row['resolution_note'] ?? '' ),
		'linkedMovementId' => $row['linked_movement_id'] !== null ? (int) $row['linked_movement_id'] : null,
		'reportedAt'       => gmdate( 'c', strtotime( (string) $row['reported_at'] . ' UTC' ) ?: time() ),
		'resolvedBy'       => $row['resolved_by'] !== null ? (int) $row['resolved_by'] : null,
		'resolvedByName'   => $row['resolved_by'] !== null ? taraz_finance_user_display_name( (int) $row['resolved_by'] ) : null,
		'resolvedAt'       => ! empty( $row['resolved_at'] ) ? gmdate( 'c', strtotime( (string) $row['resolved_at'] . ' UTC' ) ?: time() ) : null,
		'version'          => max( 1, (int) ( $row['version'] ?? 1 ) ),
		'createdBy'        => (int) ( $row['created_by'] ?? 0 ),
		'createdByName'    => taraz_finance_user_display_name( (int) ( $row['created_by'] ?? 0 ) ),
		'createdAt'        => gmdate( 'c', strtotime( (string) $row['created_at'] . ' UTC' ) ?: time() ),
		'updatedAt'        => gmdate( 'c', strtotime( (string) $row['updated_at'] . ' UTC' ) ?: time() ),
	);
}

function taraz_inv_insert_movement( array $data ) {
	global $wpdb;
	$t_mov    = taraz_table( 'inventory_movements' );
	$now_utc  = gmdate( 'Y-m-d H:i:s' );
	$mov_utc  = isset( $data['movement_date'] ) ? (string) $data['movement_date'] : $now_utc;
	$mov_day  = isset( $data['movement_day'] ) ? (string) $data['movement_day'] : taraz_inv_day_from_utc( $mov_utc );
	$type     = (string) $data['movement_type'];
	$dir      = isset( $data['direction'] ) ? (string) $data['direction'] : taraz_inv_direction_for_type( $type );
	$wc_pid   = ! empty( $data['wc_product_id'] ) ? absint( $data['wc_product_id'] ) : null;
	$ref_id   = isset( $data['reference_id'] ) && $data['reference_id'] !== null && (int) $data['reference_id'] > 0 ? absint( $data['reference_id'] ) : null;
	$rev_id   = isset( $data['reverses_movement_id'] ) && $data['reverses_movement_id'] !== null && (int) $data['reverses_movement_id'] > 0 ? absint( $data['reverses_movement_id'] ) : null;
	$sku      = isset( $data['sku'] ) && trim( (string) $data['sku'] ) !== '' ? substr( trim( sanitize_text_field( (string) $data['sku'] ) ), 0, 100 ) : null;
	$ref_code = isset( $data['reference_code'] ) && trim( (string) $data['reference_code'] ) !== '' ? mb_substr( trim( sanitize_text_field( (string) $data['reference_code'] ) ), 0, 100 ) : null;
	$line_key = isset( $data['reference_line_key'] ) && trim( (string) $data['reference_line_key'] ) !== '' ? substr( trim( (string) $data['reference_line_key'] ), 0, 140 ) : null;
	$idem_key = isset( $data['idempotency_key'] ) && trim( (string) $data['idempotency_key'] ) !== '' ? substr( trim( (string) $data['idempotency_key'] ), 0, 100 ) : null;
	$notes    = mb_substr( trim( sanitize_textarea_field( (string) ( $data['notes'] ?? '' ) ) ), 0, 1500 );

	$wc_pid_sql = $wc_pid !== null ? (string) $wc_pid : 'NULL';
	$ref_id_sql = $ref_id !== null ? (string) $ref_id : 'NULL';
	$rev_id_sql = $rev_id !== null ? (string) $rev_id : 'NULL';
	$sku_sql    = $sku !== null ? $wpdb->prepare( '%s', $sku ) : 'NULL';
	$rc_sql     = $ref_code !== null ? $wpdb->prepare( '%s', $ref_code ) : 'NULL';
	$lk_sql     = $line_key !== null ? $wpdb->prepare( '%s', $line_key ) : 'NULL';
	$ik_sql     = $idem_key !== null ? $wpdb->prepare( '%s', $idem_key ) : 'NULL';

	$res = $wpdb->query(
		$wpdb->prepare(
			"INSERT INTO {$t_mov}
			 (wc_product_id, product_name, sku, movement_type, direction, quantity, movement_date, movement_day,
			  reference_type, reference_id, reference_code, reference_line_key, reverses_movement_id, status, notes,
			  idempotency_key, version, created_by, created_at, updated_at)
			 VALUES ({$wc_pid_sql}, %s, {$sku_sql}, %s, %s, %f, %s, %s,
			  %s, {$ref_id_sql}, {$rc_sql}, {$lk_sql}, {$rev_id_sql}, 'posted', %s,
			  {$ik_sql}, 1, %d, %s, %s)", // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
			mb_substr( trim( sanitize_text_field( (string) $data['product_name'] ) ), 0, 255 ),
			$type,
			$dir,
			round( (float) $data['quantity'], 3 ),
			$mov_utc,
			$mov_day,
			sanitize_key( (string) ( $data['reference_type'] ?? 'manual' ) ),
			$notes,
			absint( $data['created_by'] ?? get_current_user_id() ),
			$now_utc,
			$now_utc
		)
	);
	if ( $res === false ) {
		return 0;
	}
	return (int) $wpdb->insert_id;
}

function taraz_inv_register_routes() {
	$ns = 'taraz/v1';

	register_rest_route(
		$ns,
		'/inventory/movements',
		array(
			array(
				'methods'             => WP_REST_Server::READABLE,
				'permission_callback' => 'taraz_wc_can_manage',
				'callback'            => 'taraz_inv_rest_list_movements',
			),
			array(
				'methods'             => WP_REST_Server::CREATABLE,
				'permission_callback' => 'taraz_wc_can_manage',
				'callback'            => 'taraz_inv_rest_create_movement',
			),
		)
	);

	register_rest_route(
		$ns,
		'/inventory/movements/(?P<id>\d+)/reverse',
		array(
			'methods'             => WP_REST_Server::CREATABLE,
			'permission_callback' => 'taraz_wc_can_manage',
			'callback'            => 'taraz_inv_rest_reverse_movement',
		)
	);

	register_rest_route(
		$ns,
		'/inventory/movements/(?P<id>\d+)/history',
		array(
			'methods'             => WP_REST_Server::READABLE,
			'permission_callback' => 'taraz_wc_can_manage',
			'callback'            => 'taraz_inv_rest_movement_history',
		)
	);

	register_rest_route(
		$ns,
		'/inventory/purchases/(?P<id>\d+)/receive',
		array(
			'methods'             => WP_REST_Server::CREATABLE,
			'permission_callback' => 'taraz_wc_can_manage',
			'callback'            => 'taraz_inv_rest_receive_purchase',
		)
	);

	register_rest_route(
		$ns,
		'/inventory/purchases/(?P<id>\d+)/reverse',
		array(
			'methods'             => WP_REST_Server::CREATABLE,
			'permission_callback' => 'taraz_wc_can_manage',
			'callback'            => 'taraz_inv_rest_reverse_purchase',
		)
	);

	register_rest_route(
		$ns,
		'/inventory/orders/(?P<id>\d+)/dispatch',
		array(
			'methods'             => WP_REST_Server::CREATABLE,
			'permission_callback' => 'taraz_wc_can_manage',
			'callback'            => 'taraz_inv_rest_dispatch_order',
		)
	);

	register_rest_route(
		$ns,
		'/inventory/orders/(?P<id>\d+)/return',
		array(
			'methods'             => WP_REST_Server::CREATABLE,
			'permission_callback' => 'taraz_wc_can_manage',
			'callback'            => 'taraz_inv_rest_return_order',
		)
	);

	register_rest_route(
		$ns,
		'/inventory/issues',
		array(
			array(
				'methods'             => WP_REST_Server::READABLE,
				'permission_callback' => 'taraz_wc_can_manage',
				'callback'            => 'taraz_inv_rest_list_issues',
			),
			array(
				'methods'             => WP_REST_Server::CREATABLE,
				'permission_callback' => 'taraz_wc_can_manage',
				'callback'            => 'taraz_inv_rest_create_issue',
			),
		)
	);

	register_rest_route(
		$ns,
		'/inventory/issues/upload',
		array(
			'methods'             => WP_REST_Server::CREATABLE,
			'permission_callback' => 'taraz_wc_can_manage',
			'callback'            => 'taraz_inv_rest_upload_issue_image',
		)
	);

	register_rest_route(
		$ns,
		'/inventory/issues/(?P<id>\d+)',
		array(
			'methods'             => WP_REST_Server::CREATABLE,
			'permission_callback' => 'taraz_wc_can_manage',
			'callback'            => 'taraz_inv_rest_update_issue',
		)
	);

	register_rest_route(
		$ns,
		'/inventory/issues/(?P<id>\d+)/history',
		array(
			'methods'             => WP_REST_Server::READABLE,
			'permission_callback' => 'taraz_wc_can_manage',
			'callback'            => 'taraz_inv_rest_issue_history',
		)
	);

	register_rest_route(
		$ns,
		'/inventory/reconciliation',
		array(
			'methods'             => WP_REST_Server::READABLE,
			'permission_callback' => 'taraz_wc_can_manage',
			'callback'            => 'taraz_inv_rest_reconciliation',
		)
	);
}
add_action( 'rest_api_init', 'taraz_inv_register_routes' );

function taraz_inv_rest_list_movements( WP_REST_Request $request ) {
	global $wpdb;
	$t_mov  = taraz_table( 'inventory_movements' );
	$where  = array( '1=1' );
	$params = array();

	$product_id = absint( $request->get_param( 'product_id' ) );
	if ( $product_id > 0 ) {
		$where[]  = 'wc_product_id = %d';
		$params[] = $product_id;
	}
	$type = sanitize_key( (string) $request->get_param( 'movement_type' ) );
	if ( in_array( $type, taraz_inv_allowed_movement_types(), true ) ) {
		$where[]  = 'movement_type = %s';
		$params[] = $type;
	}
	$direction = sanitize_key( (string) $request->get_param( 'direction' ) );
	if ( in_array( $direction, array( 'in', 'out' ), true ) ) {
		$where[]  = 'direction = %s';
		$params[] = $direction;
	}
	$ref_type = sanitize_key( (string) $request->get_param( 'reference_type' ) );
	if ( in_array( $ref_type, array( 'purchase', 'order', 'issue', 'manual', 'correction' ), true ) ) {
		$where[]  = 'reference_type = %s';
		$params[] = $ref_type;
	}
	$ref_id = absint( $request->get_param( 'reference_id' ) );
	if ( $ref_id > 0 ) {
		$where[]  = 'reference_id = %d';
		$params[] = $ref_id;
	}
	$date_from = taraz_finance_valid_date( $request->get_param( 'date_from' ) );
	$date_to   = taraz_finance_valid_date( $request->get_param( 'date_to' ) );
	if ( $date_from !== '' && $date_to !== '' ) {
		$where[]  = 'movement_day BETWEEN %s AND %s';
		$params[] = $date_from;
		$params[] = $date_to;
	} elseif ( $date_from !== '' ) {
		$where[]  = 'movement_day >= %s';
		$params[] = $date_from;
	} elseif ( $date_to !== '' ) {
		$where[]  = 'movement_day <= %s';
		$params[] = $date_to;
	}
	$search = trim( sanitize_text_field( (string) $request->get_param( 'search' ) ) );
	if ( $search !== '' ) {
		$like     = '%' . $wpdb->esc_like( $search ) . '%';
		$where[]  = '(product_name LIKE %s OR sku LIKE %s OR reference_code LIKE %s OR notes LIKE %s)';
		$params[] = $like;
		$params[] = $like;
		$params[] = $like;
		$params[] = $like;
	}

	$limit     = max( 1, min( 1000, absint( $request->get_param( 'limit' ) ) ?: 400 ) );
	$where_sql = implode( ' AND ', $where );
	$sql       = "SELECT * FROM {$t_mov} WHERE {$where_sql} ORDER BY movement_date DESC, id DESC LIMIT {$limit}"; // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
	$rows      = ! empty( $params ) ? $wpdb->get_results( $wpdb->prepare( $sql, ...$params ), ARRAY_A ) : $wpdb->get_results( $sql, ARRAY_A ); // phpcs:ignore WordPress.DB.PreparedSQL.NotPrepared

	$out = array();
	foreach ( is_array( $rows ) ? $rows : array() as $r ) {
		$out[] = taraz_inv_format_movement( $r );
	}
	return new WP_REST_Response( array( 'ok' => true, 'movements' => $out ), 200 );
}

function taraz_inv_rest_create_movement( WP_REST_Request $request ) {
	global $wpdb;
	$t_mov   = taraz_table( 'inventory_movements' );
	$user_id = get_current_user_id();
	$body    = $request->get_json_params();

	if ( ! is_array( $body ) ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'بدنه درخواست نامعتبر است.' ), 400 );
	}
	$type = sanitize_key( (string) ( $body['movementType'] ?? '' ) );
	if ( ! in_array( $type, array( 'purchase_in', 'order_out', 'waste_out', 'adjustment_in', 'adjustment_out', 'return_in' ), true ) ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'نوع گردش انبار نامعتبر است.' ), 400 );
	}
	$qty = taraz_inv_sanitize_qty( $body['quantity'] ?? null );
	if ( $qty === null ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'تعداد کالا باید عددی مثبت باشد.' ), 400 );
	}
	$name = trim( sanitize_text_field( (string) ( $body['productName'] ?? '' ) ) );
	$wc_pid = ! empty( $body['wcProductId'] ) ? absint( $body['wcProductId'] ) : null;
	$sku = trim( sanitize_text_field( (string) ( $body['sku'] ?? '' ) ) );
	if ( $name === '' && $wc_pid && function_exists( 'wc_get_product' ) ) {
		$prod = wc_get_product( $wc_pid );
		if ( $prod ) {
			$name = $prod->get_name();
			if ( $sku === '' ) {
				$sku = (string) $prod->get_sku();
			}
		}
	}
	if ( $name === '' ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'نام یا شناسه محصول الزامی است.' ), 400 );
	}

	$idem_key = taraz_finance_get_idempotency_key( $request );
	$idem     = taraz_inv_idempotency_acquire( $idem_key, '/inventory/movements', $user_id, $body );
	if ( $idem['action'] === 'response' ) {
		return $idem['response'];
	}

	$mov_utc  = taraz_inv_parse_datetime_utc( $body['movementDate'] ?? '' );
	$mov_day  = taraz_inv_day_from_utc( $mov_utc );
	$ref_type = sanitize_key( (string) ( $body['referenceType'] ?? 'manual' ) );
	if ( ! in_array( $ref_type, array( 'purchase', 'order', 'issue', 'manual', 'correction' ), true ) ) {
		$ref_type = 'manual';
	}
	$ref_id   = ! empty( $body['referenceId'] ) ? absint( $body['referenceId'] ) : null;
	$ref_code = trim( sanitize_text_field( (string) ( $body['referenceCode'] ?? '' ) ) );
	$notes    = trim( sanitize_textarea_field( (string) ( $body['notes'] ?? '' ) ) );

	$new_id = taraz_inv_insert_movement(
		array(
			'wc_product_id'   => $wc_pid,
			'product_name'    => $name,
			'sku'             => $sku,
			'movement_type'   => $type,
			'direction'       => taraz_inv_direction_for_type( $type ),
			'quantity'        => $qty,
			'movement_date'   => $mov_utc,
			'movement_day'    => $mov_day,
			'reference_type'  => $ref_type,
			'reference_id'    => $ref_id,
			'reference_code'  => $ref_code,
			'notes'           => $notes,
			'idempotency_key' => $idem_key !== '' ? $idem_key : null,
			'created_by'      => $user_id,
		)
	);
	if ( $new_id <= 0 ) {
		if ( $idem['action'] === 'acquired' ) {
			taraz_idempotency_fail( $idem_key, '/inventory/movements', $user_id, $idem['hash'], 409 );
		}
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'ثبت گردش تکراری یا خطای دیتابیس رخ داد.' ), 409 );
	}

	taraz_audit_log(
		'inventory_movement_created',
		"ثبت گردش انبار ({$type}): {$name} × {$qty}",
		array(
			'actor_user_id' => $user_id,
			'entity_type'   => 'inventory_movement',
			'entity_id'     => $new_id,
			'context'       => array( 'wcProductId' => $wc_pid, 'quantity' => $qty, 'referenceCode' => $ref_code ),
		)
	);

	$row  = $wpdb->get_row( $wpdb->prepare( "SELECT * FROM {$t_mov} WHERE id = %d", $new_id ), ARRAY_A ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
	$resp = array( 'ok' => true, 'movement' => taraz_inv_format_movement( $row ) );
	if ( $idem['action'] === 'acquired' ) {
		taraz_idempotency_complete( $idem_key, '/inventory/movements', $user_id, $idem['hash'], $resp, 200 );
	}
	return new WP_REST_Response( $resp, 200 );
}

function taraz_inv_rest_reverse_movement( WP_REST_Request $request ) {
	global $wpdb;
	$id      = absint( $request->get_param( 'id' ) );
	$t_mov   = taraz_table( 'inventory_movements' );
	$user_id = get_current_user_id();
	$body    = $request->get_json_params();
	$body    = is_array( $body ) ? $body : array();

	$orig = $wpdb->get_row( $wpdb->prepare( "SELECT * FROM {$t_mov} WHERE id = %d LIMIT 1", $id ), ARRAY_A ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
	if ( ! $orig ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'گردش انبار یافت نشد.' ), 404 );
	}
	if ( (string) $orig['status'] === 'reversed' ) {
		return new WP_REST_Response( array( 'ok' => false, 'code' => 'already_reversed', 'error' => 'این گردش قبلاً اصلاح و برگشت داده شده است.' ), 409 );
	}
	if ( ! taraz_current_user_is_owner() && in_array( (string) $orig['movement_type'], array( 'purchase_in', 'purchase_reversal' ), true ) ) {
		return new WP_REST_Response( array( 'ok' => false, 'code' => 'forbidden', 'error' => 'برگشت رسیدهای خرید فقط برای مالک فروشگاه مجاز است.' ), 403 );
	}
	$cur_ver = max( 1, (int) ( $orig['version'] ?? 1 ) );
	if ( isset( $body['expectedVersion'] ) && absint( $body['expectedVersion'] ) !== $cur_ver ) {
		return new WP_REST_Response( array( 'ok' => false, 'code' => 'version_conflict', 'error' => 'نسخه این گردش تغییر کرده است.' ), 409 );
	}

	$reason = trim( sanitize_textarea_field( (string) ( $body['reason'] ?? '' ) ) );
	if ( $reason === '' ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'ثبت دلیل اصلاح/برگشت گردش الزامی است.' ), 400 );
	}

	$idem_key = taraz_finance_get_idempotency_key( $request );
	$idem     = taraz_inv_idempotency_acquire( $idem_key, "/inventory/movements/{$id}/reverse", $user_id, $body );
	if ( $idem['action'] === 'response' ) {
		return $idem['response'];
	}

	$rev_type = (string) $orig['direction'] === 'in' ? 'adjustment_out' : 'adjustment_in';
	if ( (string) $orig['movement_type'] === 'purchase_in' ) {
		$rev_type = 'purchase_reversal';
	}
	$rev_dir = (string) $orig['direction'] === 'in' ? 'out' : 'in';
	$now_utc = gmdate( 'Y-m-d H:i:s' );

	$rev_id = taraz_inv_insert_movement(
		array(
			'wc_product_id'        => $orig['wc_product_id'],
			'product_name'         => (string) $orig['product_name'],
			'sku'                  => (string) ( $orig['sku'] ?? '' ),
			'movement_type'        => $rev_type,
			'direction'            => $rev_dir,
			'quantity'             => (float) $orig['quantity'],
			'movement_date'        => $now_utc,
			'movement_day'         => taraz_inv_day_from_utc( $now_utc ),
			'reference_type'       => 'correction',
			'reference_id'         => (int) $orig['id'],
			'reference_code'       => 'REV-' . $orig['id'] . ( ! empty( $orig['reference_code'] ) ? ' / ' . $orig['reference_code'] : '' ),
			'reference_line_key'   => 'rev_mov:' . $orig['id'],
			'reverses_movement_id' => (int) $orig['id'],
			'notes'                => 'اصلاح/برگشت گردش #' . $orig['id'] . ' — دلیل: ' . $reason,
			'idempotency_key'      => $idem_key !== '' ? $idem_key : null,
			'created_by'           => $user_id,
		)
	);
	if ( $rev_id <= 0 ) {
		if ( $idem['action'] === 'acquired' ) {
			taraz_idempotency_fail( $idem_key, "/inventory/movements/{$id}/reverse", $user_id, $idem['hash'], 409 );
		}
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'ثبت رویداد اصلاحی انجام نشد.' ), 409 );
	}

	$wpdb->query(
		$wpdb->prepare(
			"UPDATE {$t_mov} SET status = 'reversed', version = version + 1, updated_at = %s WHERE id = %d AND version = %d", // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
			$now_utc,
			$id,
			$cur_ver
		)
	);

	taraz_audit_log(
		'inventory_movement_reversed',
		"برگشت گردش #{$id} با سند اصلاحی #{$rev_id}",
		array(
			'actor_user_id' => $user_id,
			'entity_type'   => 'inventory_movement',
			'entity_id'     => $id,
			'context'       => array( 'reversalMovementId' => $rev_id, 'reason' => $reason ),
		)
	);

	$updated_orig = $wpdb->get_row( $wpdb->prepare( "SELECT * FROM {$t_mov} WHERE id = %d", $id ), ARRAY_A ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
	$rev_row      = $wpdb->get_row( $wpdb->prepare( "SELECT * FROM {$t_mov} WHERE id = %d", $rev_id ), ARRAY_A ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
	$resp         = array(
		'ok'       => true,
		'original' => taraz_inv_format_movement( $updated_orig ),
		'reversal' => taraz_inv_format_movement( $rev_row ),
	);
	if ( $idem['action'] === 'acquired' ) {
		taraz_idempotency_complete( $idem_key, "/inventory/movements/{$id}/reverse", $user_id, $idem['hash'], $resp, 200 );
	}
	return new WP_REST_Response( $resp, 200 );
}

function taraz_inv_rest_movement_history( WP_REST_Request $request ) {
	$id = absint( $request->get_param( 'id' ) );
	return new WP_REST_Response( array( 'ok' => true, 'history' => taraz_finance_fetch_history( 'inventory_movement', $id ) ), 200 );
}

/**
 * Create internal warehouse receipt entries for a confirmed/paid purchase invoice.
 * Duplicate receipt is strictly blocked via unique `reference_line_key = pur:{purchase_id}:item:{item_id}`.
 * NEVER increases WooCommerce product stock.
 */
function taraz_inv_rest_receive_purchase( WP_REST_Request $request ) {
	global $wpdb;
	$purchase_id = absint( $request->get_param( 'id' ) );
	$t_purchases = taraz_table( 'purchases' );
	$t_items     = taraz_table( 'purchase_items' );
	$t_mov       = taraz_table( 'inventory_movements' );
	$user_id     = get_current_user_id();
	$body        = $request->get_json_params();
	$body        = is_array( $body ) ? $body : array();

	$purchase = $wpdb->get_row( $wpdb->prepare( "SELECT * FROM {$t_purchases} WHERE id = %d AND deleted_at IS NULL LIMIT 1", $purchase_id ), ARRAY_A ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
	if ( ! $purchase ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'فاکتور خرید یافت نشد.' ), 404 );
	}
	if ( ! in_array( (string) $purchase['status'], array( 'confirmed', 'paid' ), true ) ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'فقط فاکتورهای تأیید یا تسویه‌شده امکان ایجاد رسید ورود انبار دارند.' ), 400 );
	}

	$idem_key = taraz_finance_get_idempotency_key( $request );
	$idem     = taraz_inv_idempotency_acquire( $idem_key, "/inventory/purchases/{$purchase_id}/receive", $user_id, $body );
	if ( $idem['action'] === 'response' ) {
		return $idem['response'];
	}

	$items = $wpdb->get_results( $wpdb->prepare( "SELECT * FROM {$t_items} WHERE purchase_id = %d ORDER BY id ASC", $purchase_id ), ARRAY_A ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
	$mov_utc = taraz_inv_parse_datetime_utc( $body['movementDate'] ?? '' );
	$mov_day = taraz_inv_day_from_utc( $mov_utc );
	$notes   = trim( sanitize_textarea_field( (string) ( $body['notes'] ?? '' ) ) );
	$inv_ref = trim( (string) $purchase['invoice_number'] ) !== '' ? (string) $purchase['invoice_number'] : ( '#' . $purchase_id );

	$created = array();
	$skipped = 0;

	foreach ( is_array( $items ) ? $items : array() as $it ) {
		$line_key = 'pur:' . $purchase_id . ':item:' . (int) $it['id'];
		$exists   = $wpdb->get_var( $wpdb->prepare( "SELECT id FROM {$t_mov} WHERE reference_line_key = %s LIMIT 1", $line_key ) ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		if ( $exists ) {
			$skipped++;
			continue;
		}
		$qty = (float) $it['quantity'];
		if ( $qty <= 0 ) {
			continue;
		}
		$mid = taraz_inv_insert_movement(
			array(
				'wc_product_id'      => $it['wc_product_id'] !== null ? (int) $it['wc_product_id'] : null,
				'product_name'       => (string) $it['product_name'],
				'sku'                => (string) ( $it['sku'] ?? '' ),
				'movement_type'      => 'purchase_in',
				'direction'          => 'in',
				'quantity'           => $qty,
				'movement_date'      => $mov_utc,
				'movement_day'       => $mov_day,
				'reference_type'     => 'purchase',
				'reference_id'       => $purchase_id,
				'reference_code'     => $inv_ref,
				'reference_line_key' => $line_key,
				'notes'              => $notes !== '' ? $notes : "رسید ورود داخلی از فاکتور خرید {$inv_ref}",
				'created_by'         => $user_id,
			)
		);
		if ( $mid > 0 ) {
			$row = $wpdb->get_row( $wpdb->prepare( "SELECT * FROM {$t_mov} WHERE id = %d", $mid ), ARRAY_A ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
			if ( $row ) {
				$created[] = taraz_inv_format_movement( $row );
			}
		} else {
			$skipped++;
		}
	}

	taraz_audit_log(
		'inventory_purchase_received',
		"رسید ورود انبار برای فاکتور خرید {$inv_ref} (" . count( $created ) . ' قلم جدید، ' . $skipped . ' قلم تکراری رد شد)',
		array( 'actor_user_id' => $user_id, 'entity_type' => 'purchase', 'entity_id' => $purchase_id )
	);

	$resp = array(
		'ok'                   => true,
		'purchaseId'           => $purchase_id,
		'createdCount'         => count( $created ),
		'alreadyReceivedCount' => $skipped,
		'movements'            => $created,
	);
	if ( $idem['action'] === 'acquired' ) {
		taraz_idempotency_complete( $idem_key, "/inventory/purchases/{$purchase_id}/receive", $user_id, $idem['hash'], $resp, 200 );
	}
	return new WP_REST_Response( $resp, 200 );
}

/**
 * Reverse internal receipt movements for a cancelled purchase invoice (owner only).
 */
function taraz_inv_rest_reverse_purchase( WP_REST_Request $request ) {
	global $wpdb;
	if ( ! taraz_current_user_is_owner() ) {
		return new WP_REST_Response( array( 'ok' => false, 'code' => 'forbidden', 'error' => 'برگشت رسید فاکتور خرید فقط برای مالک مجاز است.' ), 403 );
	}
	$purchase_id = absint( $request->get_param( 'id' ) );
	$t_mov       = taraz_table( 'inventory_movements' );
	$user_id     = get_current_user_id();
	$body        = $request->get_json_params();
	$body        = is_array( $body ) ? $body : array();
	$reason      = trim( sanitize_textarea_field( (string) ( $body['reason'] ?? 'لغو فاکتور خرید' ) ) );

	$orig_rows = $wpdb->get_results(
		$wpdb->prepare(
			"SELECT * FROM {$t_mov} WHERE reference_type = 'purchase' AND reference_id = %d AND movement_type = 'purchase_in' AND status = 'posted'", // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
			$purchase_id
		),
		ARRAY_A
	);
	$now_utc  = gmdate( 'Y-m-d H:i:s' );
	$created  = array();
	foreach ( is_array( $orig_rows ) ? $orig_rows : array() as $orig ) {
		$rev_key = 'pur_rev:' . $purchase_id . ':mov:' . (int) $orig['id'];
		$exists  = $wpdb->get_var( $wpdb->prepare( "SELECT id FROM {$t_mov} WHERE reference_line_key = %s LIMIT 1", $rev_key ) ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		if ( $exists ) {
			continue;
		}
		$rev_id = taraz_inv_insert_movement(
			array(
				'wc_product_id'        => $orig['wc_product_id'],
				'product_name'         => (string) $orig['product_name'],
				'sku'                  => (string) ( $orig['sku'] ?? '' ),
				'movement_type'        => 'purchase_reversal',
				'direction'            => 'out',
				'quantity'             => (float) $orig['quantity'],
				'movement_date'        => $now_utc,
				'movement_day'         => taraz_inv_day_from_utc( $now_utc ),
				'reference_type'       => 'purchase',
				'reference_id'         => $purchase_id,
				'reference_code'       => (string) ( $orig['reference_code'] ?? "#{$purchase_id}" ),
				'reference_line_key'   => $rev_key,
				'reverses_movement_id' => (int) $orig['id'],
				'notes'                => "برگشت رسید ورود بابت لغو فاکتور خرید — {$reason}",
				'created_by'           => $user_id,
			)
		);
		if ( $rev_id > 0 ) {
			$wpdb->query( $wpdb->prepare( "UPDATE {$t_mov} SET status = 'reversed', version = version + 1, updated_at = %s WHERE id = %d", $now_utc, (int) $orig['id'] ) ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
			$row = $wpdb->get_row( $wpdb->prepare( "SELECT * FROM {$t_mov} WHERE id = %d", $rev_id ), ARRAY_A ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
			if ( $row ) {
				$created[] = taraz_inv_format_movement( $row );
			}
		}
	}

	taraz_audit_log(
		'inventory_purchase_reversed',
		"برگشت رسیدهای ورود فاکتور خرید #{$purchase_id} (" . count( $created ) . ' ردیف)',
		array( 'actor_user_id' => $user_id, 'entity_type' => 'purchase', 'entity_id' => $purchase_id )
	);

	return new WP_REST_Response( array( 'ok' => true, 'reversedCount' => count( $created ), 'movements' => $created ), 200 );
}

/**
 * Record internal warehouse outflow for a WooCommerce order (HPOS compatible).
 * Strictly prevents duplicate dispatch via unique `reference_line_key = ord_out:{order_id}:prod:{product_id}`.
 * NEVER decreases WooCommerce product stock.
 */
function taraz_inv_rest_dispatch_order( WP_REST_Request $request ) {
	global $wpdb;
	$order_id = absint( $request->get_param( 'id' ) );
	if ( ! function_exists( 'wc_get_order' ) ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'ووکامرس فعال نیست.' ), 500 );
	}
	$order = wc_get_order( $order_id );
	if ( ! $order instanceof WC_Order ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'سفارش یافت نشد.' ), 404 );
	}

	$t_ops = taraz_table( 'order_ops' );
	$op_st = (string) ( $wpdb->get_var( $wpdb->prepare( "SELECT op_status FROM {$t_ops} WHERE order_id = %d LIMIT 1", $order_id ) ) ?: 'new' ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
	if ( in_array( $op_st, array( 'new', 'cancelled' ), true ) ) {
		return new WP_REST_Response(
			array(
				'ok'    => false,
				'code'  => 'invalid_order_stage',
				'error' => 'ثبت خروج انبار برای سفارش‌های «جدید» یا «لغوشده» مجاز نیست. ابتدا سفارش را وارد مرحله بررسی/آماده‌سازی کنید.',
			),
			400
		);
	}

	$user_id = get_current_user_id();
	$body    = $request->get_json_params();
	$body    = is_array( $body ) ? $body : array();

	$idem_key = taraz_finance_get_idempotency_key( $request );
	$idem     = taraz_inv_idempotency_acquire( $idem_key, "/inventory/orders/{$order_id}/dispatch", $user_id, $body );
	if ( $idem['action'] === 'response' ) {
		return $idem['response'];
	}

	$t_mov   = taraz_table( 'inventory_movements' );
	$mov_utc = taraz_inv_parse_datetime_utc( $body['movementDate'] ?? '' );
	$mov_day = taraz_inv_day_from_utc( $mov_utc );
	$notes   = trim( sanitize_textarea_field( (string) ( $body['notes'] ?? '' ) ) );
	$ref_c   = '#' . $order->get_order_number();

	$created = array();
	$skipped = 0;

	foreach ( $order->get_items() as $item ) {
		if ( ! $item instanceof WC_Order_Item_Product ) {
			continue;
		}
		$pid = (int) ( $item->get_variation_id() ?: $item->get_product_id() );
		$qty = (float) $item->get_quantity();
		if ( $pid <= 0 || $qty <= 0 ) {
			continue;
		}
		$line_key = 'ord_out:' . $order_id . ':prod:' . $pid;
		$exists   = $wpdb->get_var( $wpdb->prepare( "SELECT id FROM {$t_mov} WHERE reference_line_key = %s LIMIT 1", $line_key ) ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		if ( $exists ) {
			$skipped++;
			continue;
		}
		$prod = $item->get_product();
		$sku  = $prod ? (string) $prod->get_sku() : '';
		$mid  = taraz_inv_insert_movement(
			array(
				'wc_product_id'      => $pid,
				'product_name'       => (string) $item->get_name(),
				'sku'                => $sku,
				'movement_type'      => 'order_out',
				'direction'          => 'out',
				'quantity'           => $qty,
				'movement_date'      => $mov_utc,
				'movement_day'       => $mov_day,
				'reference_type'     => 'order',
				'reference_id'       => $order_id,
				'reference_code'     => $ref_c,
				'reference_line_key' => $line_key,
				'notes'              => $notes !== '' ? $notes : "خروج کالا از انبار داخلی بابت سفارش {$ref_c}",
				'created_by'         => $user_id,
			)
		);
		if ( $mid > 0 ) {
			$row = $wpdb->get_row( $wpdb->prepare( "SELECT * FROM {$t_mov} WHERE id = %d", $mid ), ARRAY_A ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
			if ( $row ) {
				$created[] = taraz_inv_format_movement( $row );
			}
		} else {
			$skipped++;
		}
	}

	taraz_audit_log(
		'inventory_order_dispatched',
		"ثبت خروج انبار برای سفارش {$ref_c} (" . count( $created ) . ' قلم جدید، ' . $skipped . ' قلم تکراری رد شد)',
		array( 'actor_user_id' => $user_id, 'entity_type' => 'order', 'entity_id' => $order_id )
	);

	$resp = array(
		'ok'                     => true,
		'orderId'                => $order_id,
		'createdCount'           => count( $created ),
		'alreadyDispatchedCount' => $skipped,
		'movements'              => $created,
	);
	if ( $idem['action'] === 'acquired' ) {
		taraz_idempotency_complete( $idem_key, "/inventory/orders/{$order_id}/dispatch", $user_id, $idem['hash'], $resp, 200 );
	}
	return new WP_REST_Response( $resp, 200 );
}

function taraz_inv_rest_return_order( WP_REST_Request $request ) {
	global $wpdb;
	$order_id = absint( $request->get_param( 'id' ) );
	$t_mov    = taraz_table( 'inventory_movements' );
	$user_id  = get_current_user_id();
	$body     = $request->get_json_params();
	$body     = is_array( $body ) ? $body : array();

	$wc_pid = ! empty( $body['wcProductId'] ) ? absint( $body['wcProductId'] ) : 0;
	$qty    = taraz_inv_sanitize_qty( $body['quantity'] ?? null );
	$name   = trim( sanitize_text_field( (string) ( $body['productName'] ?? '' ) ) );
	$sku    = trim( sanitize_text_field( (string) ( $body['sku'] ?? '' ) ) );
	$notes  = trim( sanitize_textarea_field( (string) ( $body['notes'] ?? '' ) ) );

	if ( $qty === null || $name === '' ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'انتخاب محصول و تعداد معتبر برای برگشت کالا الزامی است.' ), 400 );
	}

	$idem_key = taraz_finance_get_idempotency_key( $request );
	$idem     = taraz_inv_idempotency_acquire( $idem_key, "/inventory/orders/{$order_id}/return", $user_id, $body );
	if ( $idem['action'] === 'response' ) {
		return $idem['response'];
	}

	$now_utc = gmdate( 'Y-m-d H:i:s' );
	$new_id  = taraz_inv_insert_movement(
		array(
			'wc_product_id'   => $wc_pid > 0 ? $wc_pid : null,
			'product_name'    => $name,
			'sku'             => $sku,
			'movement_type'   => 'return_in',
			'direction'       => 'in',
			'quantity'        => $qty,
			'movement_date'   => $now_utc,
			'movement_day'    => taraz_inv_day_from_utc( $now_utc ),
			'reference_type'  => 'order',
			'reference_id'    => $order_id,
			'reference_code'  => '#' . $order_id,
			'notes'           => $notes !== '' ? $notes : "برگشت کالا به انبار داخلی از سفارش #{$order_id}",
			'idempotency_key' => $idem_key !== '' ? $idem_key : null,
			'created_by'      => $user_id,
		)
	);
	$row  = $wpdb->get_row( $wpdb->prepare( "SELECT * FROM {$t_mov} WHERE id = %d", $new_id ), ARRAY_A ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
	$resp = array( 'ok' => true, 'movement' => taraz_inv_format_movement( $row ) );

	taraz_audit_log(
		'inventory_order_returned',
		"برگشت کالا از سفارش #{$order_id}: {$name} × {$qty}",
		array( 'actor_user_id' => $user_id, 'entity_type' => 'order', 'entity_id' => $order_id )
	);
	if ( $idem['action'] === 'acquired' ) {
		taraz_idempotency_complete( $idem_key, "/inventory/orders/{$order_id}/return", $user_id, $idem['hash'], $resp, 200 );
	}
	return new WP_REST_Response( $resp, 200 );
}

function taraz_inv_rest_list_issues( WP_REST_Request $request ) {
	global $wpdb;
	$t_iss  = taraz_table( 'inventory_issues' );
	$where  = array( '1=1' );
	$params = array();

	$status = sanitize_key( (string) $request->get_param( 'status' ) );
	if ( in_array( $status, taraz_inv_allowed_issue_statuses(), true ) ) {
		$where[]  = 'status = %s';
		$params[] = $status;
	}
	$type = sanitize_key( (string) $request->get_param( 'issue_type' ) );
	if ( in_array( $type, taraz_inv_allowed_issue_types(), true ) ) {
		$where[]  = 'issue_type = %s';
		$params[] = $type;
	}
	$pid = absint( $request->get_param( 'product_id' ) );
	if ( $pid > 0 ) {
		$where[]  = 'wc_product_id = %d';
		$params[] = $pid;
	}
	$where_sql = implode( ' AND ', $where );
	$sql       = "SELECT * FROM {$t_iss} WHERE {$where_sql} ORDER BY reported_at DESC, id DESC LIMIT 300"; // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
	$rows      = ! empty( $params ) ? $wpdb->get_results( $wpdb->prepare( $sql, ...$params ), ARRAY_A ) : $wpdb->get_results( $sql, ARRAY_A ); // phpcs:ignore WordPress.DB.PreparedSQL.NotPrepared

	$out = array();
	foreach ( is_array( $rows ) ? $rows : array() as $r ) {
		$out[] = taraz_inv_format_issue( $r );
	}
	return new WP_REST_Response( array( 'ok' => true, 'issues' => $out ), 200 );
}

function taraz_inv_rest_create_issue( WP_REST_Request $request ) {
	global $wpdb;
	$t_iss   = taraz_table( 'inventory_issues' );
	$user_id = get_current_user_id();
	$body    = $request->get_json_params();
	if ( ! is_array( $body ) ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'بدنه درخواست نامعتبر است.' ), 400 );
	}

	$issue_type = sanitize_key( (string) ( $body['issueType'] ?? '' ) );
	if ( ! in_array( $issue_type, taraz_inv_allowed_issue_types(), true ) ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'نوع ضایعات/مغایرت نامعتبر است.' ), 400 );
	}
	$qty  = taraz_inv_sanitize_qty( $body['quantity'] ?? null );
	$name = trim( sanitize_text_field( (string) ( $body['productName'] ?? '' ) ) );
	$desc = trim( sanitize_textarea_field( (string) ( $body['description'] ?? '' ) ) );
	if ( $qty === null || $name === '' || $desc === '' ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'محصول، تعداد مثبت و توضیحات مشکل الزامی هستند.' ), 400 );
	}

	$idem_key = taraz_finance_get_idempotency_key( $request );
	$idem     = taraz_inv_idempotency_acquire( $idem_key, '/inventory/issues', $user_id, $body );
	if ( $idem['action'] === 'response' ) {
		return $idem['response'];
	}

	$wc_pid      = ! empty( $body['wcProductId'] ) ? absint( $body['wcProductId'] ) : null;
	$sku         = trim( sanitize_text_field( (string) ( $body['sku'] ?? '' ) ) );
	$attach_id   = ! empty( $body['attachmentId'] ) ? absint( $body['attachmentId'] ) : null;
	$attach_url  = '';
	if ( $attach_id ) {
		$resolved = wp_get_attachment_url( $attach_id );
		if ( is_string( $resolved ) ) {
			$attach_url = esc_url_raw( $resolved );
		}
	} elseif ( ! empty( $body['attachmentUrl'] ) ) {
		$candidate = esc_url_raw( (string) $body['attachmentUrl'] );
		if ( strpos( $candidate, home_url() ) === 0 ) {
			$attach_url = $candidate;
		}
	}

	$now_utc = gmdate( 'Y-m-d H:i:s' );
	$linked_movement_id = null;

	// Insert issue first so movement can reference its ID cleanly.
	$wpdb->insert(
		$t_iss,
		array(
			'wc_product_id'      => $wc_pid,
			'product_name'       => mb_substr( $name, 0, 255 ),
			'sku'                => $sku !== '' ? substr( $sku, 0, 100 ) : null,
			'issue_type'         => $issue_type,
			'quantity'           => $qty,
			'description'        => mb_substr( $desc, 0, 2000 ),
			'attachment_id'      => $attach_id,
			'attachment_url'     => $attach_url !== '' ? substr( $attach_url, 0, 500 ) : null,
			'status'             => 'open',
			'resolution_note'    => null,
			'linked_movement_id' => null,
			'reported_at'        => $now_utc,
			'resolved_by'        => null,
			'resolved_at'        => null,
			'idempotency_key'    => $idem_key !== '' ? $idem_key : null,
			'version'            => 1,
			'created_by'         => $user_id,
			'updated_by'         => null,
			'created_at'         => $now_utc,
			'updated_at'         => $now_utc,
		),
		array( '%d', '%s', '%s', '%s', '%f', '%s', '%d', '%s', '%s', '%s', '%s', '%s', '%s', '%s', '%s', '%d', '%d', '%s', '%s', '%s' )
	);
	$issue_id = (int) $wpdb->insert_id;

	$mov_type = sanitize_key( (string) ( $body['adjustmentMovementType'] ?? '' ) );
	if ( $issue_id > 0 && in_array( $mov_type, array( 'waste_out', 'adjustment_out', 'adjustment_in' ), true ) ) {
		$mid = taraz_inv_insert_movement(
			array(
				'wc_product_id'  => $wc_pid,
				'product_name'   => $name,
				'sku'            => $sku,
				'movement_type'  => $mov_type,
				'direction'      => taraz_inv_direction_for_type( $mov_type ),
				'quantity'       => $qty,
				'movement_date'  => $now_utc,
				'movement_day'   => taraz_inv_day_from_utc( $now_utc ),
				'reference_type' => 'issue',
				'reference_id'   => $issue_id,
				'reference_code' => 'ISS-' . $issue_id,
				'notes'          => "رویداد مستقل بابت گزارش ضایعات/مغایرت #{$issue_id}: {$desc}",
				'created_by'     => $user_id,
			)
		);
		if ( $mid > 0 ) {
			$linked_movement_id = $mid;
			$wpdb->query( $wpdb->prepare( "UPDATE {$t_iss} SET linked_movement_id = %d WHERE id = %d", $mid, $issue_id ) ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		}
	}

	taraz_audit_log(
		'inventory_issue_created',
		"ثبت ضایعات/مغایرت انبار ({$issue_type}): {$name} × {$qty}",
		array( 'actor_user_id' => $user_id, 'entity_type' => 'inventory_issue', 'entity_id' => $issue_id, 'context' => array( 'linkedMovementId' => $linked_movement_id ) )
	);

	$row  = $wpdb->get_row( $wpdb->prepare( "SELECT * FROM {$t_iss} WHERE id = %d", $issue_id ), ARRAY_A ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
	$resp = array( 'ok' => true, 'issue' => taraz_inv_format_issue( $row ) );
	if ( $idem['action'] === 'acquired' ) {
		taraz_idempotency_complete( $idem_key, '/inventory/issues', $user_id, $idem['hash'], $resp, 200 );
	}
	return new WP_REST_Response( $resp, 200 );
}

function taraz_inv_rest_update_issue( WP_REST_Request $request ) {
	global $wpdb;
	$id      = absint( $request->get_param( 'id' ) );
	$t_iss   = taraz_table( 'inventory_issues' );
	$user_id = get_current_user_id();
	$body    = $request->get_json_params();
	if ( $id <= 0 || ! is_array( $body ) ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'درخواست نامعتبر است.' ), 400 );
	}
	$existing = $wpdb->get_row( $wpdb->prepare( "SELECT * FROM {$t_iss} WHERE id = %d LIMIT 1", $id ), ARRAY_A ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
	if ( ! $existing ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'مورد ضایعات/مغایرت یافت نشد.' ), 404 );
	}
	$cur_ver = max( 1, (int) ( $existing['version'] ?? 1 ) );
	if ( isset( $body['expectedVersion'] ) && absint( $body['expectedVersion'] ) !== $cur_ver ) {
		return new WP_REST_Response(
			array(
				'ok'           => false,
				'code'         => 'version_conflict',
				'error'        => 'این مورد توسط کاربر دیگری تغییر کرده است. لطفاً تازه‌سازی کنید.',
				'currentIssue' => taraz_inv_format_issue( $existing ),
			),
			409
		);
	}

	$next_status = isset( $body['status'] ) ? sanitize_key( (string) $body['status'] ) : (string) $existing['status'];
	if ( ! in_array( $next_status, taraz_inv_allowed_issue_statuses(), true ) ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'وضعیت بررسی نامعتبر است.' ), 400 );
	}
	$res_note    = array_key_exists( 'resolutionNote', $body ) ? mb_substr( trim( sanitize_textarea_field( (string) $body['resolutionNote'] ) ), 0, 2000 ) : (string) ( $existing['resolution_note'] ?? '' );
	$now_utc     = gmdate( 'Y-m-d H:i:s' );
	$is_terminal = in_array( $next_status, array( 'resolved', 'dismissed' ), true );
	$resolved_by = $is_terminal ? $user_id : ( $existing['resolved_by'] !== null ? (int) $existing['resolved_by'] : null );
	$resolved_at = $is_terminal ? ( $existing['resolved_at'] ?: $now_utc ) : null;

	$linked_mov_id = $existing['linked_movement_id'] !== null ? (int) $existing['linked_movement_id'] : null;
	$mov_type      = sanitize_key( (string) ( $body['adjustmentMovementType'] ?? '' ) );
	if ( ! $linked_mov_id && in_array( $mov_type, array( 'waste_out', 'adjustment_out', 'adjustment_in' ), true ) ) {
		$mid = taraz_inv_insert_movement(
			array(
				'wc_product_id'  => $existing['wc_product_id'],
				'product_name'   => (string) $existing['product_name'],
				'sku'            => (string) ( $existing['sku'] ?? '' ),
				'movement_type'  => $mov_type,
				'direction'      => taraz_inv_direction_for_type( $mov_type ),
				'quantity'       => (float) $existing['quantity'],
				'movement_date'  => $now_utc,
				'movement_day'   => taraz_inv_day_from_utc( $now_utc ),
				'reference_type' => 'issue',
				'reference_id'   => $id,
				'reference_code' => 'ISS-' . $id,
				'notes'          => "اصلاح موجودی مستقل هنگام رسیدگی به مورد #{$id}: " . ( $res_note ?: (string) $existing['description'] ),
				'created_by'     => $user_id,
			)
		);
		if ( $mid > 0 ) {
			$linked_mov_id = $mid;
		}
	}

	$rb_sql  = $resolved_by !== null ? (string) $resolved_by : 'NULL';
	$ra_sql  = $resolved_at !== null ? $wpdb->prepare( '%s', $resolved_at ) : 'NULL';
	$lm_sql  = $linked_mov_id !== null ? (string) $linked_mov_id : 'NULL';
	$wpdb->query(
		$wpdb->prepare(
			"UPDATE {$t_iss} SET status = %s, resolution_note = %s, linked_movement_id = {$lm_sql}, resolved_by = {$rb_sql}, resolved_at = {$ra_sql}, updated_by = %d, updated_at = %s, version = version + 1 WHERE id = %d AND version = %d", // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
			$next_status,
			$res_note,
			$user_id,
			$now_utc,
			$id,
			$cur_ver
		)
	);

	taraz_audit_log(
		'inventory_issue_updated',
		"به‌روزرسانی وضعیت مورد #{$id} به {$next_status}",
		array( 'actor_user_id' => $user_id, 'entity_type' => 'inventory_issue', 'entity_id' => $id )
	);

	$updated = $wpdb->get_row( $wpdb->prepare( "SELECT * FROM {$t_iss} WHERE id = %d", $id ), ARRAY_A ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
	return new WP_REST_Response( array( 'ok' => true, 'issue' => taraz_inv_format_issue( $updated ) ), 200 );
}

function taraz_inv_rest_issue_history( WP_REST_Request $request ) {
	$id = absint( $request->get_param( 'id' ) );
	return new WP_REST_Response( array( 'ok' => true, 'history' => taraz_finance_fetch_history( 'inventory_issue', $id ) ), 200 );
}

/**
 * Safe image upload endpoint (JPEG/PNG/WEBP only, max 2MB, verified with getimagesizefromstring).
 */
function taraz_inv_rest_upload_issue_image( WP_REST_Request $request ) {
	$body = $request->get_json_params();
	if ( ! is_array( $body ) || empty( $body['dataUrl'] ) || ! is_string( $body['dataUrl'] ) ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'تصویر ارسال نشده است.' ), 400 );
	}
	$data_url = trim( $body['dataUrl'] );
	if ( ! preg_match( '/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+\/=\s]+)$/', $data_url, $m ) ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'فقط تصاویر JPG، PNG و WEBP مجاز هستند.' ), 400 );
	}
	$mime    = $m[1];
	$decoded = base64_decode( preg_replace( '/\s+/', '', $m[2] ), true );
	if ( $decoded === false || strlen( $decoded ) < 32 || strlen( $decoded ) > 2 * 1024 * 1024 ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'حجم یا محتوای تصویر نامعتبر است (حداکثر ۲ مگابایت).' ), 400 );
	}
	$info = @getimagesizefromstring( $decoded );
	if ( ! is_array( $info ) || ( $info['mime'] ?? '' ) !== $mime ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'محتوای فایل با نوع تصویر هم‌خوانی ندارد.' ), 400 );
	}
	$ext_map  = array( 'image/jpeg' => 'jpg', 'image/png' => 'png', 'image/webp' => 'webp' );
	$filename = 'taraz-inv-' . gmdate( 'Ymd-His' ) . '-' . wp_generate_password( 8, false, false ) . '.' . $ext_map[ $mime ];
	$upload   = wp_upload_bits( $filename, null, $decoded );
	if ( ! empty( $upload['error'] ) ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'ذخیره تصویر در وردپرس انجام نشد.' ), 500 );
	}

	$checked = wp_check_filetype_and_ext( $upload['file'], $filename );
	if ( empty( $checked['ext'] ) || ! in_array( strtolower( $checked['ext'] ), array( 'jpg', 'jpeg', 'png', 'webp' ), true ) ) {
		@unlink( $upload['file'] );
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'پسوند فایل مجاز نیست.' ), 400 );
	}

	$attachment_id = wp_insert_attachment(
		array(
			'guid'           => $upload['url'],
			'post_mime_type' => $mime,
			'post_title'     => sanitize_file_name( pathinfo( $filename, PATHINFO_FILENAME ) ),
			'post_content'   => '',
			'post_status'    => 'inherit',
		),
		$upload['file']
	);
	if ( is_wp_error( $attachment_id ) || ! $attachment_id ) {
		@unlink( $upload['file'] );
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'ثبت پیوست در کتابخانه رسانه ناموفق بود.' ), 500 );
	}
	require_once ABSPATH . 'wp-admin/includes/image.php';
	$meta = wp_generate_attachment_metadata( $attachment_id, $upload['file'] );
	if ( is_array( $meta ) ) {
		wp_update_attachment_metadata( $attachment_id, $meta );
	}

	return new WP_REST_Response(
		array(
			'ok'            => true,
			'attachmentId'  => (int) $attachment_id,
			'attachmentUrl' => esc_url_raw( $upload['url'] ),
		),
		200
	);
}

/**
 * Read-only reconciliation report comparing calculated internal stock (from ledger)
 * against current WooCommerce product stock quantities and latest recorded Okala sync run.
 * NEVER fabricates Okala sync timestamps if none exist.
 */
function taraz_inv_rest_reconciliation( WP_REST_Request $request ) {
	global $wpdb;
	$t_mov  = taraz_table( 'inventory_movements' );
	$t_iss  = taraz_table( 'inventory_issues' );
	$t_sync = taraz_table( 'sync_runs' );

	$stock_rows = $wpdb->get_results(
		"SELECT wc_product_id,
		        SUM(CASE WHEN direction = 'in' THEN quantity ELSE -quantity END) AS internal_qty,
		        SUM(CASE WHEN direction = 'in' THEN quantity ELSE 0 END) AS total_in,
		        SUM(CASE WHEN direction = 'out' THEN quantity ELSE 0 END) AS total_out,
		        SUM(CASE WHEN movement_type = 'waste_out' THEN quantity ELSE 0 END) AS waste_qty,
		        MAX(movement_date) AS last_movement_at
		 FROM {$t_mov}
		 WHERE wc_product_id IS NOT NULL
		 GROUP BY wc_product_id", // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		ARRAY_A
	);
	$by_pid = array();
	foreach ( is_array( $stock_rows ) ? $stock_rows : array() as $r ) {
		$by_pid[ (int) $r['wc_product_id'] ] = $r;
	}

	$issue_rows = $wpdb->get_results(
		"SELECT wc_product_id, COUNT(*) AS issue_count
		 FROM {$t_iss}
		 WHERE wc_product_id IS NOT NULL
		 GROUP BY wc_product_id", // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		ARRAY_A
	);
	$issues_by_pid = array();
	foreach ( is_array( $issue_rows ) ? $issue_rows : array() as $ir ) {
		$issues_by_pid[ (int) $ir['wc_product_id'] ] = (int) $ir['issue_count'];
	}

	$items = array();
	if ( function_exists( 'wc_get_products' ) ) {
		$products = wc_get_products( array( 'limit' => 250, 'status' => array( 'publish', 'private' ) ) );
		foreach ( $products as $p ) {
			if ( ! $p instanceof WC_Product ) {
				continue;
			}
			$pid        = (int) $p->get_id();
			$wc_stock   = $p->managing_stock() ? $p->get_stock_quantity() : null;
			$stat       = $by_pid[ $pid ] ?? null;
			$int_stock  = $stat ? round( (float) $stat['internal_qty'], 3 ) : 0.0;
			$variance   = $wc_stock !== null ? round( $int_stock - (float) $wc_stock, 3 ) : null;
			$items[]    = array(
				'wcProductId'    => $pid,
				'productName'    => (string) $p->get_name(),
				'sku'            => (string) $p->get_sku(),
				'internalStock'  => $int_stock,
				'wcStock'        => $wc_stock !== null ? (float) $wc_stock : null,
				'variance'       => $variance,
				'totalIn'        => $stat ? round( (float) $stat['total_in'], 3 ) : 0.0,
				'totalOut'       => $stat ? round( (float) $stat['total_out'], 3 ) : 0.0,
				'wasteQty'       => $stat ? round( (float) $stat['waste_qty'], 3 ) : 0.0,
				'issueCount'     => (int) ( $issues_by_pid[ $pid ] ?? 0 ),
				'lastMovementAt' => ( $stat && ! empty( $stat['last_movement_at'] ) ) ? gmdate( 'c', strtotime( (string) $stat['last_movement_at'] . ' UTC' ) ) : null,
			);
		}
	}

	$last_sync = $wpdb->get_row(
		"SELECT id, status, started_at, finished_at, next_expected_at, checked_count, updated_count, stock_changed_count, error_count, summary_text
		 FROM {$t_sync}
		 WHERE source = 'okala'
		 ORDER BY started_at DESC
		 LIMIT 1", // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		ARRAY_A
	);

	return new WP_REST_Response(
		array(
			'ok'           => true,
			'observedAt'   => gmdate( 'c' ),
			'lastOkalaRun' => $last_sync ? array(
				'id'                => (int) $last_sync['id'],
				'status'            => (string) $last_sync['status'],
				'startedAt'         => gmdate( 'c', strtotime( (string) $last_sync['started_at'] . ' UTC' ) ?: time() ),
				'finishedAt'        => ! empty( $last_sync['finished_at'] ) ? gmdate( 'c', strtotime( (string) $last_sync['finished_at'] . ' UTC' ) ) : null,
				'nextExpectedAt'    => ! empty( $last_sync['next_expected_at'] ) ? gmdate( 'c', strtotime( (string) $last_sync['next_expected_at'] . ' UTC' ) ) : null,
				'checkedCount'      => (int) $last_sync['checked_count'],
				'updatedCount'      => (int) $last_sync['updated_count'],
				'stockChangedCount' => (int) $last_sync['stock_changed_count'],
				'errorCount'        => (int) $last_sync['error_count'],
				'summaryText'       => (string) ( $last_sync['summary_text'] ?? '' ),
			) : null,
			'items'        => $items,
		),
		200
	);
}
