<?php
/**
 * Stage 2.2b — Order Operations, Fulfillment Workflow, SLA, and Issues APIs for Taraz (تراز).
 *
 * Uses existing `taraz_order_ops`, `taraz_order_issues`, `taraz_audit_logs`,
 * `taraz_idempotency`, and `taraz_tasks` tables.
 * NEVER mutates WooCommerce order status or sends WooCommerce customer emails.
 * Fully HPOS-compatible (uses WooCommerce CRUD APIs only).
 * Compatible with WordPress 6.0+ / PHP 7.4+.
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

function taraz_order_ops_allowed_statuses() {
	return array(
		'new',
		'reviewing',
		'preparing',
		'ready',
		'out_for_delivery',
		'delivered',
		'cancelled',
	);
}

function taraz_order_ops_active_statuses() {
	return array(
		'new',
		'reviewing',
		'preparing',
		'ready',
		'out_for_delivery',
	);
}

function taraz_order_ops_allowed_fulfillment_types() {
	return array( 'delivery', 'pickup' );
}

function taraz_order_ops_allowed_issue_types() {
	return array(
		'stock_shortage',
		'price_change',
		'customer_unreachable',
		'address_error',
		'delivery_delay',
		'payment_issue',
		'damaged_item',
		'other',
	);
}

function taraz_order_ops_allowed_issue_severities() {
	return array( 'low', 'medium', 'high', 'critical' );
}

function taraz_order_ops_allowed_issue_statuses() {
	return array( 'open', 'investigating', 'resolved', 'dismissed' );
}

function taraz_order_ops_iso_utc( $mysql_datetime ) {
	if ( ! is_string( $mysql_datetime ) || trim( $mysql_datetime ) === '' ) {
		return null;
	}
	$ts = strtotime( trim( $mysql_datetime ) . ' UTC' );
	if ( $ts === false || $ts <= 0 ) {
		return null;
	}
	return gmdate( 'c', $ts );
}

function taraz_order_ops_order_created_utc( WC_Order $order ) {
	$dt = $order->get_date_created();
	if ( $dt instanceof WC_DateTime ) {
		return gmdate( 'Y-m-d H:i:s', $dt->getTimestamp() );
	}
	return gmdate( 'Y-m-d H:i:s' );
}

/**
 * Infer initial fulfillment_type from WooCommerce shipping methods without modifying the order.
 */
function taraz_order_ops_infer_fulfillment_type( WC_Order $order ) {
	$shipping_methods = $order->get_shipping_methods();
	if ( is_array( $shipping_methods ) ) {
		foreach ( $shipping_methods as $method ) {
			if ( ! is_object( $method ) ) {
				continue;
			}
			$method_id = method_exists( $method, 'get_method_id' ) ? strtolower( (string) $method->get_method_id() ) : '';
			$name      = method_exists( $method, 'get_name' ) ? (string) $method->get_name() : '';
			if ( strpos( $method_id, 'local_pickup' ) !== false || strpos( $method_id, 'pickup' ) !== false ) {
				return 'pickup';
			}
			if ( mb_stripos( $name, 'حضوری' ) !== false || mb_stripos( $name, 'مراجعه' ) !== false || stripos( $name, 'pickup' ) !== false ) {
				return 'pickup';
			}
		}
	}
	return 'delivery';
}

/**
 * Strict transition matrix tailored by fulfillment_type (`delivery` vs `pickup`).
 */
function taraz_order_ops_allowed_transitions( $from_status, $fulfillment_type ) {
	$is_pickup = $fulfillment_type === 'pickup';
	$matrix    = array(
		'new'              => array( 'reviewing', 'preparing', 'cancelled' ),
		'reviewing'        => array( 'new', 'preparing', 'cancelled' ),
		'preparing'        => array( 'reviewing', 'ready', 'cancelled' ),
		'ready'            => $is_pickup
			? array( 'preparing', 'delivered', 'cancelled' )
			: array( 'preparing', 'out_for_delivery', 'cancelled' ),
		'out_for_delivery' => $is_pickup
			? array( 'ready', 'delivered', 'cancelled' )
			: array( 'ready', 'delivered', 'cancelled' ),
		'delivered'        => array( 'ready', 'preparing', 'reviewing' ),
		'cancelled'        => array( 'new', 'reviewing' ),
	);
	return isset( $matrix[ $from_status ] ) ? $matrix[ $from_status ] : array();
}

/**
 * Validate transition + mandatory reason when reopening terminal stages.
 * Returns true on success or WP_Error( code, message, [ 'status' => 400 ] ).
 */
function taraz_order_ops_validate_transition( $from_status, $to_status, $fulfillment_type, $reason = '' ) {
	if ( ! in_array( $to_status, taraz_order_ops_allowed_statuses(), true ) ) {
		return new WP_Error( 'taraz_invalid_op_status', 'مرحله عملیاتی انتخاب‌شده معتبر نیست.', array( 'status' => 400 ) );
	}
	if ( ! in_array( $fulfillment_type, taraz_order_ops_allowed_fulfillment_types(), true ) ) {
		return new WP_Error( 'taraz_invalid_fulfillment_type', 'روش دریافت سفارش معتبر نیست.', array( 'status' => 400 ) );
	}
	if ( $from_status === $to_status ) {
		return true;
	}

	if ( $fulfillment_type === 'pickup' && $to_status === 'out_for_delivery' ) {
		return new WP_Error(
			'taraz_pickup_no_courier',
			'برای سفارش‌های تحویل حضوری (pickup)، انتقال به مرحله «در حال ارسال» مجاز نیست.',
			array( 'status' => 400 )
		);
	}
	if ( $fulfillment_type === 'delivery' && $from_status === 'ready' && $to_status === 'delivered' ) {
		return new WP_Error(
			'taraz_delivery_requires_courier',
			'برای سفارش‌های ارسال با پیک (delivery)، ابتدا باید به مرحله «در حال ارسال» منتقل شوند.',
			array( 'status' => 400 )
		);
	}

	$allowed = taraz_order_ops_allowed_transitions( $from_status, $fulfillment_type );
	if ( ! in_array( $to_status, $allowed, true ) ) {
		return new WP_Error(
			'taraz_invalid_transition',
			'انتقال مستقیم بین این دو مرحله مجاز نیست.',
			array( 'status' => 400 )
		);
	}

	if ( in_array( $from_status, array( 'delivered', 'cancelled' ), true ) && mb_strlen( trim( (string) $reason ) ) < 3 ) {
		return new WP_Error(
			'taraz_reopen_reason_required',
			'برای بازگشایی سفارش تحویل‌شده یا لغوشده، ثبت دلیل (حداقل ۳ کاراکتر) الزامی است.',
			array( 'status' => 400 )
		);
	}

	return true;
}

/**
 * SLA thresholds in minutes (`warning`, `overdue`) per stage and fulfillment_type.
 */
function taraz_order_ops_sla_thresholds( $op_status, $fulfillment_type = 'delivery' ) {
	if ( $op_status === 'new' ) {
		return array( 'warning' => 15, 'overdue' => 30 );
	}
	if ( $op_status === 'reviewing' ) {
		return array( 'warning' => 30, 'overdue' => 60 );
	}
	if ( $op_status === 'preparing' ) {
		return array( 'warning' => 45, 'overdue' => 90 );
	}
	if ( $op_status === 'ready' ) {
		return $fulfillment_type === 'pickup'
			? array( 'warning' => 120, 'overdue' => 240 )
			: array( 'warning' => 30, 'overdue' => 60 );
	}
	if ( $op_status === 'out_for_delivery' ) {
		return array( 'warning' => 45, 'overdue' => 90 );
	}
	return null;
}

function taraz_order_ops_compute_sla( $op_status, $fulfillment_type, $stage_entered_utc, $now_ts = null ) {
	$now_ts     = $now_ts === null ? time() : (int) $now_ts;
	$thresholds = taraz_order_ops_sla_thresholds( $op_status, $fulfillment_type );
	$entered_ts = is_string( $stage_entered_utc ) && $stage_entered_utc !== ''
		? strtotime( $stage_entered_utc . ' UTC' )
		: false;

	if ( ! $entered_ts || $entered_ts <= 0 ) {
		return array(
			'stageEnteredAt'      => null,
			'stageElapsedMinutes' => 0,
			'alertLevel'          => 'none',
			'alertThresholds'     => $thresholds,
		);
	}

	$elapsed = max( 0, (int) floor( ( $now_ts - $entered_ts ) / 60 ) );
	$level   = 'none';
	if ( is_array( $thresholds ) ) {
		if ( $elapsed >= $thresholds['overdue'] ) {
			$level = 'overdue';
		} elseif ( $elapsed >= $thresholds['warning'] ) {
			$level = 'warning';
		}
	}

	return array(
		'stageEnteredAt'      => gmdate( 'c', $entered_ts ),
		'stageElapsedMinutes' => $elapsed,
		'alertLevel'          => $level,
		'alertThresholds'     => $thresholds,
	);
}

function taraz_order_ops_resolve_user_label( $user_id, $snapshot = null ) {
	$uid = absint( $user_id );
	if ( $uid <= 0 ) {
		return null;
	}
	$user = get_user_by( 'id', $uid );
	if ( $user instanceof WP_User ) {
		return (string) ( $user->display_name ?: $user->user_login );
	}
	if ( is_string( $snapshot ) && trim( $snapshot ) !== '' ) {
		return trim( $snapshot ) . ' (حساب غیرفعال)';
	}
	return 'کاربر حذف‌شده (#' . $uid . ')';
}

function taraz_order_ops_map_row( $row, WC_Order $order = null, $open_issue_count = 0, $linked_task_count = 0, $linked_open_task_count = 0 ) {
	$now_ts = time();
	if ( $row === null ) {
		$created_utc = $order ? taraz_order_ops_order_created_utc( $order ) : gmdate( 'Y-m-d H:i:s', $now_ts );
		$fulfillment = $order ? taraz_order_ops_infer_fulfillment_type( $order ) : 'delivery';
		$sla         = taraz_order_ops_compute_sla( 'new', $fulfillment, $created_utc, $now_ts );

		return array(
			'orderId'             => $order ? (int) $order->get_id() : 0,
			'persisted'           => false,
			'opStatus'            => 'new',
			'fulfillmentType'     => $fulfillment,
			'assigneeUserId'      => null,
			'assigneeName'        => null,
			'prepMinutes'         => null,
			'deliveryMinutes'     => null,
			'cancelReason'        => '',
			'stockShortage'       => false,
			'priceChanged'        => false,
			'notes'               => '',
			'opStartedAt'         => null,
			'opReadyAt'           => null,
			'opOutForDeliveryAt'  => null,
			'opDeliveredAt'       => null,
			'opCancelledAt'       => null,
			'statusChangedAt'     => taraz_order_ops_iso_utc( $created_utc ),
			'stageEnteredAt'      => $sla['stageEnteredAt'],
			'stageElapsedMinutes' => $sla['stageElapsedMinutes'],
			'alertLevel'          => $sla['alertLevel'],
			'alertThresholds'     => $sla['alertThresholds'],
			'version'             => 0,
			'updatedBy'           => 0,
			'updatedByName'       => null,
			'updatedAt'           => null,
			'openIssueCount'      => (int) $open_issue_count,
			'linkedTaskCount'     => (int) $linked_task_count,
			'linkedOpenTaskCount' => (int) $linked_open_task_count,
		);
	}

	$op_status    = in_array( (string) $row->op_status, taraz_order_ops_allowed_statuses(), true ) ? (string) $row->op_status : 'new';
	$fulfillment  = in_array( (string) ( $row->fulfillment_type ?? 'delivery' ), taraz_order_ops_allowed_fulfillment_types(), true ) ? (string) $row->fulfillment_type : 'delivery';
	$entered_utc  = ! empty( $row->status_changed_at ) ? (string) $row->status_changed_at : ( ! empty( $row->updated_at ) ? (string) $row->updated_at : ( $order ? taraz_order_ops_order_created_utc( $order ) : null ) );
	$sla          = taraz_order_ops_compute_sla( $op_status, $fulfillment, $entered_utc, $now_ts );
	$assignee_id  = isset( $row->assignee_user_id ) && $row->assignee_user_id !== null ? absint( $row->assignee_user_id ) : null;
	$assignee_lbl = $assignee_id ? taraz_order_ops_resolve_user_label( $assignee_id, $row->assignee_name_snapshot ?? null ) : null;
	$updated_by   = absint( $row->updated_by ?? 0 );

	return array(
		'orderId'             => (int) $row->order_id,
		'persisted'           => true,
		'opStatus'            => $op_status,
		'fulfillmentType'     => $fulfillment,
		'assigneeUserId'      => $assignee_id && $assignee_id > 0 ? $assignee_id : null,
		'assigneeName'        => $assignee_lbl,
		'prepMinutes'         => $row->prep_minutes !== null ? (int) $row->prep_minutes : null,
		'deliveryMinutes'     => ( $fulfillment === 'delivery' && $row->delivery_minutes !== null ) ? (int) $row->delivery_minutes : null,
		'cancelReason'        => $row->cancel_reason !== null ? (string) $row->cancel_reason : '',
		'stockShortage'       => (bool) ( $row->stock_shortage ?? 0 ),
		'priceChanged'        => (bool) ( $row->price_changed ?? 0 ),
		'notes'               => $row->notes !== null ? (string) $row->notes : '',
		'opStartedAt'         => taraz_order_ops_iso_utc( $row->op_started_at ?? null ),
		'opReadyAt'           => taraz_order_ops_iso_utc( $row->op_ready_at ?? null ),
		'opOutForDeliveryAt'  => taraz_order_ops_iso_utc( $row->op_out_for_delivery_at ?? null ),
		'opDeliveredAt'       => taraz_order_ops_iso_utc( $row->op_delivered_at ?? null ),
		'opCancelledAt'       => taraz_order_ops_iso_utc( $row->op_cancelled_at ?? null ),
		'statusChangedAt'     => taraz_order_ops_iso_utc( $entered_utc ),
		'stageEnteredAt'      => $sla['stageEnteredAt'],
		'stageElapsedMinutes' => $sla['stageElapsedMinutes'],
		'alertLevel'          => $sla['alertLevel'],
		'alertThresholds'     => $sla['alertThresholds'],
		'version'             => isset( $row->version ) ? (int) $row->version : 1,
		'updatedBy'           => $updated_by,
		'updatedByName'       => $updated_by > 0 ? taraz_order_ops_resolve_user_label( $updated_by ) : null,
		'updatedAt'           => taraz_order_ops_iso_utc( $row->updated_at ?? null ),
		'openIssueCount'      => (int) $open_issue_count,
		'linkedTaskCount'     => (int) $linked_task_count,
		'linkedOpenTaskCount' => (int) $linked_open_task_count,
	);
}

function taraz_order_ops_map_issue_row( $row ) {
	$creator_id  = absint( $row->created_by ?? 0 );
	$resolver_id = isset( $row->resolved_by ) && $row->resolved_by !== null ? absint( $row->resolved_by ) : null;
	return array(
		'id'              => (int) $row->id,
		'orderId'         => (int) $row->order_id,
		'issueType'       => (string) $row->issue_type,
		'severity'        => (string) $row->severity,
		'description'     => (string) $row->description,
		'status'          => (string) $row->status,
		'resolutionNote'  => $row->resolution_note !== null ? (string) $row->resolution_note : '',
		'createdBy'       => $creator_id,
		'createdByName'   => $creator_id > 0 ? taraz_order_ops_resolve_user_label( $creator_id, $row->created_by_snapshot ?? null ) : 'سیستم',
		'resolvedBy'      => $resolver_id && $resolver_id > 0 ? $resolver_id : null,
		'resolvedByName'  => $resolver_id ? taraz_order_ops_resolve_user_label( $resolver_id, $row->resolved_by_snapshot ?? null ) : null,
		'resolvedAt'      => taraz_order_ops_iso_utc( $row->resolved_at ?? null ),
		'version'         => isset( $row->version ) ? (int) $row->version : 1,
		'createdAt'       => taraz_order_ops_iso_utc( $row->created_at ?? null ),
		'updatedAt'       => taraz_order_ops_iso_utc( $row->updated_at ?? null ),
	);
}

function taraz_order_ops_idempotency_to_response( array $lock ) {
	if ( $lock['state'] === 'replay' ) {
		return new WP_REST_Response( $lock['response'], (int) ( $lock['httpStatus'] ?? 200 ) );
	}
	$resp = new WP_REST_Response(
		array(
			'ok'    => false,
			'code'  => $lock['code'] ?? 'idempotency_key_conflict',
			'error' => $lock['error'] ?? 'تداخل در کلید یکتایی درخواست رخ داد.',
		),
		(int) ( $lock['status'] ?? 409 )
	);
	if ( ! empty( $lock['retryAfter'] ) ) {
		$resp->header( 'Retry-After', (string) (int) $lock['retryAfter'] );
	}
	return $resp;
}

/**
 * Ensure a baseline `taraz_order_ops` row exists for `$order_id` without overwriting existing data.
 */
function taraz_order_ops_ensure_row( $order_id, WC_Order $order, $actor_id = 0 ) {
	global $wpdb;
	$table       = taraz_table( 'order_ops' );
	$now_utc     = gmdate( 'Y-m-d H:i:s' );
	$created_utc = taraz_order_ops_order_created_utc( $order );
	$fulfillment = taraz_order_ops_infer_fulfillment_type( $order );
	$currency    = function_exists( 'get_woocommerce_currency' ) ? get_woocommerce_currency() : 'IRT';

	$wpdb->query(
		$wpdb->prepare(
			"INSERT IGNORE INTO {$table} (order_id, op_status, fulfillment_type, currency, stock_shortage, price_changed, status_changed_at, version, updated_by, updated_at) VALUES (%d, 'new', %s, %s, 0, 0, %s, 1, %d, %s)", // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
			absint( $order_id ),
			$fulfillment,
			substr( sanitize_text_field( (string) $currency ), 0, 3 ),
			$created_utc,
			absint( $actor_id ),
			$now_utc
		)
	);
}

/**
 * Recalculate `stock_shortage` and `price_changed` summary flags on `taraz_order_ops`
 * from active (`open`, `investigating`) records in `taraz_order_issues`.
 */
function taraz_order_ops_sync_issue_flags( $order_id, WC_Order $order, $actor_id = 0 ) {
	global $wpdb;
	$ops_table    = taraz_table( 'order_ops' );
	$issues_table = taraz_table( 'order_issues' );
	$oid          = absint( $order_id );

	taraz_order_ops_ensure_row( $oid, $order, $actor_id );

	$summary = $wpdb->get_row(
		$wpdb->prepare(
			"SELECT
				SUM(CASE WHEN issue_type = 'stock_shortage' THEN 1 ELSE 0 END) AS stock_cnt,
				SUM(CASE WHEN issue_type = 'price_change' THEN 1 ELSE 0 END) AS price_cnt
			 FROM {$issues_table}
			 WHERE order_id = %d AND status IN ('open', 'investigating')", // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
			$oid
		)
	);

	$stock_flag = (int) ( $summary->stock_cnt ?? 0 ) > 0 ? 1 : 0;
	$price_flag = (int) ( $summary->price_cnt ?? 0 ) > 0 ? 1 : 0;

	$updated = $wpdb->update(
		$ops_table,
		array(
			'stock_shortage' => $stock_flag,
			'price_changed'  => $price_flag,
			'updated_at'     => gmdate( 'Y-m-d H:i:s' ),
		),
		array( 'order_id' => $oid ),
		array( '%d', '%d', '%s' ),
		array( '%d' )
	);

	return array(
		'ok'            => $updated !== false,
		'stockShortage' => (bool) $stock_flag,
		'priceChanged'  => (bool) $price_flag,
	);
}

/**
 * Count open issues and linked tasks across a batch of order IDs (avoids N+1 queries).
 */
function taraz_order_ops_batch_counts( array $order_ids ) {
	global $wpdb;
	$ids = array_values( array_unique( array_filter( array_map( 'absint', $order_ids ) ) ) );
	$out = array(
		'openIssues'       => array(),
		'openIssueTypes'   => array(),
		'linkedTasks'      => array(),
		'linkedOpenTasks'  => array(),
	);
	if ( empty( $ids ) ) {
		return $out;
	}

	$issues_table = taraz_table( 'order_issues' );
	$tasks_table  = taraz_table( 'tasks' );

	foreach ( array_chunk( $ids, 200 ) as $chunk ) {
		$ph = implode( ', ', array_fill( 0, count( $chunk ), '%d' ) );

		$issue_rows = $wpdb->get_results(
			$wpdb->prepare(
				"SELECT order_id, issue_type, COUNT(*) AS cnt FROM {$issues_table} WHERE status IN ('open', 'investigating') AND order_id IN ({$ph}) GROUP BY order_id, issue_type", // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
				...$chunk
			)
		);
		if ( is_array( $issue_rows ) ) {
			foreach ( $issue_rows as $ir ) {
				$oid = absint( $ir->order_id );
				$cnt = (int) $ir->cnt;
				$out['openIssues'][ $oid ] = ( $out['openIssues'][ $oid ] ?? 0 ) + $cnt;
				if ( ! isset( $out['openIssueTypes'][ $oid ] ) ) {
					$out['openIssueTypes'][ $oid ] = array();
				}
				$out['openIssueTypes'][ $oid ][] = (string) $ir->issue_type;
			}
		}

		$task_rows = $wpdb->get_results(
			$wpdb->prepare(
				"SELECT linked_order_id, COUNT(*) AS total_cnt, SUM(CASE WHEN status IN ('todo', 'in_progress') THEN 1 ELSE 0 END) AS open_cnt FROM {$tasks_table} WHERE deleted_at IS NULL AND linked_order_id IN ({$ph}) GROUP BY linked_order_id", // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
				...$chunk
			)
		);
		if ( is_array( $task_rows ) ) {
			foreach ( $task_rows as $tr ) {
				$oid = absint( $tr->linked_order_id );
				$out['linkedTasks'][ $oid ]     = (int) ( $tr->total_cnt ?? 0 );
				$out['linkedOpenTasks'][ $oid ] = (int) ( $tr->open_cnt ?? 0 );
			}
		}
	}

	return $out;
}

/**
 * Count how many times an order has previously reached `delivered` (via audit logs + initial timestamp).
 */
function taraz_order_ops_delivery_attempt_count( $order_id, $has_initial_delivered ) {
	global $wpdb;
	$logs_table = taraz_table( 'audit_logs' );
	$cnt        = (int) $wpdb->get_var(
		$wpdb->prepare(
			"SELECT COUNT(*) FROM {$logs_table} WHERE entity_type = 'order' AND entity_id = %s AND event_type = 'order_op_redelivered'", // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
			(string) absint( $order_id )
		)
	);
	return ( $has_initial_delivered ? 1 : 0 ) + $cnt;
}

function taraz_order_ops_register_routes() {
	register_rest_route(
		'taraz/v1',
		'/orders/(?P<id>\d+)',
		array(
			'methods'             => WP_REST_Server::READABLE,
			'permission_callback' => 'taraz_wc_can_manage',
			'callback'            => 'taraz_order_ops_rest_get_order',
		)
	);

	register_rest_route(
		'taraz/v1',
		'/order-ops/board',
		array(
			'methods'             => WP_REST_Server::READABLE,
			'permission_callback' => 'taraz_wc_can_manage',
			'callback'            => 'taraz_order_ops_rest_board',
		)
	);

	register_rest_route(
		'taraz/v1',
		'/order-ops/(?P<order_id>\d+)',
		array(
			'methods'             => WP_REST_Server::CREATABLE,
			'permission_callback' => 'taraz_wc_can_manage',
			'callback'            => 'taraz_order_ops_rest_update',
		)
	);

	register_rest_route(
		'taraz/v1',
		'/order-ops/(?P<order_id>\d+)/history',
		array(
			'methods'             => WP_REST_Server::READABLE,
			'permission_callback' => 'taraz_wc_can_manage',
			'callback'            => 'taraz_order_ops_rest_history',
		)
	);

	register_rest_route(
		'taraz/v1',
		'/order-ops/(?P<order_id>\d+)/issues',
		array(
			array(
				'methods'             => WP_REST_Server::READABLE,
				'permission_callback' => 'taraz_wc_can_manage',
				'callback'            => 'taraz_order_ops_rest_list_issues',
			),
			array(
				'methods'             => WP_REST_Server::CREATABLE,
				'permission_callback' => 'taraz_wc_can_manage',
				'callback'            => 'taraz_order_ops_rest_create_issue',
			),
		)
	);

	register_rest_route(
		'taraz/v1',
		'/order-ops/issues/(?P<issue_id>\d+)',
		array(
			'methods'             => WP_REST_Server::CREATABLE,
			'permission_callback' => 'taraz_wc_can_manage',
			'callback'            => 'taraz_order_ops_rest_update_issue',
		)
	);
}

/**
 * GET /orders/{id} — Single WooCommerce order (HPOS-safe) enriched with internal ops & counters.
 */
function taraz_order_ops_rest_get_order( WP_REST_Request $request ) {
	if ( ! class_exists( 'WooCommerce' ) ) {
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

	global $wpdb;
	$ops_table = taraz_table( 'order_ops' );
	$ops_row   = $wpdb->get_row( $wpdb->prepare( "SELECT * FROM {$ops_table} WHERE order_id = %d LIMIT 1", $order_id ) ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
	$counts    = taraz_order_ops_batch_counts( array( $order_id ) );

	return rest_ensure_response(
		array(
			'ok'    => true,
			'order' => taraz_wc_map_order( $order, array() ),
			'ops'   => taraz_order_ops_map_row(
				$ops_row ?: null,
				$order,
				$counts['openIssues'][ $order_id ] ?? 0,
				$counts['linkedTasks'][ $order_id ] ?? 0,
				$counts['linkedOpenTasks'][ $order_id ] ?? 0
			),
		)
	);
}

/**
 * GET /order-ops/board — Kanban board data across all 7 stages without N+1 queries.
 * - Open ops rows (5 active stages) and non-terminal WC orders (`pending`, `processing`, `on-hold`)
 *   are ALWAYS included regardless of age.
 * - Closed ops rows (`delivered`, `cancelled`) and terminal WC orders without an ops row are
 *   scoped to the requested recent window (default 14 days).
 */
function taraz_order_ops_rest_board( WP_REST_Request $request ) {
	if ( ! class_exists( 'WooCommerce' ) ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'ووکامرس فعال نیست.' ), 400 );
	}

	global $wpdb;
	$ops_table = taraz_table( 'order_ops' );

	$days      = max( 1, min( 365, absint( $request->get_param( 'days' ) ) ?: 14 ) );
	$date_from = taraz_tasks_validate_date( (string) $request->get_param( 'date_from' ) );
	$date_to   = taraz_tasks_validate_date( (string) $request->get_param( 'date_to' ) );

	$tz = taraz_store_timezone();
	if ( $date_from !== '' ) {
		$from_utc = ( new DateTimeImmutable( $date_from . ' 00:00:00', $tz ) )->setTimezone( new DateTimeZone( 'UTC' ) )->format( 'Y-m-d H:i:s' );
	} else {
		$from_utc = gmdate( 'Y-m-d H:i:s', time() - ( $days * DAY_IN_SECONDS ) );
	}
	if ( $date_to !== '' ) {
		$to_utc = ( new DateTimeImmutable( $date_to . ' 23:59:59', $tz ) )->setTimezone( new DateTimeZone( 'UTC' ) )->format( 'Y-m-d H:i:s' );
	} else {
		$to_utc = gmdate( 'Y-m-d H:i:s', time() + 60 );
	}

	// 1) Fetch ALL open order_ops rows regardless of age + closed order_ops inside selected window.
	$ops_rows = $wpdb->get_results(
		$wpdb->prepare(
			"SELECT * FROM {$ops_table}
			 WHERE op_status IN ('new', 'reviewing', 'preparing', 'ready', 'out_for_delivery')
			    OR (op_status IN ('delivered', 'cancelled') AND COALESCE(status_changed_at, updated_at) BETWEEN %s AND %s)
			 ORDER BY COALESCE(status_changed_at, updated_at) DESC
			 LIMIT 500", // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
			$from_utc,
			$to_utc
		)
	);

	$ops_by_order = array();
	$candidate_ids = array();
	if ( is_array( $ops_rows ) ) {
		foreach ( $ops_rows as $r ) {
			$oid = absint( $r->order_id );
			if ( $oid > 0 ) {
				$ops_by_order[ $oid ] = $r;
				$candidate_ids[ $oid ] = $oid;
			}
		}
	}

	// 2) Fetch ALL non-terminal WC orders regardless of age (HPOS-safe).
	$non_terminal_orders = wc_get_orders(
		array(
			'status'  => array( 'pending', 'processing', 'on-hold' ),
			'limit'   => 300,
			'orderby' => 'date',
			'order'   => 'DESC',
		)
	);

	$orders_by_id = array();
	if ( is_array( $non_terminal_orders ) ) {
		foreach ( $non_terminal_orders as $ord ) {
			if ( $ord instanceof WC_Order ) {
				$oid = (int) $ord->get_id();
				$orders_by_id[ $oid ]  = $ord;
				$candidate_ids[ $oid ] = $oid;
			}
		}
	}

	// 3) Fetch recent WC orders (including terminal statuses without ops rows) in date window.
	$recent_wc_orders = wc_get_orders(
		array(
			'limit'        => 300,
			'orderby'      => 'date',
			'order'        => 'DESC',
			'date_created' => $from_utc . '...' . $to_utc,
		)
	);
	if ( is_array( $recent_wc_orders ) ) {
		foreach ( $recent_wc_orders as $ord ) {
			if ( $ord instanceof WC_Order ) {
				$oid = (int) $ord->get_id();
				$orders_by_id[ $oid ]  = $ord;
				$candidate_ids[ $oid ] = $oid;
			}
		}
	}

	// 4) Load any missing WooCommerce orders referenced by open/windowed ops rows (chunked, HPOS-safe).
	$missing_ids = array();
	foreach ( array_keys( $candidate_ids ) as $oid ) {
		if ( ! isset( $orders_by_id[ $oid ] ) ) {
			$missing_ids[] = $oid;
		}
	}
	foreach ( array_chunk( $missing_ids, 100 ) as $chunk ) {
		$fetched = wc_get_orders(
			array(
				'include' => $chunk,
				'limit'   => count( $chunk ),
				'orderby' => 'date',
				'order'   => 'DESC',
			)
		);
		if ( is_array( $fetched ) ) {
			foreach ( $fetched as $ord ) {
				if ( $ord instanceof WC_Order ) {
					$orders_by_id[ (int) $ord->get_id() ] = $ord;
				}
			}
		}
	}

	// 5) Load ops rows for any WC orders not yet in $ops_by_order (e.g. a closed order still inside recent WC window).
	$missing_ops_ids = array();
	foreach ( array_keys( $orders_by_id ) as $oid ) {
		if ( ! isset( $ops_by_order[ $oid ] ) ) {
			$missing_ops_ids[] = $oid;
		}
	}
	foreach ( array_chunk( $missing_ops_ids, 200 ) as $chunk ) {
		$ph   = implode( ', ', array_fill( 0, count( $chunk ), '%d' ) );
		$rows = $wpdb->get_results(
			$wpdb->prepare(
				"SELECT * FROM {$ops_table} WHERE order_id IN ({$ph})", // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
				...$chunk
			)
		);
		if ( is_array( $rows ) ) {
			foreach ( $rows as $r ) {
				$ops_by_order[ absint( $r->order_id ) ] = $r;
			}
		}
	}

	$all_ids = array_keys( $orders_by_id );
	$counts  = taraz_order_ops_batch_counts( $all_ids );

	// Filters.
	$filter_op_status   = sanitize_key( (string) $request->get_param( 'op_status' ) );
	$filter_wc_status   = sanitize_key( (string) $request->get_param( 'wc_status' ) );
	$filter_fulfillment = sanitize_key( (string) $request->get_param( 'fulfillment_type' ) );
	$filter_assignee    = (string) $request->get_param( 'assignee_id' );
	$filter_open_issue  = (string) $request->get_param( 'has_open_issue' ) === '1';
	$filter_issue_type  = sanitize_key( (string) $request->get_param( 'issue_type' ) );
	$filter_search      = trim( sanitize_text_field( (string) $request->get_param( 'search' ) ) );

	$columns = array();
	foreach ( taraz_order_ops_allowed_statuses() as $st ) {
		$columns[ $st ] = 0;
	}

	$items       = array();
	$now_from_ts = strtotime( $from_utc . ' UTC' );
	$now_to_ts   = strtotime( $to_utc . ' UTC' );

	foreach ( $orders_by_id as $oid => $order ) {
		$ops_row = $ops_by_order[ $oid ] ?? null;
		$ops     = taraz_order_ops_map_row(
			$ops_row,
			$order,
			$counts['openIssues'][ $oid ] ?? 0,
			$counts['linkedTasks'][ $oid ] ?? 0,
			$counts['linkedOpenTasks'][ $oid ] ?? 0
		);

		// Enforce exact terminal visibility window after merging missing ops rows.
		$wc_status = (string) $order->get_status();
		if ( in_array( $ops['opStatus'], array( 'delivered', 'cancelled' ), true ) ) {
			$ref_ts = $ops['statusChangedAt'] ? strtotime( $ops['statusChangedAt'] ) : false;
			if ( ! $ref_ts || $ref_ts < $now_from_ts || $ref_ts > $now_to_ts ) {
				continue;
			}
		} elseif ( ! $ops['persisted'] && in_array( $wc_status, array( 'completed', 'cancelled', 'refunded', 'failed' ), true ) ) {
			$created_ts = strtotime( taraz_order_ops_order_created_utc( $order ) . ' UTC' );
			if ( ! $created_ts || $created_ts < $now_from_ts || $created_ts > $now_to_ts ) {
				continue;
			}
		}

		// Column counts reflect the unfiltered board window.
		if ( isset( $columns[ $ops['opStatus'] ] ) ) {
			$columns[ $ops['opStatus'] ]++;
		}

		// Apply optional filters.
		if ( $filter_op_status !== '' && $filter_op_status !== 'all' && $ops['opStatus'] !== $filter_op_status ) {
			continue;
		}
		if ( $filter_wc_status !== '' && $filter_wc_status !== 'all' && $wc_status !== $filter_wc_status ) {
			continue;
		}
		if ( $filter_fulfillment !== '' && $filter_fulfillment !== 'all' && $ops['fulfillmentType'] !== $filter_fulfillment ) {
			continue;
		}
		if ( $filter_assignee === 'unassigned' && $ops['assigneeUserId'] !== null ) {
			continue;
		} elseif ( $filter_assignee !== '' && $filter_assignee !== 'all' && $filter_assignee !== 'unassigned' && (int) $ops['assigneeUserId'] !== absint( $filter_assignee ) ) {
			continue;
		}
		if ( $filter_open_issue && $ops['openIssueCount'] <= 0 ) {
			continue;
		}
		if ( $filter_issue_type !== '' && $filter_issue_type !== 'all' ) {
			$types = $counts['openIssueTypes'][ $oid ] ?? array();
			if ( ! in_array( $filter_issue_type, $types, true ) ) {
				continue;
			}
		}

		$mapped_order = taraz_wc_map_order( $order, array() );
		if ( $filter_search !== '' ) {
			$haystack = strtolower(
				implode(
					' ',
					array(
						$mapped_order['number'],
						$mapped_order['customerName'],
						$mapped_order['customerPhone'],
						$mapped_order['city'],
					)
				)
			);
			if ( mb_stripos( $haystack, $filter_search ) === false ) {
				continue;
			}
		}

		$items[] = array(
			'order' => $mapped_order,
			'ops'   => $ops,
		);
	}

	usort(
		$items,
		function ( $a, $b ) {
			$ts_a = ! empty( $a['ops']['statusChangedAt'] ) ? strtotime( $a['ops']['statusChangedAt'] ) : 0;
			$ts_b = ! empty( $b['ops']['statusChangedAt'] ) ? strtotime( $b['ops']['statusChangedAt'] ) : 0;
			return $ts_b <=> $ts_a;
		}
	);

	return rest_ensure_response(
		array(
			'ok'            => true,
			'storeTimezone' => taraz_store_timezone_string(),
			'serverTime'    => gmdate( 'c' ),
			'window'        => array(
				'days'     => $days,
				'dateFrom' => taraz_order_ops_iso_utc( $from_utc ),
				'dateTo'   => taraz_order_ops_iso_utc( $to_utc ),
			),
			'columns'       => $columns,
			'total'         => count( $items ),
			'items'         => $items,
		)
	);
}

/**
 * POST /order-ops/{order_id} — Atomic update of internal order ops.
 * Strictly guarded by Idempotency (request_hash lock), expectedVersion concurrency,
 * fulfillment_type transition matrix, write-once milestone timestamps, and InnoDB/non-InnoDB handling.
 */
function taraz_order_ops_rest_update( WP_REST_Request $request ) {
	if ( ! class_exists( 'WooCommerce' ) ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'ووکامرس فعال نیست.' ), 400 );
	}

	global $wpdb;
	$order_id = absint( $request->get_param( 'order_id' ) );
	if ( $order_id <= 0 ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'شناسه سفارش نامعتبر است.' ), 400 );
	}

	$order = wc_get_order( $order_id );
	if ( ! $order instanceof WC_Order ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'سفارش یافت نشد.' ), 404 );
	}

	$actor_id = get_current_user_id();
	$endpoint = 'order-ops/' . $order_id;
	$params   = $request->get_json_params();
	if ( ! is_array( $params ) || empty( $params ) ) {
		$params = $request->get_body_params();
		if ( ! is_array( $params ) ) {
			$params = array();
		}
	}

	$idem_key = taraz_extract_idempotency_key( $request );
	$req_hash = $idem_key !== '' ? taraz_idempotency_hash( $endpoint, $params ) : '';

	if ( $idem_key !== '' ) {
		$lock = taraz_idempotency_acquire( $idem_key, $endpoint, $actor_id, $req_hash );
		if ( $lock['state'] !== 'acquired' && $lock['state'] !== 'bypass' ) {
			return taraz_order_ops_idempotency_to_response( $lock );
		}
	}

	$ops_table        = taraz_table( 'order_ops' );
	$is_transactional = taraz_db_are_tables_innodb( array( 'order_ops', 'audit_logs', 'idempotency' ) );
	$tx_started       = false;
	$audit_warning    = false;

	try {
		if ( $is_transactional ) {
			$wpdb->query( 'START TRANSACTION' );
			$tx_started = true;
		}

		// Ensure baseline row exists safely before locking/updating.
		taraz_order_ops_ensure_row( $order_id, $order, $actor_id );

		$select_sql = $is_transactional
			? "SELECT * FROM {$ops_table} WHERE order_id = %d LIMIT 1 FOR UPDATE"
			: "SELECT * FROM {$ops_table} WHERE order_id = %d LIMIT 1";
		$existing   = $wpdb->get_row( $wpdb->prepare( $select_sql, $order_id ) ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		if ( ! $existing ) {
			throw new RuntimeException( 'خطا در خواندن رکورد عملیاتی سفارش.', 500 );
		}

		$current_version     = isset( $existing->version ) ? (int) $existing->version : 1;
		$current_status      = in_array( (string) $existing->op_status, taraz_order_ops_allowed_statuses(), true ) ? (string) $existing->op_status : 'new';
		$current_fulfillment = in_array( (string) ( $existing->fulfillment_type ?? 'delivery' ), taraz_order_ops_allowed_fulfillment_types(), true ) ? (string) $existing->fulfillment_type : 'delivery';

		// Optimistic concurrency check (`expectedVersion`).
		if ( array_key_exists( 'expectedVersion', $params ) && $params['expectedVersion'] !== null && $params['expectedVersion'] !== '' ) {
			$expected_version = (int) $params['expectedVersion'];
			if ( $expected_version < 0 ) {
				throw new RuntimeException( 'مقدار expectedVersion نامعتبر است.', 400 );
			}
			if ( ( $expected_version > 0 && $expected_version !== $current_version ) || ( $expected_version === 0 && $current_version > 1 ) ) {
				if ( $tx_started ) {
					$wpdb->query( 'ROLLBACK' );
					$tx_started = false;
				}
				if ( $idem_key !== '' ) {
					taraz_idempotency_fail( $idem_key, $endpoint, $actor_id, $req_hash, 409 );
				}
				$counts = taraz_order_ops_batch_counts( array( $order_id ) );
				return new WP_REST_Response(
					array(
						'ok'         => false,
						'code'       => 'version_conflict',
						'error'      => 'این سفارش توسط نشست یا کاربر دیگری به‌روزرسانی شده است. لطفاً اطلاعات را تازه کنید.',
						'currentOps' => taraz_order_ops_map_row(
							$existing,
							$order,
							$counts['openIssues'][ $order_id ] ?? 0,
							$counts['linkedTasks'][ $order_id ] ?? 0,
							$counts['linkedOpenTasks'][ $order_id ] ?? 0
						),
					),
					409
				);
			}
		}

		$next_fulfillment = $current_fulfillment;
		$fulfillment_changed = false;
		if ( array_key_exists( 'fulfillmentType', $params ) ) {
			$raw_ft = sanitize_key( (string) $params['fulfillmentType'] );
			if ( ! in_array( $raw_ft, taraz_order_ops_allowed_fulfillment_types(), true ) ) {
				throw new RuntimeException( 'روش دریافت سفارش نامعتبر است.', 400 );
			}
			if ( $raw_ft !== $current_fulfillment ) {
				if ( $raw_ft === 'pickup' && $current_status === 'out_for_delivery' && ( ! isset( $params['opStatus'] ) || sanitize_key( (string) $params['opStatus'] ) === 'out_for_delivery' ) ) {
					throw new RuntimeException( 'برای تغییر روش دریافت به تحویل حضوری، ابتدا سفارش را از مرحله «در حال ارسال» خارج کنید.', 400 );
				}
				$next_fulfillment    = $raw_ft;
				$fulfillment_changed = true;
			}
		}

		$reason         = trim( sanitize_textarea_field( (string) ( $params['reason'] ?? '' ) ) );
		$next_status    = $current_status;
		$status_changed = false;
		if ( array_key_exists( 'opStatus', $params ) ) {
			$raw_status = sanitize_key( (string) $params['opStatus'] );
			$valid      = taraz_order_ops_validate_transition( $current_status, $raw_status, $next_fulfillment, $reason );
			if ( is_wp_error( $valid ) ) {
				throw new RuntimeException( $valid->get_error_message(), 400 );
			}
			if ( $raw_status !== $current_status ) {
				$next_status    = $raw_status;
				$status_changed = true;
			}
		}

		$updates = array();
		$events  = array();
		$now_utc = gmdate( 'Y-m-d H:i:s' );

		if ( $fulfillment_changed ) {
			$updates['fulfillment_type'] = $next_fulfillment;
			$events[] = array(
				'type'    => 'order_op_fulfillment_changed',
				'message' => 'روش دریافت سفارش تغییر یافت.',
				'context' => array(
					'from'   => $current_fulfillment,
					'to'     => $next_fulfillment,
					'reason' => $reason,
				),
			);
		}

		if ( $status_changed ) {
			$updates['op_status']         = $next_status;
			$updates['status_changed_at'] = $now_utc;

			// Write-once historical milestone timestamps (never wiped or overwritten).
			if ( in_array( $next_status, array( 'reviewing', 'preparing' ), true ) && empty( $existing->op_started_at ) ) {
				$updates['op_started_at'] = $now_utc;
			}
			if ( $next_status === 'ready' && empty( $existing->op_ready_at ) ) {
				$updates['op_ready_at'] = $now_utc;
				if ( $existing->prep_minutes === null ) {
					$start_utc = ! empty( $existing->op_started_at )
						? (string) $existing->op_started_at
						: ( ! empty( $updates['op_started_at'] ) ? (string) $updates['op_started_at'] : taraz_order_ops_order_created_utc( $order ) );
					$start_ts = strtotime( $start_utc . ' UTC' );
					$ready_ts = strtotime( $now_utc . ' UTC' );
					if ( $start_ts && $ready_ts ) {
						$updates['prep_minutes'] = max( 0, (int) round( ( $ready_ts - $start_ts ) / 60 ) );
					}
				}
			}
			if ( $next_status === 'out_for_delivery' && empty( $existing->op_out_for_delivery_at ) ) {
				$updates['op_out_for_delivery_at'] = $now_utc;
			}
			if ( $next_status === 'delivered' ) {
				$is_redelivery = ! empty( $existing->op_delivered_at );
				if ( ! $is_redelivery ) {
					$updates['op_delivered_at'] = $now_utc;
					if ( $next_fulfillment === 'delivery' && $existing->delivery_minutes === null ) {
						$del_start_utc = ! empty( $existing->op_out_for_delivery_at )
							? (string) $existing->op_out_for_delivery_at
							: ( ! empty( $existing->op_ready_at ) ? (string) $existing->op_ready_at : '' );
						if ( $del_start_utc !== '' ) {
							$ds_ts  = strtotime( $del_start_utc . ' UTC' );
							$del_ts = strtotime( $now_utc . ' UTC' );
							if ( $ds_ts && $del_ts ) {
								$updates['delivery_minutes'] = max( 0, (int) round( ( $del_ts - $ds_ts ) / 60 ) );
							}
						}
					}
				} else {
					$attempt       = taraz_order_ops_delivery_attempt_count( $order_id, true ) + 1;
					$cycle_start   = ! empty( $existing->status_changed_at ) ? strtotime( (string) $existing->status_changed_at . ' UTC' ) : false;
					$cycle_minutes = $cycle_start ? max( 0, (int) round( ( strtotime( $now_utc . ' UTC' ) - $cycle_start ) / 60 ) ) : null;
					$events[]      = array(
						'type'    => 'order_op_redelivered',
						'message' => 'سفارش مجدداً تحویل شد.',
						'context' => array(
							'fromStatus'           => $current_status,
							'toStatus'             => 'delivered',
							'deliveryAttempt'      => $attempt,
							'cycleDurationMinutes' => $cycle_minutes,
							'firstDeliveredAt'     => taraz_order_ops_iso_utc( $existing->op_delivered_at ),
							'reason'               => $reason,
						),
					);
				}
			}
			if ( $next_status === 'cancelled' ) {
				if ( empty( $existing->op_cancelled_at ) ) {
					$updates['op_cancelled_at'] = $now_utc;
				}
				if ( array_key_exists( 'cancelReason', $params ) ) {
					$updates['cancel_reason'] = mb_substr( sanitize_text_field( (string) $params['cancelReason'] ), 0, 255 );
				} elseif ( $reason !== '' ) {
					$updates['cancel_reason'] = mb_substr( $reason, 0, 255 );
				}
			}

			// Reopening from a terminal stage (`delivered` or `cancelled`).
			if ( in_array( $current_status, array( 'delivered', 'cancelled' ), true ) ) {
				$prev_cancel = $existing->cancel_reason !== null ? (string) $existing->cancel_reason : '';
				if ( $current_status === 'cancelled' ) {
					$updates['cancel_reason'] = null;
				}
				$events[] = array(
					'type'    => 'order_op_reopened',
					'message' => $current_status === 'cancelled' ? 'سفارش لغوشده بازگشایی شد.' : 'سفارش تحویل‌شده به مرحله قبل بازگردانده شد.',
					'context' => array(
						'fromStatus'           => $current_status,
						'toStatus'             => $next_status,
						'reason'               => $reason,
						'previousCancelReason' => $current_status === 'cancelled' ? $prev_cancel : null,
						'fulfillmentType'      => $next_fulfillment,
					),
				);
			} else {
				$events[] = array(
					'type'    => 'order_op_status_changed',
					'message' => 'مرحله عملیاتی سفارش تغییر کرد.',
					'context' => array(
						'fromStatus'      => $current_status,
						'toStatus'        => $next_status,
						'fulfillmentType' => $next_fulfillment,
						'reason'          => $reason,
					),
				);
			}
		}

		if ( array_key_exists( 'assigneeUserId', $params ) ) {
			$assignee_res = taraz_tasks_resolve_assignee( $params['assigneeUserId'] );
			if ( is_wp_error( $assignee_res ) ) {
				throw new RuntimeException( $assignee_res->get_error_message(), 400 );
			}
			$prev_aid = $existing->assignee_user_id !== null && absint( $existing->assignee_user_id ) > 0 ? absint( $existing->assignee_user_id ) : null;
			if ( $prev_aid !== $assignee_res['id'] ) {
				$prev_name                         = $prev_aid ? taraz_order_ops_resolve_user_label( $prev_aid, $existing->assignee_name_snapshot ?? null ) : null;
				$updates['assignee_user_id']       = $assignee_res['id'];
				$updates['assignee_name_snapshot'] = $assignee_res['snapshot'];
				// Responsibility change NEVER auto-updates linked tasks in `taraz_tasks`.
				$events[] = array(
					'type'    => 'order_op_assignee_changed',
					'message' => 'مسئول سفارش تغییر کرد.',
					'context' => array(
						'fromUserId' => $prev_aid,
						'toUserId'   => $assignee_res['id'],
						'fromName'   => $prev_name,
						'toName'     => $assignee_res['snapshot'],
					),
				);
			}
		}

		if ( array_key_exists( 'notes', $params ) ) {
			$new_notes = sanitize_textarea_field( (string) $params['notes'] );
			$old_notes = $existing->notes !== null ? (string) $existing->notes : '';
			if ( $new_notes !== $old_notes ) {
				$updates['notes'] = $new_notes !== '' ? $new_notes : null;
				$events[] = array(
					'type'    => 'order_op_notes_updated',
					'message' => 'یادداشت داخلی عملیات سفارش به‌روزرسانی شد.',
					'context' => array( 'hasNotes' => $new_notes !== '' ),
				);
			}
		}

		if ( array_key_exists( 'cancelReason', $params ) && ! $status_changed ) {
			$new_cr = mb_substr( sanitize_text_field( (string) $params['cancelReason'] ), 0, 255 );
			$old_cr = $existing->cancel_reason !== null ? (string) $existing->cancel_reason : '';
			if ( $new_cr !== $old_cr && $next_status === 'cancelled' ) {
				$updates['cancel_reason'] = $new_cr !== '' ? $new_cr : null;
				$events[] = array(
					'type'    => 'order_op_updated',
					'message' => 'علت لغو سفارش ویرایش شد.',
					'context' => array( 'cancelReason' => $new_cr ),
				);
			}
		}

		// No-Op guard: no version increment or duplicate audit event when nothing actually changed.
		if ( empty( $updates ) ) {
			$counts   = taraz_order_ops_batch_counts( array( $order_id ) );
			$response = array(
				'ok'                => true,
				'noOp'              => true,
				'storageEngineMode' => $is_transactional ? 'transactional' : 'non_transactional',
				'auditWarning'      => false,
				'ops'               => taraz_order_ops_map_row(
					$existing,
					$order,
					$counts['openIssues'][ $order_id ] ?? 0,
					$counts['linkedTasks'][ $order_id ] ?? 0,
					$counts['linkedOpenTasks'][ $order_id ] ?? 0
				),
			);
			if ( $idem_key !== '' ) {
				$ok_idem = taraz_idempotency_complete( $idem_key, $endpoint, $actor_id, $req_hash, $response, 200 );
				if ( $is_transactional && ! $ok_idem ) {
					throw new RuntimeException( 'خطا در ثبت تکمیل Idempotency.', 500 );
				}
			}
			if ( $tx_started ) {
				$committed  = $wpdb->query( 'COMMIT' );
				$tx_started = false;
				if ( $committed === false ) {
					throw new RuntimeException( 'خطا در نهایی‌سازی تراکنش دیتابیس.', 500 );
				}
			}
			return rest_ensure_response( $response );
		}

		// Conditional atomic UPDATE with `version = version + 1`.
		$updates['updated_by'] = $actor_id;
		$updates['updated_at'] = $now_utc;

		$set_parts = array();
		$set_vals  = array();
		foreach ( $updates as $col => $val ) {
			if ( $val === null ) {
				$set_parts[] = "`{$col}` = NULL";
			} elseif ( is_int( $val ) ) {
				$set_parts[] = "`{$col}` = %d";
				$set_vals[]  = $val;
			} else {
				$set_parts[] = "`{$col}` = %s";
				$set_vals[]  = (string) $val;
			}
		}
		$set_parts[] = '`version` = `version` + 1';
		$set_vals[]  = $order_id;
		$set_vals[]  = $current_version;

		$sql_update = "UPDATE {$ops_table} SET " . implode( ', ', $set_parts ) . ' WHERE order_id = %d AND version = %d';
		$res_update = $wpdb->query( $wpdb->prepare( $sql_update, ...$set_vals ) ); // phpcs:ignore WordPress.DB.PreparedSQL.NotPrepared

		if ( $res_update === false || $wpdb->rows_affected !== 1 ) {
			if ( $tx_started ) {
				$wpdb->query( 'ROLLBACK' );
				$tx_started = false;
			}
			if ( $idem_key !== '' ) {
				taraz_idempotency_fail( $idem_key, $endpoint, $actor_id, $req_hash, 409 );
			}
			$latest = $wpdb->get_row( $wpdb->prepare( "SELECT * FROM {$ops_table} WHERE order_id = %d LIMIT 1", $order_id ) ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
			$counts = taraz_order_ops_batch_counts( array( $order_id ) );
			return new WP_REST_Response(
				array(
					'ok'         => false,
					'code'       => 'version_conflict',
					'error'      => 'تداخل هم‌زمانی رخ داد؛ سفارش توسط درخواست دیگری تغییر کرده است.',
					'currentOps' => taraz_order_ops_map_row(
						$latest ?: null,
						$order,
						$counts['openIssues'][ $order_id ] ?? 0,
						$counts['linkedTasks'][ $order_id ] ?? 0,
						$counts['linkedOpenTasks'][ $order_id ] ?? 0
					),
				),
				409
			);
		}

		// Record all structured audit events.
		foreach ( $events as $ev ) {
			$logged = taraz_audit_log(
				$ev['type'],
				$ev['message'],
				array(
					'actor_user_id' => $actor_id,
					'entity_type'   => 'order',
					'entity_id'     => $order_id,
					'context'       => $ev['context'],
				)
			);
			if ( ! $logged ) {
				if ( $is_transactional ) {
					throw new RuntimeException( 'خطا در ثبت تاریخچه تغییرات سفارش.', 500 );
				}
				$audit_warning = true;
				error_log( '[Taraz] Failed writing order audit log in non-transactional mode for order #' . $order_id );
			}
		}

		$updated_row = $wpdb->get_row( $wpdb->prepare( "SELECT * FROM {$ops_table} WHERE order_id = %d LIMIT 1", $order_id ) ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		$counts      = taraz_order_ops_batch_counts( array( $order_id ) );
		$response    = array(
			'ok'                => true,
			'storageEngineMode' => $is_transactional ? 'transactional' : 'non_transactional',
			'auditWarning'      => $audit_warning,
			'ops'               => taraz_order_ops_map_row(
				$updated_row ?: null,
				$order,
				$counts['openIssues'][ $order_id ] ?? 0,
				$counts['linkedTasks'][ $order_id ] ?? 0,
				$counts['linkedOpenTasks'][ $order_id ] ?? 0
			),
		);

		// Complete Idempotency INSIDE the same InnoDB transaction.
		if ( $idem_key !== '' ) {
			$ok_idem = taraz_idempotency_complete( $idem_key, $endpoint, $actor_id, $req_hash, $response, 200 );
			if ( $is_transactional && ! $ok_idem ) {
				throw new RuntimeException( 'خطا در نهایی‌سازی کلید یکتایی درخواست.', 500 );
			}
		}

		if ( $tx_started ) {
			$committed  = $wpdb->query( 'COMMIT' );
			$tx_started = false;
			if ( $committed === false ) {
				throw new RuntimeException( 'خطا در نهایی‌سازی تراکنش دیتابیس.', 500 );
			}
		}

		return rest_ensure_response( $response );
	} catch ( Throwable $e ) {
		if ( $tx_started ) {
			$wpdb->query( 'ROLLBACK' );
		}
		$status_code = $e->getCode() >= 400 && $e->getCode() < 600 ? (int) $e->getCode() : 500;
		if ( $idem_key !== '' ) {
			taraz_idempotency_fail( $idem_key, $endpoint, $actor_id, $req_hash, $status_code );
		}
		return new WP_REST_Response(
			array(
				'ok'    => false,
				'error' => $e->getMessage() ?: 'خطا در به‌روزرسانی عملیات سفارش.',
			),
			$status_code
		);
	}
}

/**
 * GET /order-ops/{order_id}/history — Unified timeline using composite `entity_lookup` index.
 */
function taraz_order_ops_rest_history( WP_REST_Request $request ) {
	global $wpdb;
	$order_id   = absint( $request->get_param( 'order_id' ) );
	$logs_table = taraz_table( 'audit_logs' );

	if ( $order_id <= 0 ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'شناسه سفارش نامعتبر است.' ), 400 );
	}

	$rows = $wpdb->get_results(
		$wpdb->prepare(
			"SELECT id, event_type, severity, actor_user_id, message, context_json, created_at
			 FROM {$logs_table}
			 WHERE entity_type = 'order' AND entity_id = %s
			 ORDER BY created_at DESC, id DESC
			 LIMIT 150", // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
			(string) $order_id
		)
	);

	$entries = array();
	if ( is_array( $rows ) ) {
		foreach ( $rows as $r ) {
			$actor = absint( $r->actor_user_id );
			$ctx   = $r->context_json ? json_decode( (string) $r->context_json, true ) : null;
			$entries[] = array(
				'id'        => (int) $r->id,
				'eventType' => (string) $r->event_type,
				'severity'  => (string) $r->severity,
				'actorId'   => $actor,
				'actorName' => $actor > 0 ? taraz_order_ops_resolve_user_label( $actor ) : 'سیستم',
				'message'   => (string) $r->message,
				'context'   => is_array( $ctx ) ? $ctx : null,
				'createdAt' => taraz_order_ops_iso_utc( $r->created_at ),
			);
		}
	}

	return rest_ensure_response(
		array(
			'ok'      => true,
			'orderId' => $order_id,
			'history' => $entries,
		)
	);
}

/**
 * GET /order-ops/{order_id}/issues
 */
function taraz_order_ops_rest_list_issues( WP_REST_Request $request ) {
	global $wpdb;
	$order_id     = absint( $request->get_param( 'order_id' ) );
	$issues_table = taraz_table( 'order_issues' );
	if ( $order_id <= 0 ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'شناسه سفارش نامعتبر است.' ), 400 );
	}

	$where  = array( 'order_id = %d' );
	$params = array( $order_id );
	$status = sanitize_key( (string) $request->get_param( 'status' ) );
	if ( $status !== '' && $status !== 'all' && in_array( $status, taraz_order_ops_allowed_issue_statuses(), true ) ) {
		$where[]  = 'status = %s';
		$params[] = $status;
	}
	$where_sql = 'WHERE ' . implode( ' AND ', $where );
	$rows      = $wpdb->get_results(
		$wpdb->prepare(
			"SELECT * FROM {$issues_table} {$where_sql} ORDER BY FIELD(status, 'open', 'investigating', 'resolved', 'dismissed'), created_at DESC LIMIT 100", // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
			...$params
		)
	);

	$issues = array();
	if ( is_array( $rows ) ) {
		foreach ( $rows as $r ) {
			$issues[] = taraz_order_ops_map_issue_row( $r );
		}
	}

	return rest_ensure_response(
		array(
			'ok'      => true,
			'orderId' => $order_id,
			'issues'  => $issues,
		)
	);
}

/**
 * POST /order-ops/{order_id}/issues — Create issue, sync ops flags, log audit, complete Idempotency.
 */
function taraz_order_ops_rest_create_issue( WP_REST_Request $request ) {
	if ( ! class_exists( 'WooCommerce' ) ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'ووکامرس فعال نیست.' ), 400 );
	}

	global $wpdb;
	$order_id = absint( $request->get_param( 'order_id' ) );
	if ( $order_id <= 0 ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'شناسه سفارش نامعتبر است.' ), 400 );
	}
	$order = wc_get_order( $order_id );
	if ( ! $order instanceof WC_Order ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'سفارش یافت نشد.' ), 404 );
	}

	$actor_id = get_current_user_id();
	$endpoint = 'order-ops/' . $order_id . '/issues';
	$params   = $request->get_json_params();
	if ( ! is_array( $params ) || empty( $params ) ) {
		$params = $request->get_body_params();
		if ( ! is_array( $params ) ) {
			$params = array();
		}
	}

	$idem_key = taraz_extract_idempotency_key( $request );
	$req_hash = $idem_key !== '' ? taraz_idempotency_hash( $endpoint, $params ) : '';

	if ( $idem_key !== '' ) {
		$lock = taraz_idempotency_acquire( $idem_key, $endpoint, $actor_id, $req_hash );
		if ( $lock['state'] !== 'acquired' && $lock['state'] !== 'bypass' ) {
			return taraz_order_ops_idempotency_to_response( $lock );
		}
	}

	$issue_type  = sanitize_key( (string) ( $params['issueType'] ?? '' ) );
	$severity    = sanitize_key( (string) ( $params['severity'] ?? 'medium' ) );
	$description = trim( sanitize_textarea_field( (string) ( $params['description'] ?? '' ) ) );

	if ( ! in_array( $issue_type, taraz_order_ops_allowed_issue_types(), true ) ) {
		if ( $idem_key !== '' ) {
			taraz_idempotency_fail( $idem_key, $endpoint, $actor_id, $req_hash, 400 );
		}
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'نوع مشکل نامعتبر است.' ), 400 );
	}
	if ( ! in_array( $severity, taraz_order_ops_allowed_issue_severities(), true ) ) {
		$severity = 'medium';
	}
	if ( mb_strlen( $description ) < 3 ) {
		if ( $idem_key !== '' ) {
			taraz_idempotency_fail( $idem_key, $endpoint, $actor_id, $req_hash, 400 );
		}
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'توضیحات مشکل باید حداقل ۳ کاراکتر باشد.' ), 400 );
	}

	$issues_table     = taraz_table( 'order_issues' );
	$is_transactional = taraz_db_are_tables_innodb( array( 'order_ops', 'order_issues', 'audit_logs', 'idempotency' ) );
	$tx_started       = false;
	$audit_warning    = false;

	try {
		if ( $is_transactional ) {
			$wpdb->query( 'START TRANSACTION' );
			$tx_started = true;
		}

		$user     = get_user_by( 'id', $actor_id );
		$snapshot = $user instanceof WP_User ? (string) ( $user->display_name ?: $user->user_login ) : '';
		$now_utc  = gmdate( 'Y-m-d H:i:s' );

		$inserted = $wpdb->insert(
			$issues_table,
			array(
				'order_id'            => $order_id,
				'issue_type'          => $issue_type,
				'severity'            => $severity,
				'description'         => $description,
				'status'              => 'open',
				'created_by'          => $actor_id,
				'created_by_snapshot' => $snapshot !== '' ? $snapshot : null,
				'idempotency_key'     => $idem_key !== '' ? $idem_key : null,
				'version'             => 1,
				'created_at'          => $now_utc,
				'updated_at'          => $now_utc,
			),
			array( '%d', '%s', '%s', '%s', '%s', '%d', '%s', '%s', '%d', '%s', '%s' )
		);
		if ( ! $inserted ) {
			throw new RuntimeException( 'خطا در ثبت مشکل سفارش.', 500 );
		}
		$issue_id = (int) $wpdb->insert_id;

		$flags = taraz_order_ops_sync_issue_flags( $order_id, $order, $actor_id );
		if ( $is_transactional && ! $flags['ok'] ) {
			throw new RuntimeException( 'خطا در همگام‌سازی پرچم‌های سفارش.', 500 );
		}

		$logged = taraz_audit_log(
			'order_issue_created',
			'مشکل جدید برای سفارش ثبت شد.',
			array(
				'severity'      => in_array( $severity, array( 'high', 'critical' ), true ) ? 'warning' : 'info',
				'actor_user_id' => $actor_id,
				'entity_type'   => 'order',
				'entity_id'     => $order_id,
				'context'       => array(
					'issueId'   => $issue_id,
					'issueType' => $issue_type,
					'severity'  => $severity,
				),
			)
		);
		if ( ! $logged ) {
			if ( $is_transactional ) {
				throw new RuntimeException( 'خطا در ثبت تاریخچه مشکل سفارش.', 500 );
			}
			$audit_warning = true;
			error_log( '[Taraz] Failed writing issue audit log in non-transactional mode for order #' . $order_id );
		}

		$row      = $wpdb->get_row( $wpdb->prepare( "SELECT * FROM {$issues_table} WHERE id = %d LIMIT 1", $issue_id ) ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		$response = array(
			'ok'                => true,
			'storageEngineMode' => $is_transactional ? 'transactional' : 'non_transactional',
			'auditWarning'      => $audit_warning,
			'issue'             => taraz_order_ops_map_issue_row( $row ),
			'flags'             => array(
				'stockShortage' => $flags['stockShortage'],
				'priceChanged'  => $flags['priceChanged'],
			),
		);

		if ( $idem_key !== '' ) {
			$ok_idem = taraz_idempotency_complete( $idem_key, $endpoint, $actor_id, $req_hash, $response, 200 );
			if ( $is_transactional && ! $ok_idem ) {
				throw new RuntimeException( 'خطا در نهایی‌سازی کلید یکتایی.', 500 );
			}
		}

		if ( $tx_started ) {
			$committed  = $wpdb->query( 'COMMIT' );
			$tx_started = false;
			if ( $committed === false ) {
				throw new RuntimeException( 'خطا در نهایی‌سازی تراکنش دیتابیس.', 500 );
			}
		}

		return rest_ensure_response( $response );
	} catch ( Throwable $e ) {
		if ( $tx_started ) {
			$wpdb->query( 'ROLLBACK' );
		}
		$status_code = $e->getCode() >= 400 && $e->getCode() < 600 ? (int) $e->getCode() : 500;
		if ( $idem_key !== '' ) {
			taraz_idempotency_fail( $idem_key, $endpoint, $actor_id, $req_hash, $status_code );
		}
		return new WP_REST_Response( array( 'ok' => false, 'error' => $e->getMessage() ?: 'خطا در ثبت مشکل.' ), $status_code );
	}
}

/**
 * POST /order-ops/issues/{issue_id} — Update/transition an issue with expectedVersion + flag resync.
 */
function taraz_order_ops_rest_update_issue( WP_REST_Request $request ) {
	if ( ! class_exists( 'WooCommerce' ) ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'ووکامرس فعال نیست.' ), 400 );
	}

	global $wpdb;
	$issue_id = absint( $request->get_param( 'issue_id' ) );
	if ( $issue_id <= 0 ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'شناسه مشکل نامعتبر است.' ), 400 );
	}

	$actor_id = get_current_user_id();
	$endpoint = 'order-ops/issues/' . $issue_id;
	$params   = $request->get_json_params();
	if ( ! is_array( $params ) || empty( $params ) ) {
		$params = $request->get_body_params();
		if ( ! is_array( $params ) ) {
			$params = array();
		}
	}

	$idem_key = taraz_extract_idempotency_key( $request );
	$req_hash = $idem_key !== '' ? taraz_idempotency_hash( $endpoint, $params ) : '';

	if ( $idem_key !== '' ) {
		$lock = taraz_idempotency_acquire( $idem_key, $endpoint, $actor_id, $req_hash );
		if ( $lock['state'] !== 'acquired' && $lock['state'] !== 'bypass' ) {
			return taraz_order_ops_idempotency_to_response( $lock );
		}
	}

	$issues_table     = taraz_table( 'order_issues' );
	$is_transactional = taraz_db_are_tables_innodb( array( 'order_ops', 'order_issues', 'audit_logs', 'idempotency' ) );
	$tx_started       = false;
	$audit_warning    = false;

	try {
		if ( $is_transactional ) {
			$wpdb->query( 'START TRANSACTION' );
			$tx_started = true;
		}

		$sel_sql  = $is_transactional
			? "SELECT * FROM {$issues_table} WHERE id = %d LIMIT 1 FOR UPDATE"
			: "SELECT * FROM {$issues_table} WHERE id = %d LIMIT 1";
		$existing = $wpdb->get_row( $wpdb->prepare( $sel_sql, $issue_id ) ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		if ( ! $existing ) {
			throw new RuntimeException( 'مشکل مورد نظر یافت نشد.', 404 );
		}

		$order_id = absint( $existing->order_id );
		$order    = wc_get_order( $order_id );
		if ( ! $order instanceof WC_Order ) {
			throw new RuntimeException( 'سفارش مرتبط یافت نشد.', 404 );
		}

		$current_version = isset( $existing->version ) ? (int) $existing->version : 1;
		if ( array_key_exists( 'expectedVersion', $params ) && $params['expectedVersion'] !== null && $params['expectedVersion'] !== '' ) {
			$expected_version = (int) $params['expectedVersion'];
			if ( $expected_version < 1 ) {
				throw new RuntimeException( 'مقدار expectedVersion نامعتبر است.', 400 );
			}
			if ( $expected_version !== $current_version ) {
				if ( $tx_started ) {
					$wpdb->query( 'ROLLBACK' );
					$tx_started = false;
				}
				if ( $idem_key !== '' ) {
					taraz_idempotency_fail( $idem_key, $endpoint, $actor_id, $req_hash, 409 );
				}
				return new WP_REST_Response(
					array(
						'ok'           => false,
						'code'         => 'version_conflict',
						'error'        => 'این مشکل توسط کاربر یا نشست دیگری ویرایش شده است.',
						'currentIssue' => taraz_order_ops_map_issue_row( $existing ),
					),
					409
				);
			}
		}

		$updates     = array();
		$event_type  = 'order_issue_updated';
		$event_msg   = 'مشکل سفارش به‌روزرسانی شد.';
		$event_ctx   = array( 'issueId' => $issue_id );
		$now_utc     = gmdate( 'Y-m-d H:i:s' );
		$prev_status = (string) $existing->status;
		$next_status = $prev_status;

		if ( array_key_exists( 'status', $params ) ) {
			$raw_st = sanitize_key( (string) $params['status'] );
			if ( ! in_array( $raw_st, taraz_order_ops_allowed_issue_statuses(), true ) ) {
				throw new RuntimeException( 'وضعیت مشکل نامعتبر است.', 400 );
			}
			$next_status = $raw_st;
		}

		$res_note = array_key_exists( 'resolutionNote', $params )
			? trim( sanitize_textarea_field( (string) $params['resolutionNote'] ) )
			: ( $existing->resolution_note !== null ? (string) $existing->resolution_note : '' );
		$reason   = trim( sanitize_textarea_field( (string) ( $params['reason'] ?? '' ) ) );

		if ( $next_status !== $prev_status ) {
			$closing = in_array( $next_status, array( 'resolved', 'dismissed' ), true );
			$was_closed = in_array( $prev_status, array( 'resolved', 'dismissed' ), true );

			if ( $closing && mb_strlen( $res_note ) < 2 ) {
				throw new RuntimeException( 'برای بستن مشکل، ثبت نتیجه نهایی (حداقل ۲ کاراکتر) الزامی است.', 400 );
			}
			if ( $was_closed && ! $closing && mb_strlen( $reason ) < 3 ) {
				throw new RuntimeException( 'برای بازگشایی مشکل بسته‌شده، ثبت دلیل (حداقل ۳ کاراکتر) الزامی است.', 400 );
			}

			$updates['status'] = $next_status;
			$event_ctx['fromStatus'] = $prev_status;
			$event_ctx['toStatus']   = $next_status;

			if ( $closing ) {
				$user                            = get_user_by( 'id', $actor_id );
				$updates['resolution_note']      = $res_note;
				$updates['resolved_by']          = $actor_id;
				$updates['resolved_by_snapshot'] = $user instanceof WP_User ? (string) ( $user->display_name ?: $user->user_login ) : null;
				$updates['resolved_at']          = $now_utc;
				$event_type                      = $next_status === 'resolved' ? 'order_issue_resolved' : 'order_issue_dismissed';
				$event_msg                       = $next_status === 'resolved' ? 'مشکل سفارش حل شد.' : 'مشکل سفارش رد شد.';
				$event_ctx['resolutionNote']     = $res_note;
			} elseif ( $was_closed ) {
				$event_type                        = 'order_issue_reopened';
				$event_msg                         = 'مشکل بسته‌شده بازگشایی شد.';
				$event_ctx['reason']               = $reason;
				$event_ctx['previousResolution']   = $existing->resolution_note !== null ? (string) $existing->resolution_note : '';
				$updates['resolution_note']        = null;
				$updates['resolved_by']            = null;
				$updates['resolved_by_snapshot']   = null;
				$updates['resolved_at']            = null;
			}
		} elseif ( array_key_exists( 'resolutionNote', $params ) && $res_note !== (string) ( $existing->resolution_note ?? '' ) ) {
			$updates['resolution_note'] = $res_note !== '' ? $res_note : null;
		}

		if ( array_key_exists( 'severity', $params ) ) {
			$sev = sanitize_key( (string) $params['severity'] );
			if ( ! in_array( $sev, taraz_order_ops_allowed_issue_severities(), true ) ) {
				throw new RuntimeException( 'شدت مشکل نامعتبر است.', 400 );
			}
			if ( $sev !== (string) $existing->severity ) {
				$updates['severity']   = $sev;
				$event_ctx['severity'] = array( 'from' => (string) $existing->severity, 'to' => $sev );
			}
		}

		if ( array_key_exists( 'description', $params ) ) {
			$desc = trim( sanitize_textarea_field( (string) $params['description'] ) );
			if ( mb_strlen( $desc ) < 3 ) {
				throw new RuntimeException( 'توضیحات مشکل باید حداقل ۳ کاراکتر باشد.', 400 );
			}
			if ( $desc !== (string) $existing->description ) {
				$updates['description']      = $desc;
				$event_ctx['descriptionChanged'] = true;
			}
		}

		if ( empty( $updates ) ) {
			$flags    = taraz_order_ops_sync_issue_flags( $order_id, $order, $actor_id );
			$response = array(
				'ok'                => true,
				'noOp'              => true,
				'storageEngineMode' => $is_transactional ? 'transactional' : 'non_transactional',
				'auditWarning'      => false,
				'issue'             => taraz_order_ops_map_issue_row( $existing ),
				'flags'             => array(
					'stockShortage' => $flags['stockShortage'],
					'priceChanged'  => $flags['priceChanged'],
				),
			);
			if ( $idem_key !== '' ) {
				$ok_idem = taraz_idempotency_complete( $idem_key, $endpoint, $actor_id, $req_hash, $response, 200 );
				if ( $is_transactional && ! $ok_idem ) {
					throw new RuntimeException( 'خطا در تکمیل کلید یکتایی.', 500 );
				}
			}
			if ( $tx_started ) {
				$committed  = $wpdb->query( 'COMMIT' );
				$tx_started = false;
				if ( $committed === false ) {
					throw new RuntimeException( 'خطا در نهایی‌سازی تراکنش دیتابیس.', 500 );
				}
			}
			return rest_ensure_response( $response );
		}

		$updates['updated_at'] = $now_utc;
		$set_parts = array();
		$set_vals  = array();
		foreach ( $updates as $col => $val ) {
			if ( $val === null ) {
				$set_parts[] = "`{$col}` = NULL";
			} elseif ( is_int( $val ) ) {
				$set_parts[] = "`{$col}` = %d";
				$set_vals[]  = $val;
			} else {
				$set_parts[] = "`{$col}` = %s";
				$set_vals[]  = (string) $val;
			}
		}
		$set_parts[] = '`version` = `version` + 1';
		$set_vals[]  = $issue_id;
		$set_vals[]  = $current_version;

		$res_upd = $wpdb->query(
			$wpdb->prepare(
				"UPDATE {$issues_table} SET " . implode( ', ', $set_parts ) . ' WHERE id = %d AND version = %d', // phpcs:ignore WordPress.DB.PreparedSQL.NotPrepared
				...$set_vals
			)
		);
		if ( $res_upd === false || $wpdb->rows_affected !== 1 ) {
			if ( $tx_started ) {
				$wpdb->query( 'ROLLBACK' );
				$tx_started = false;
			}
			if ( $idem_key !== '' ) {
				taraz_idempotency_fail( $idem_key, $endpoint, $actor_id, $req_hash, 409 );
			}
			return new WP_REST_Response( array( 'ok' => false, 'code' => 'version_conflict', 'error' => 'تداخل هم‌زمانی در ویرایش مشکل سفارش.' ), 409 );
		}

		$flags = taraz_order_ops_sync_issue_flags( $order_id, $order, $actor_id );
		if ( $is_transactional && ! $flags['ok'] ) {
			throw new RuntimeException( 'خطا در همگام‌سازی پرچم‌های سفارش.', 500 );
		}

		$logged = taraz_audit_log(
			$event_type,
			$event_msg,
			array(
				'actor_user_id' => $actor_id,
				'entity_type'   => 'order',
				'entity_id'     => $order_id,
				'context'       => $event_ctx,
			)
		);
		if ( ! $logged ) {
			if ( $is_transactional ) {
				throw new RuntimeException( 'خطا در ثبت تاریخچه مشکل سفارش.', 500 );
			}
			$audit_warning = true;
			error_log( '[Taraz] Failed writing issue update audit log in non-transactional mode for order #' . $order_id );
		}

		$fresh    = $wpdb->get_row( $wpdb->prepare( "SELECT * FROM {$issues_table} WHERE id = %d LIMIT 1", $issue_id ) ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		$response = array(
			'ok'                => true,
			'storageEngineMode' => $is_transactional ? 'transactional' : 'non_transactional',
			'auditWarning'      => $audit_warning,
			'issue'             => taraz_order_ops_map_issue_row( $fresh ),
			'flags'             => array(
				'stockShortage' => $flags['stockShortage'],
				'priceChanged'  => $flags['priceChanged'],
			),
		);

		if ( $idem_key !== '' ) {
			$ok_idem = taraz_idempotency_complete( $idem_key, $endpoint, $actor_id, $req_hash, $response, 200 );
			if ( $is_transactional && ! $ok_idem ) {
				throw new RuntimeException( 'خطا در نهایی‌سازی کلید یکتایی.', 500 );
			}
		}

		if ( $tx_started ) {
			$committed  = $wpdb->query( 'COMMIT' );
			$tx_started = false;
			if ( $committed === false ) {
				throw new RuntimeException( 'خطا در نهایی‌سازی تراکنش دیتابیس.', 500 );
			}
		}

		return rest_ensure_response( $response );
	} catch ( Throwable $e ) {
		if ( $tx_started ) {
			$wpdb->query( 'ROLLBACK' );
		}
		$status_code = $e->getCode() >= 400 && $e->getCode() < 600 ? (int) $e->getCode() : 500;
		if ( $idem_key !== '' ) {
			taraz_idempotency_fail( $idem_key, $endpoint, $actor_id, $req_hash, $status_code );
		}
		return new WP_REST_Response( array( 'ok' => false, 'error' => $e->getMessage() ?: 'خطا در به‌روزرسانی مشکل.' ), $status_code );
	}
}
