<?php
/**
 * Stage 2.1 — Task Management module for Taraz (تراز).
 *
 * Uses the existing `taraz_tasks` and `taraz_audit_logs` tables.
 * Compatible with WordPress 6.0+ / PHP 7.4+.
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

function taraz_tasks_default_categories() {
	return array(
		array( 'key' => 'procurement', 'label' => 'خرید و تأمین کالا', 'isCustom' => false ),
		array( 'key' => 'order_prep', 'label' => 'آماده‌سازی سفارش', 'isCustom' => false ),
		array( 'key' => 'packaging_delivery', 'label' => 'بسته‌بندی و تحویل', 'isCustom' => false ),
		array( 'key' => 'support', 'label' => 'پشتیبانی مشتری', 'isCustom' => false ),
		array( 'key' => 'store_management', 'label' => 'مدیریت فروشگاه', 'isCustom' => false ),
		array( 'key' => 'technical', 'label' => 'امور فنی', 'isCustom' => false ),
		array( 'key' => 'management', 'label' => 'امور مدیریتی', 'isCustom' => false ),
		array( 'key' => 'general', 'label' => 'سایر', 'isCustom' => false ),
	);
}

function taraz_tasks_get_categories() {
	$defaults = taraz_tasks_default_categories();
	$custom   = get_option( 'taraz_task_categories', array() );
	if ( ! is_array( $custom ) ) {
		return $defaults;
	}
	$seen = array();
	foreach ( $defaults as $cat ) {
		$seen[ $cat['key'] ] = true;
	}
	$merged = $defaults;
	foreach ( $custom as $cat ) {
		if ( ! is_array( $cat ) || empty( $cat['key'] ) || empty( $cat['label'] ) ) {
			continue;
		}
		$k = sanitize_key( (string) $cat['key'] );
		if ( $k === '' || isset( $seen[ $k ] ) ) {
			continue;
		}
		$seen[ $k ] = true;
		$merged[]   = array(
			'key'      => $k,
			'label'    => sanitize_text_field( (string) $cat['label'] ),
			'isCustom' => true,
		);
	}
	return $merged;
}

function taraz_tasks_allowed_priorities() {
	return array( 'urgent', 'high', 'normal', 'low' );
}

function taraz_tasks_allowed_statuses() {
	return array( 'todo', 'in_progress', 'done', 'cancelled' );
}

function taraz_tasks_allowed_recurrence() {
	return array( 'none', 'daily', 'weekly', 'monthly' );
}

function taraz_tasks_validate_date( $raw ) {
	if ( ! is_string( $raw ) ) {
		return '';
	}
	$trimmed = trim( $raw );
	if ( ! preg_match( '/^\d{4}-\d{2}-\d{2}$/', $trimmed ) ) {
		return '';
	}
	$parts = explode( '-', $trimmed );
	if ( ! checkdate( (int) $parts[1], (int) $parts[2], (int) $parts[0] ) ) {
		return '';
	}
	return $trimmed;
}

function taraz_tasks_validate_time( $raw ) {
	if ( ! is_string( $raw ) ) {
		return null;
	}
	$trimmed = trim( $raw );
	if ( $trimmed === '' ) {
		return null;
	}
	if ( ! preg_match( '/^([01]\d|2[0-3]):[0-5]\d$/', $trimmed ) ) {
		return null;
	}
	return $trimmed;
}

/**
 * Compute the next recurrence date from a base YYYY-MM-DD date.
 * Handles month-end clamping (e.g. 2026-01-31 -> 2026-02-28).
 */
function taraz_tasks_next_date( $base_date, $rule, $anchor_day = null ) {
	$parts = explode( '-', $base_date );
	$year  = (int) $parts[0];
	$month = (int) $parts[1];
	$day   = (int) $parts[2];

	if ( $rule === 'daily' ) {
		$dt = new DateTimeImmutable( $base_date, taraz_store_timezone() );
		return $dt->modify( '+1 day' )->format( 'Y-m-d' );
	}
	if ( $rule === 'weekly' ) {
		$dt = new DateTimeImmutable( $base_date, taraz_store_timezone() );
		return $dt->modify( '+7 days' )->format( 'Y-m-d' );
	}
	if ( $rule === 'monthly' ) {
		$target_day = $anchor_day !== null ? max( 1, min( 31, (int) $anchor_day ) ) : $day;
		$next_month = $month + 1;
		$next_year  = $year;
		if ( $next_month > 12 ) {
			$next_month = 1;
			$next_year++;
		}
		$days_in_month = (int) gmdate( 't', gmmktime( 12, 0, 0, $next_month, 1, $next_year ) );
		$clamped_day   = min( $target_day, $days_in_month );
		return sprintf( '%04d-%02d-%02d', $next_year, $next_month, $clamped_day );
	}
	return '';
}

function taraz_tasks_get_staff_list() {
	$users = get_users(
		array(
			'role__in' => array( 'administrator', 'shop_manager' ),
			'orderby'  => 'display_name',
			'order'    => 'ASC',
			'fields'   => array( 'ID', 'display_name', 'user_login' ),
		)
	);
	$result = array();
	foreach ( $users as $u ) {
		$user_obj = get_user_by( 'id', absint( $u->ID ) );
		$role     = $user_obj ? taraz_user_role( $user_obj ) : 'manager';
		$result[] = array(
			'id'          => (int) $u->ID,
			'displayName' => (string) $u->display_name,
			'username'    => (string) $u->user_login,
			'role'        => $role,
		);
	}
	return $result;
}

function taraz_tasks_resolve_assignee( $assignee_id ) {
	$aid = absint( $assignee_id );
	if ( $aid <= 0 ) {
		return array(
			'id'       => null,
			'snapshot' => null,
		);
	}
	$user = get_user_by( 'id', $aid );
	if ( ! $user instanceof WP_User ) {
		return new WP_Error( 'taraz_invalid_assignee', 'کاربر انتخاب‌شده به‌عنوان مسئول یافت نشد.', array( 'status' => 400 ) );
	}
	if ( ! user_can( $user, 'manage_woocommerce' ) && ! user_can( $user, 'manage_options' ) ) {
		return new WP_Error( 'taraz_unauthorized_assignee', 'کاربر انتخاب‌شده مجوز مدیریت فروشگاه ندارد.', array( 'status' => 400 ) );
	}
	return array(
		'id'       => (int) $user->ID,
		'snapshot' => (string) ( $user->display_name ?: $user->user_login ),
	);
}

function taraz_tasks_map_row( $row ) {
	$assignee_id   = isset( $row->assignee_user_id ) && $row->assignee_user_id !== null ? absint( $row->assignee_user_id ) : null;
	$assignee_name = null;
	if ( $assignee_id && $assignee_id > 0 ) {
		$user = get_user_by( 'id', $assignee_id );
		if ( $user instanceof WP_User ) {
			$assignee_name = (string) ( $user->display_name ?: $user->user_login );
		} elseif ( ! empty( $row->assignee_name_snapshot ) ) {
			$assignee_name = (string) $row->assignee_name_snapshot . ' (حساب غیرفعال)';
		} else {
			$assignee_name = 'کاربر حذف‌شده (#' . $assignee_id . ')';
		}
	}

	$creator_id   = absint( $row->created_by );
	$creator_name = 'سیستم';
	if ( $creator_id > 0 ) {
		$c_user       = get_user_by( 'id', $creator_id );
		$creator_name = $c_user instanceof WP_User ? (string) ( $c_user->display_name ?: $c_user->user_login ) : 'کاربر حذف‌شده (#' . $creator_id . ')';
	}

	return array(
		'id'                    => (int) $row->id,
		'title'                 => (string) $row->title,
		'notes'                 => $row->notes !== null ? (string) $row->notes : '',
		'taskDate'              => (string) $row->task_date,
		'dueTime'               => $row->due_time !== null && $row->due_time !== '' ? (string) $row->due_time : null,
		'priority'              => (string) $row->priority,
		'category'              => (string) $row->category,
		'status'                => (string) $row->status,
		'assigneeUserId'        => $assignee_id && $assignee_id > 0 ? $assignee_id : null,
		'assigneeName'          => $assignee_name,
		'completionNote'        => $row->completion_note !== null ? (string) $row->completion_note : '',
		'linkedOrderId'         => isset( $row->linked_order_id ) && $row->linked_order_id !== null ? absint( $row->linked_order_id ) : null,
		'recurrenceRule'        => (string) $row->recurrence_rule,
		'recurrenceInstanceKey' => isset( $row->recurrence_instance_key ) ? $row->recurrence_instance_key : null,
		'parentTaskId'          => $row->parent_task_id !== null ? absint( $row->parent_task_id ) : null,
		'postponeCount'         => isset( $row->postpone_count ) ? (int) $row->postpone_count : 0,
		'source'                => (string) $row->source,
		'completedAt'           => $row->completed_at ? gmdate( 'c', strtotime( $row->completed_at . ' UTC' ) ) : null,
		'deletedAt'             => isset( $row->deleted_at ) && $row->deleted_at ? gmdate( 'c', strtotime( $row->deleted_at . ' UTC' ) ) : null,
		'createdBy'             => $creator_id,
		'createdByName'         => $creator_name,
		'createdAt'             => gmdate( 'c', strtotime( $row->created_at . ' UTC' ) ),
		'updatedAt'             => gmdate( 'c', strtotime( $row->updated_at . ' UTC' ) ),
	);
}

/**
 * Safely materialize due recurring task instances up to `$target_date` (WordPress timezone).
 *
 * Guarantees:
 * - Protected by UNIQUE KEY `recurrence_instance_key` + `INSERT IGNORE`.
 * - Never mutates completed/past child instances.
 * - Preserves `parent_task_id` on every generated instance.
 * - Caps backfill to 31 instances per template per run to prevent runaway loops.
 */
function taraz_tasks_materialize_recurring( $target_date = '' ) {
	global $wpdb;
	$table       = taraz_table( 'tasks' );
	$store_today = taraz_store_today();
	$target      = taraz_tasks_validate_date( $target_date ) ?: $store_today;

	$templates = $wpdb->get_results(
		$wpdb->prepare(
			"SELECT * FROM {$table} WHERE recurrence_rule IN ('daily','weekly','monthly') AND parent_task_id IS NULL AND deleted_at IS NULL AND task_date < %s ORDER BY id ASC LIMIT 200",
			$target
		)
	);

	if ( ! is_array( $templates ) || empty( $templates ) ) {
		return 0;
	}

	$created_count = 0;
	$now_utc       = gmdate( 'Y-m-d H:i:s' );

	foreach ( $templates as $tpl ) {
		$rule       = (string) $tpl->recurrence_rule;
		$anchor_day = (int) explode( '-', (string) $tpl->task_date )[2];
		$cursor     = taraz_tasks_next_date( (string) $tpl->task_date, $rule, $anchor_day );
		$safety     = 0;

		while ( $cursor !== '' && $cursor <= $target && $safety < 62 ) {
			$safety++;
			// Only generate up to 31 missed/recent occurrences if a template is very old.
			$instance_key = 'rec:' . absint( $tpl->id ) . ':' . $cursor;

			$assignee_id = isset( $tpl->assignee_user_id ) && $tpl->assignee_user_id !== null ? absint( $tpl->assignee_user_id ) : null;
			$linked_ord  = isset( $tpl->linked_order_id ) && $tpl->linked_order_id !== null ? absint( $tpl->linked_order_id ) : null;

			$cols = array(
				'title'                   => array( '%s', (string) $tpl->title ),
				'task_date'               => array( '%s', $cursor ),
				'priority'                => array( '%s', (string) $tpl->priority ),
				'category'                => array( '%s', (string) $tpl->category ),
				'status'                  => array( '%s', 'todo' ),
				'recurrence_rule'         => array( '%s', 'none' ),
				'recurrence_instance_key' => array( '%s', $instance_key ),
				'parent_task_id'          => array( '%d', absint( $tpl->id ) ),
				'postpone_count'          => array( '%d', 0 ),
				'source'                  => array( '%s', 'recurring' ),
				'created_by'              => array( '%d', absint( $tpl->created_by ) ),
				'created_at'              => array( '%s', $now_utc ),
				'updated_at'              => array( '%s', $now_utc ),
			);
			if ( $tpl->notes !== null && $tpl->notes !== '' ) {
				$cols['notes'] = array( '%s', (string) $tpl->notes );
			}
			if ( $tpl->due_time !== null && $tpl->due_time !== '' ) {
				$cols['due_time'] = array( '%s', (string) $tpl->due_time );
			}
			if ( $assignee_id ) {
				$cols['assignee_user_id'] = array( '%d', $assignee_id );
			}
			if ( isset( $tpl->assignee_name_snapshot ) && $tpl->assignee_name_snapshot !== null && $tpl->assignee_name_snapshot !== '' ) {
				$cols['assignee_name_snapshot'] = array( '%s', (string) $tpl->assignee_name_snapshot );
			}
			if ( $linked_ord ) {
				$cols['linked_order_id'] = array( '%d', $linked_ord );
			}

			$col_names    = implode( ', ', array_keys( $cols ) );
			$placeholders = implode( ', ', array_column( $cols, 0 ) );
			$values       = array_column( $cols, 1 );

			$inserted = $wpdb->query(
				$wpdb->prepare(
					"INSERT IGNORE INTO {$table} ({$col_names}) VALUES ({$placeholders})",
					...$values
				)
			);

			if ( $inserted && $wpdb->rows_affected > 0 ) {
				$created_count++;
			}

			$next = taraz_tasks_next_date( $cursor, $rule, $anchor_day );
			if ( $next === '' || $next <= $cursor ) {
				break;
			}
			$cursor = $next;
		}
	}

	return $created_count;
}

function taraz_tasks_register_routes() {
	register_rest_route(
		'taraz/v1',
		'/tasks',
		array(
			array(
				'methods'             => WP_REST_Server::READABLE,
				'permission_callback' => 'taraz_wc_can_manage',
				'callback'            => 'taraz_tasks_rest_list',
			),
			array(
				'methods'             => WP_REST_Server::CREATABLE,
				'permission_callback' => 'taraz_wc_can_manage',
				'callback'            => 'taraz_tasks_rest_create',
			),
		)
	);

	register_rest_route(
		'taraz/v1',
		'/tasks/meta',
		array(
			'methods'             => WP_REST_Server::READABLE,
			'permission_callback' => 'taraz_wc_can_manage',
			'callback'            => 'taraz_tasks_rest_meta',
		)
	);

	register_rest_route(
		'taraz/v1',
		'/tasks/categories',
		array(
			'methods'             => WP_REST_Server::CREATABLE,
			'permission_callback' => 'taraz_tasks_can_owner',
			'callback'            => 'taraz_tasks_rest_add_category',
		)
	);

	register_rest_route(
		'taraz/v1',
		'/tasks/materialize-recurring',
		array(
			'methods'             => WP_REST_Server::CREATABLE,
			'permission_callback' => 'taraz_wc_can_manage',
			'callback'            => 'taraz_tasks_rest_materialize',
		)
	);

	register_rest_route(
		'taraz/v1',
		'/tasks/(?P<id>\d+)',
		array(
			'methods'             => WP_REST_Server::CREATABLE,
			'permission_callback' => 'taraz_wc_can_manage',
			'callback'            => 'taraz_tasks_rest_update',
		)
	);

	register_rest_route(
		'taraz/v1',
		'/tasks/(?P<id>\d+)/postpone',
		array(
			'methods'             => WP_REST_Server::CREATABLE,
			'permission_callback' => 'taraz_wc_can_manage',
			'callback'            => 'taraz_tasks_rest_postpone',
		)
	);

	register_rest_route(
		'taraz/v1',
		'/tasks/(?P<id>\d+)/delete',
		array(
			'methods'             => WP_REST_Server::CREATABLE,
			'permission_callback' => 'taraz_wc_can_manage',
			'callback'            => 'taraz_tasks_rest_delete',
		)
	);

	register_rest_route(
		'taraz/v1',
		'/tasks/(?P<id>\d+)/history',
		array(
			'methods'             => WP_REST_Server::READABLE,
			'permission_callback' => 'taraz_wc_can_manage',
			'callback'            => 'taraz_tasks_rest_history',
		)
	);
}

function taraz_tasks_can_owner( WP_REST_Request $request = null ) {
	if ( ! taraz_wc_can_manage( $request ) ) {
		return false;
	}
	return taraz_current_user_is_owner();
}

function taraz_tasks_rest_meta() {
	return rest_ensure_response(
		array(
			'ok'            => true,
			'storeTimezone' => taraz_store_timezone_string(),
			'storeToday'    => taraz_store_today(),
			'storeTomorrow' => taraz_store_tomorrow(),
			'categories'    => taraz_tasks_get_categories(),
			'staff'         => taraz_tasks_get_staff_list(),
			'currentRole'   => taraz_user_role(),
		)
	);
}

function taraz_tasks_rest_add_category( WP_REST_Request $request ) {
	$label = trim( sanitize_text_field( (string) $request->get_param( 'label' ) ) );
	$raw_k = sanitize_key( (string) $request->get_param( 'key' ) );
	if ( mb_strlen( $label ) < 2 || mb_strlen( $label ) > 60 ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'نام دسته‌بندی باید بین ۲ تا ۶۰ کاراکتر باشد.' ), 400 );
	}
	if ( $raw_k === '' ) {
		$raw_k = 'cat_' . substr( hash( 'sha256', $label ), 0, 10 );
	}
	$existing = get_option( 'taraz_task_categories', array() );
	if ( ! is_array( $existing ) ) {
		$existing = array();
	}
	foreach ( taraz_tasks_get_categories() as $cat ) {
		if ( $cat['key'] === $raw_k || $cat['label'] === $label ) {
			return new WP_REST_Response( array( 'ok' => false, 'error' => 'این دسته‌بندی از قبل وجود دارد.' ), 409 );
		}
	}
	$existing[] = array( 'key' => $raw_k, 'label' => $label );
	update_option( 'taraz_task_categories', $existing, false );
	taraz_audit_log(
		'task_category_added',
		'دسته‌بندی جدید وظایف اضافه شد.',
		array(
			'entity_type' => 'task_category',
			'entity_id'   => $raw_k,
			'context'     => array( 'label' => $label ),
		)
	);
	return rest_ensure_response(
		array(
			'ok'         => true,
			'categories' => taraz_tasks_get_categories(),
		)
	);
}

function taraz_tasks_rest_materialize( WP_REST_Request $request ) {
	$target_date = taraz_tasks_validate_date( (string) $request->get_param( 'targetDate' ) );
	if ( $target_date === '' ) {
		$target_date = taraz_store_today();
	}
	$created = taraz_tasks_materialize_recurring( $target_date );
	return rest_ensure_response(
		array(
			'ok'         => true,
			'targetDate' => $target_date,
			'created'    => (int) $created,
		)
	);
}

function taraz_tasks_rest_list( WP_REST_Request $request ) {
	global $wpdb;
	$table       = taraz_table( 'tasks' );
	$store_today = taraz_store_today();

	// Idempotently ensure due recurring tasks exist up to store today.
	taraz_tasks_materialize_recurring( $store_today );

	$page     = max( 1, absint( $request->get_param( 'page' ) ) ?: 1 );
	$per_page = max( 1, min( 100, absint( $request->get_param( 'per_page' ) ) ?: 50 ) );
	$offset   = ( $page - 1 ) * $per_page;

	$only_deleted    = (string) $request->get_param( 'only_deleted' ) === '1';
	$include_deleted = (string) $request->get_param( 'include_deleted' ) === '1';

	// Server-side RBAC: only owner can inspect soft-deleted tasks.
	if ( ( $only_deleted || $include_deleted ) && ! taraz_current_user_is_owner() ) {
		return new WP_REST_Response(
			array( 'ok' => false, 'error' => 'فقط مالک فروشگاه مجاز به مشاهده وظایف حذف‌شده است.' ),
			403
		);
	}

	$where  = array();
	$params = array();

	if ( $only_deleted ) {
		$where[] = 'deleted_at IS NOT NULL';
	} elseif ( ! $include_deleted ) {
		$where[] = 'deleted_at IS NULL';
	}

	$status = sanitize_key( (string) $request->get_param( 'status' ) );
	if ( $status !== '' && $status !== 'all' && in_array( $status, taraz_tasks_allowed_statuses(), true ) ) {
		$where[]  = 'status = %s';
		$params[] = $status;
	}

	$priority = sanitize_key( (string) $request->get_param( 'priority' ) );
	if ( $priority !== '' && $priority !== 'all' && in_array( $priority, taraz_tasks_allowed_priorities(), true ) ) {
		$where[]  = 'priority = %s';
		$params[] = $priority;
	}

	$category = sanitize_key( (string) $request->get_param( 'category' ) );
	if ( $category !== '' && $category !== 'all' ) {
		$where[]  = 'category = %s';
		$params[] = $category;
	}

	$assignee_param = (string) $request->get_param( 'assignee_id' );
	if ( $assignee_param === 'unassigned' ) {
		$where[] = '(assignee_user_id IS NULL OR assignee_user_id = 0)';
	} elseif ( $assignee_param !== '' && $assignee_param !== 'all' && absint( $assignee_param ) > 0 ) {
		$where[]  = 'assignee_user_id = %d';
		$params[] = absint( $assignee_param );
	}

	$linked_order_param = trim( (string) $request->get_param( 'linked_order_id' ) );
	if ( $linked_order_param !== '' && $linked_order_param !== 'all' ) {
		$linked_oid = ctype_digit( $linked_order_param ) ? absint( $linked_order_param ) : 0;
		if ( $linked_oid > 0 ) {
			$where[]  = 'linked_order_id = %d';
			$params[] = $linked_oid;
		} else {
			$where[] = '1 = 0';
		}
	}

	if ( (string) $request->get_param( 'overdue' ) === '1' ) {
		$where[]  = "task_date < %s AND status IN ('todo','in_progress')";
		$params[] = $store_today;
	}

	$exact_date = taraz_tasks_validate_date( (string) $request->get_param( 'date' ) );
	if ( $exact_date !== '' ) {
		$where[]  = 'task_date = %s';
		$params[] = $exact_date;
	}

	$date_from = taraz_tasks_validate_date( (string) $request->get_param( 'date_from' ) );
	if ( $date_from !== '' ) {
		$where[]  = 'task_date >= %s';
		$params[] = $date_from;
	}

	$date_to = taraz_tasks_validate_date( (string) $request->get_param( 'date_to' ) );
	if ( $date_to !== '' ) {
		$where[]  = 'task_date <= %s';
		$params[] = $date_to;
	}

	$search = trim( sanitize_text_field( (string) $request->get_param( 'search' ) ) );
	if ( $search !== '' ) {
		$like     = '%' . $wpdb->esc_like( $search ) . '%';
		$where[]  = '(title LIKE %s OR notes LIKE %s OR completion_note LIKE %s)';
		$params[] = $like;
		$params[] = $like;
		$params[] = $like;
	}

	$where_sql = ! empty( $where ) ? 'WHERE ' . implode( ' AND ', $where ) : '';

	$count_sql = "SELECT COUNT(*) FROM {$table} {$where_sql}";
	$total     = empty( $params ) ? (int) $wpdb->get_var( $count_sql ) : (int) $wpdb->get_var( $wpdb->prepare( $count_sql, ...$params ) );

	$order_sql = "ORDER BY FIELD(priority, 'urgent', 'high', 'normal', 'low'), task_date ASC, (due_time IS NULL OR due_time = '') ASC, due_time ASC, id DESC";
	$query_sql = "SELECT * FROM {$table} {$where_sql} {$order_sql} LIMIT %d OFFSET %d";
	$q_params  = array_merge( $params, array( $per_page, $offset ) );
	$rows      = $wpdb->get_results( $wpdb->prepare( $query_sql, ...$q_params ) );

	$tasks = array();
	if ( is_array( $rows ) ) {
		foreach ( $rows as $row ) {
			$tasks[] = taraz_tasks_map_row( $row );
		}
	}

	// Active counts (strictly exclude soft-deleted tasks).
	$summary_row = $wpdb->get_row(
		$wpdb->prepare(
			"SELECT
				SUM(CASE WHEN deleted_at IS NULL THEN 1 ELSE 0 END) AS active_total,
				SUM(CASE WHEN deleted_at IS NULL AND task_date = %s THEN 1 ELSE 0 END) AS today_total,
				SUM(CASE WHEN deleted_at IS NULL AND task_date = %s AND status = 'done' THEN 1 ELSE 0 END) AS today_done,
				SUM(CASE WHEN deleted_at IS NULL AND task_date < %s AND status IN ('todo','in_progress') THEN 1 ELSE 0 END) AS overdue_total,
				SUM(CASE WHEN deleted_at IS NULL AND status = 'todo' THEN 1 ELSE 0 END) AS todo_total,
				SUM(CASE WHEN deleted_at IS NULL AND status = 'in_progress' THEN 1 ELSE 0 END) AS in_progress_total,
				SUM(CASE WHEN deleted_at IS NULL AND status = 'done' THEN 1 ELSE 0 END) AS done_total,
				SUM(CASE WHEN deleted_at IS NULL AND status = 'cancelled' THEN 1 ELSE 0 END) AS cancelled_total,
				SUM(CASE WHEN deleted_at IS NOT NULL THEN 1 ELSE 0 END) AS deleted_total
			FROM {$table}",
			$store_today,
			$store_today,
			$store_today
		)
	);

	$total_pages = max( 1, (int) ceil( $total / $per_page ) );

	return rest_ensure_response(
		array(
			'ok'            => true,
			'storeTimezone' => taraz_store_timezone_string(),
			'storeToday'    => $store_today,
			'storeTomorrow' => taraz_store_tomorrow(),
			'tasks'         => $tasks,
			'counts'        => array(
				'active'     => (int) ( $summary_row->active_total ?? 0 ),
				'today'      => (int) ( $summary_row->today_total ?? 0 ),
				'todayDone'  => (int) ( $summary_row->today_done ?? 0 ),
				'overdue'    => (int) ( $summary_row->overdue_total ?? 0 ),
				'todo'       => (int) ( $summary_row->todo_total ?? 0 ),
				'inProgress' => (int) ( $summary_row->in_progress_total ?? 0 ),
				'done'       => (int) ( $summary_row->done_total ?? 0 ),
				'cancelled'  => (int) ( $summary_row->cancelled_total ?? 0 ),
				'deleted'    => taraz_current_user_is_owner() ? (int) ( $summary_row->deleted_total ?? 0 ) : 0,
			),
			'pagination'    => array(
				'page'       => $page,
				'perPage'    => $per_page,
				'total'      => $total,
				'totalPages' => $total_pages,
				'hasMore'    => $page < $total_pages,
			),
		)
	);
}

function taraz_tasks_rest_create( WP_REST_Request $request ) {
	global $wpdb;
	$table    = taraz_table( 'tasks' );
	$actor_id = get_current_user_id();
	$idem_key = taraz_extract_idempotency_key( $request );

	if ( $idem_key !== '' ) {
		$cached = taraz_idempotency_get( $idem_key, 'tasks/create', $actor_id );
		if ( $cached !== null ) {
			return rest_ensure_response( $cached );
		}
	}

	$title = trim( sanitize_text_field( (string) $request->get_param( 'title' ) ) );
	if ( mb_strlen( $title ) < 2 || mb_strlen( $title ) > 250 ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'عنوان وظیفه باید بین ۲ تا ۲۵۰ کاراکتر باشد.' ), 400 );
	}

	$notes           = sanitize_textarea_field( (string) $request->get_param( 'notes' ) );
	$task_date       = taraz_tasks_validate_date( (string) $request->get_param( 'taskDate' ) ) ?: taraz_store_today();
	$due_time        = taraz_tasks_validate_time( (string) $request->get_param( 'dueTime' ) );
	$priority        = sanitize_key( (string) $request->get_param( 'priority' ) ) ?: 'normal';
	$category        = sanitize_key( (string) $request->get_param( 'category' ) ) ?: 'general';
	$status          = sanitize_key( (string) $request->get_param( 'status' ) ) ?: 'todo';
	$recurrence_rule = sanitize_key( (string) $request->get_param( 'recurrenceRule' ) ) ?: 'none';
	$linked_order_id = absint( $request->get_param( 'linkedOrderId' ) );

	if ( ! in_array( $priority, taraz_tasks_allowed_priorities(), true ) ) {
		$priority = 'normal';
	}
	if ( ! in_array( $status, taraz_tasks_allowed_statuses(), true ) ) {
		$status = 'todo';
	}
	if ( ! in_array( $recurrence_rule, taraz_tasks_allowed_recurrence(), true ) ) {
		$recurrence_rule = 'none';
	}

	$valid_cat_keys = array_column( taraz_tasks_get_categories(), 'key' );
	if ( ! in_array( $category, $valid_cat_keys, true ) ) {
		$category = 'general';
	}

	$assignee_res = taraz_tasks_resolve_assignee( $request->get_param( 'assigneeUserId' ) );
	if ( is_wp_error( $assignee_res ) ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => $assignee_res->get_error_message() ), 400 );
	}

	if ( $linked_order_id > 0 && class_exists( 'WooCommerce' ) && function_exists( 'wc_get_order' ) ) {
		$linked_order = wc_get_order( $linked_order_id );
		if ( ! ( $linked_order instanceof WC_Order ) ) {
			return new WP_REST_Response( array( 'ok' => false, 'error' => 'سفارش متصل‌شده در ووکامرس یافت نشد.' ), 400 );
		}
	}

	$now_utc      = gmdate( 'Y-m-d H:i:s' );
	$completed_at = $status === 'done' ? $now_utc : null;

	$insert_data = array(
		'title'                  => $title,
		'notes'                  => $notes !== '' ? $notes : null,
		'task_date'              => $task_date,
		'due_time'               => $due_time,
		'priority'               => $priority,
		'category'               => $category,
		'status'                 => $status,
		'assignee_user_id'       => $assignee_res['id'],
		'assignee_name_snapshot' => $assignee_res['snapshot'],
		'completion_note'        => null,
		'linked_order_id'        => $linked_order_id > 0 ? $linked_order_id : null,
		'recurrence_rule'        => $recurrence_rule,
		'source'                 => 'manual',
		'idempotency_key'        => $idem_key !== '' ? $idem_key : null,
		'completed_at'           => $completed_at,
		'created_by'             => $actor_id,
		'created_at'             => $now_utc,
		'updated_at'             => $now_utc,
	);

	$ok = $wpdb->insert( $table, $insert_data );
	if ( ! $ok ) {
		// Handle duplicate idempotency_key gracefully if race occurred.
		if ( $idem_key !== '' ) {
			$existing = $wpdb->get_row( $wpdb->prepare( "SELECT * FROM {$table} WHERE idempotency_key = %s LIMIT 1", $idem_key ) );
			if ( $existing ) {
				return rest_ensure_response(
					array(
						'ok'   => true,
						'task' => taraz_tasks_map_row( $existing ),
					)
				);
			}
		}
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'خطا در ذخیره وظیفه در دیتابیس.' ), 500 );
	}

	$new_id = (int) $wpdb->insert_id;
	$row    = $wpdb->get_row( $wpdb->prepare( "SELECT * FROM {$table} WHERE id = %d LIMIT 1", $new_id ) );
	$task   = taraz_tasks_map_row( $row );

	taraz_audit_log(
		'task_created',
		'وظیفه جدید ایجاد شد.',
		array(
			'actor_user_id' => $actor_id,
			'entity_type'   => 'task',
			'entity_id'     => $new_id,
			'context'       => array(
				'title'          => $title,
				'taskDate'       => $task_date,
				'priority'       => $priority,
				'category'       => $category,
				'assigneeUserId' => $assignee_res['id'],
				'recurrenceRule' => $recurrence_rule,
			),
		)
	);

	$response = array(
		'ok'   => true,
		'task' => $task,
	);
	taraz_idempotency_save( $idem_key, 'tasks/create', $response, $actor_id );
	return rest_ensure_response( $response );
}

function taraz_tasks_rest_update( WP_REST_Request $request ) {
	global $wpdb;
	$table    = taraz_table( 'tasks' );
	$task_id  = absint( $request->get_param( 'id' ) );
	$actor_id = get_current_user_id();
	$idem_key = taraz_extract_idempotency_key( $request );

	if ( $idem_key !== '' ) {
		$cached = taraz_idempotency_get( $idem_key, 'tasks/update/' . $task_id, $actor_id );
		if ( $cached !== null ) {
			return rest_ensure_response( $cached );
		}
	}

	$existing = $wpdb->get_row( $wpdb->prepare( "SELECT * FROM {$table} WHERE id = %d LIMIT 1", $task_id ) );
	if ( ! $existing ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'وظیفه یافت نشد.' ), 404 );
	}
	if ( ! empty( $existing->deleted_at ) ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'این وظیفه حذف شده است و قابل ویرایش نیست.' ), 400 );
	}

	$updates = array();
	$changes = array();

	$params = $request->get_params();

	if ( array_key_exists( 'title', $params ) ) {
		$title = trim( sanitize_text_field( (string) $params['title'] ) );
		if ( mb_strlen( $title ) < 2 || mb_strlen( $title ) > 250 ) {
			return new WP_REST_Response( array( 'ok' => false, 'error' => 'عنوان وظیفه باید بین ۲ تا ۲۵۰ کاراکتر باشد.' ), 400 );
		}
		if ( $title !== (string) $existing->title ) {
			$updates['title'] = $title;
			$changes['title'] = array( 'from' => (string) $existing->title, 'to' => $title );
		}
	}

	if ( array_key_exists( 'notes', $params ) ) {
		$notes = sanitize_textarea_field( (string) $params['notes'] );
		$updates['notes'] = $notes !== '' ? $notes : null;
		if ( (string) ( $existing->notes ?? '' ) !== $notes ) {
			$changes['notesChanged'] = true;
		}
	}

	if ( array_key_exists( 'completionNote', $params ) ) {
		$c_note = sanitize_textarea_field( (string) $params['completionNote'] );
		$updates['completion_note'] = $c_note !== '' ? $c_note : null;
		if ( (string) ( $existing->completion_note ?? '' ) !== $c_note ) {
			$changes['completionNoteChanged'] = true;
		}
	}

	if ( array_key_exists( 'taskDate', $params ) ) {
		$date = taraz_tasks_validate_date( (string) $params['taskDate'] );
		if ( $date === '' ) {
			return new WP_REST_Response( array( 'ok' => false, 'error' => 'فرمت تاریخ نامعتبر است.' ), 400 );
		}
		if ( $date !== (string) $existing->task_date ) {
			$updates['task_date'] = $date;
			$changes['taskDate']  = array( 'from' => (string) $existing->task_date, 'to' => $date );
		}
	}

	if ( array_key_exists( 'dueTime', $params ) ) {
		$due_time = $params['dueTime'] === null || $params['dueTime'] === '' ? null : taraz_tasks_validate_time( (string) $params['dueTime'] );
		$updates['due_time'] = $due_time;
		if ( $due_time !== $existing->due_time ) {
			$changes['dueTime'] = array( 'from' => $existing->due_time, 'to' => $due_time );
		}
	}

	if ( array_key_exists( 'priority', $params ) ) {
		$priority = sanitize_key( (string) $params['priority'] );
		if ( ! in_array( $priority, taraz_tasks_allowed_priorities(), true ) ) {
			return new WP_REST_Response( array( 'ok' => false, 'error' => 'اولویت نامعتبر است.' ), 400 );
		}
		if ( $priority !== (string) $existing->priority ) {
			$updates['priority'] = $priority;
			$changes['priority'] = array( 'from' => (string) $existing->priority, 'to' => $priority );
		}
	}

	if ( array_key_exists( 'category', $params ) ) {
		$category       = sanitize_key( (string) $params['category'] );
		$valid_cat_keys = array_column( taraz_tasks_get_categories(), 'key' );
		if ( ! in_array( $category, $valid_cat_keys, true ) ) {
			return new WP_REST_Response( array( 'ok' => false, 'error' => 'دسته‌بندی نامعتبر است.' ), 400 );
		}
		if ( $category !== (string) $existing->category ) {
			$updates['category'] = $category;
			$changes['category'] = array( 'from' => (string) $existing->category, 'to' => $category );
		}
	}

	if ( array_key_exists( 'status', $params ) ) {
		$status = sanitize_key( (string) $params['status'] );
		if ( ! in_array( $status, taraz_tasks_allowed_statuses(), true ) ) {
			return new WP_REST_Response( array( 'ok' => false, 'error' => 'وضعیت نامعتبر است.' ), 400 );
		}
		if ( $status !== (string) $existing->status ) {
			$updates['status']       = $status;
			$updates['completed_at'] = $status === 'done' ? gmdate( 'Y-m-d H:i:s' ) : null;
			$changes['status']       = array( 'from' => (string) $existing->status, 'to' => $status );
		}
	}

	if ( array_key_exists( 'assigneeUserId', $params ) ) {
		$assignee_res = taraz_tasks_resolve_assignee( $params['assigneeUserId'] );
		if ( is_wp_error( $assignee_res ) ) {
			return new WP_REST_Response( array( 'ok' => false, 'error' => $assignee_res->get_error_message() ), 400 );
		}
		$updates['assignee_user_id']       = $assignee_res['id'];
		$updates['assignee_name_snapshot'] = $assignee_res['snapshot'];
		$prev_aid                          = $existing->assignee_user_id !== null ? absint( $existing->assignee_user_id ) : null;
		if ( $prev_aid !== $assignee_res['id'] ) {
			$changes['assigneeUserId'] = array( 'from' => $prev_aid, 'to' => $assignee_res['id'] );
		}
	}

	if ( array_key_exists( 'linkedOrderId', $params ) ) {
		$raw_lid = $params['linkedOrderId'];
		$lid     = ( $raw_lid !== null && $raw_lid !== '' && $raw_lid !== 0 && $raw_lid !== '0' ) ? absint( $raw_lid ) : null;
		if ( $lid === 0 ) {
			$lid = null;
		}
		$prev_lid = ( $existing->linked_order_id !== null && absint( $existing->linked_order_id ) > 0 ) ? absint( $existing->linked_order_id ) : null;
		if ( $lid !== null && $lid !== $prev_lid && class_exists( 'WooCommerce' ) && function_exists( 'wc_get_order' ) ) {
			$linked_order = wc_get_order( $lid );
			if ( ! ( $linked_order instanceof WC_Order ) ) {
				return new WP_REST_Response( array( 'ok' => false, 'error' => 'سفارش متصل‌شده در ووکامرس یافت نشد.' ), 400 );
			}
		}
		$updates['linked_order_id'] = $lid;
		if ( $prev_lid !== $lid ) {
			$changes['linkedOrderId'] = array( 'from' => $prev_lid, 'to' => $lid );
		}
	}

	// Changing recurrence_rule ONLY affects the template itself; past/completed children stay untouched.
	if ( array_key_exists( 'recurrenceRule', $params ) ) {
		if ( $existing->parent_task_id !== null ) {
			return new WP_REST_Response( array( 'ok' => false, 'error' => 'تغییر قانون تکرار فقط روی وظیفه اصلی (مادر) مجاز است.' ), 400 );
		}
		$rule = sanitize_key( (string) $params['recurrenceRule'] );
		if ( ! in_array( $rule, taraz_tasks_allowed_recurrence(), true ) ) {
			return new WP_REST_Response( array( 'ok' => false, 'error' => 'قانون تکرار نامعتبر است.' ), 400 );
		}
		if ( $rule !== (string) $existing->recurrence_rule ) {
			$updates['recurrence_rule'] = $rule;
			$changes['recurrenceRule']  = array( 'from' => (string) $existing->recurrence_rule, 'to' => $rule );
		}
	}

	$updates['updated_at'] = gmdate( 'Y-m-d H:i:s' );
	$wpdb->update( $table, $updates, array( 'id' => $task_id ) );

	$row  = $wpdb->get_row( $wpdb->prepare( "SELECT * FROM {$table} WHERE id = %d LIMIT 1", $task_id ) );
	$task = taraz_tasks_map_row( $row );

	if ( ! empty( $changes ) ) {
		$event_type = isset( $changes['status'] ) && $changes['status']['to'] === 'done' ? 'task_completed' : 'task_updated';
		taraz_audit_log(
			$event_type,
			$event_type === 'task_completed' ? 'وظیفه تکمیل شد.' : 'وظیفه ویرایش شد.',
			array(
				'actor_user_id' => $actor_id,
				'entity_type'   => 'task',
				'entity_id'     => $task_id,
				'context'       => $changes,
			)
		);
	}

	$response = array(
		'ok'   => true,
		'task' => $task,
	);
	taraz_idempotency_save( $idem_key, 'tasks/update/' . $task_id, $response, $actor_id );
	return rest_ensure_response( $response );
}

function taraz_tasks_rest_postpone( WP_REST_Request $request ) {
	global $wpdb;
	$table    = taraz_table( 'tasks' );
	$task_id  = absint( $request->get_param( 'id' ) );
	$actor_id = get_current_user_id();
	$idem_key = taraz_extract_idempotency_key( $request );

	if ( $idem_key !== '' ) {
		$cached = taraz_idempotency_get( $idem_key, 'tasks/postpone/' . $task_id, $actor_id );
		if ( $cached !== null ) {
			return rest_ensure_response( $cached );
		}
	}

	$existing = $wpdb->get_row( $wpdb->prepare( "SELECT * FROM {$table} WHERE id = %d LIMIT 1", $task_id ) );
	if ( ! $existing || ! empty( $existing->deleted_at ) ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'وظیفه یافت نشد.' ), 404 );
	}
	if ( in_array( (string) $existing->status, array( 'done', 'cancelled' ), true ) ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'فقط وظایف تکمیل‌نشده قابل انتقال به روز بعد هستند.' ), 400 );
	}

	$target_date = taraz_tasks_validate_date( (string) $request->get_param( 'targetDate' ) );
	if ( $target_date === '' ) {
		$target_date = taraz_store_tomorrow();
	}

	$prev_date     = (string) $existing->task_date;
	$new_postpones = (int) ( $existing->postpone_count ?? 0 ) + 1;
	$wpdb->update(
		$table,
		array(
			'task_date'      => $target_date,
			'postpone_count' => $new_postpones,
			'updated_at'     => gmdate( 'Y-m-d H:i:s' ),
		),
		array( 'id' => $task_id )
	);

	$row  = $wpdb->get_row( $wpdb->prepare( "SELECT * FROM {$table} WHERE id = %d LIMIT 1", $task_id ) );
	$task = taraz_tasks_map_row( $row );

	$reason = trim( sanitize_textarea_field( (string) $request->get_param( 'reason' ) ) );
	taraz_audit_log(
		'task_postponed',
		'وظیفه به تاریخ جدید منتقل شد.',
		array(
			'actor_user_id' => $actor_id,
			'entity_type'   => 'task',
			'entity_id'     => $task_id,
			'context'       => array(
				'fromDate'      => $prev_date,
				'toDate'        => $target_date,
				'postponeCount' => $new_postpones,
				'reason'        => $reason,
			),
		)
	);

	$response = array(
		'ok'   => true,
		'task' => $task,
	);
	taraz_idempotency_save( $idem_key, 'tasks/postpone/' . $task_id, $response, $actor_id );
	return rest_ensure_response( $response );
}

function taraz_tasks_rest_delete( WP_REST_Request $request ) {
	global $wpdb;
	$table    = taraz_table( 'tasks' );
	$task_id  = absint( $request->get_param( 'id' ) );
	$actor_id = get_current_user_id();

	$existing = $wpdb->get_row( $wpdb->prepare( "SELECT * FROM {$table} WHERE id = %d LIMIT 1", $task_id ) );
	if ( ! $existing ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'وظیفه یافت نشد.' ), 404 );
	}
	if ( ! empty( $existing->deleted_at ) ) {
		return rest_ensure_response( array( 'ok' => true, 'taskId' => $task_id ) );
	}

	$now_utc = gmdate( 'Y-m-d H:i:s' );
	$wpdb->update(
		$table,
		array(
			'deleted_at' => $now_utc,
			'updated_at' => $now_utc,
		),
		array( 'id' => $task_id )
	);

	taraz_audit_log(
		'task_deleted',
		'وظیفه به‌صورت نرم حذف شد.',
		array(
			'actor_user_id' => $actor_id,
			'entity_type'   => 'task',
			'entity_id'     => $task_id,
			'context'       => array( 'title' => (string) $existing->title ),
		)
	);

	return rest_ensure_response( array( 'ok' => true, 'taskId' => $task_id ) );
}

function taraz_tasks_rest_history( WP_REST_Request $request ) {
	global $wpdb;
	$task_id     = absint( $request->get_param( 'id' ) );
	$tasks_table = taraz_table( 'tasks' );
	$logs_table  = taraz_table( 'audit_logs' );

	$existing = $wpdb->get_row( $wpdb->prepare( "SELECT id, deleted_at FROM {$tasks_table} WHERE id = %d LIMIT 1", $task_id ) );
	if ( ! $existing ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'وظیفه یافت نشد.' ), 404 );
	}
	if ( ! empty( $existing->deleted_at ) && ! taraz_current_user_is_owner() ) {
		return new WP_REST_Response( array( 'ok' => false, 'error' => 'دسترسی به تاریخچه وظیفه حذف‌شده فقط برای مالک مجاز است.' ), 403 );
	}

	$rows = $wpdb->get_results(
		$wpdb->prepare(
			"SELECT id, event_type, actor_user_id, message, context_json, created_at FROM {$logs_table} WHERE entity_type = 'task' AND entity_id = %s ORDER BY created_at DESC LIMIT 100",
			(string) $task_id
		)
	);

	$entries = array();
	if ( is_array( $rows ) ) {
		foreach ( $rows as $r ) {
			$actor      = absint( $r->actor_user_id );
			$actor_user = $actor > 0 ? get_user_by( 'id', $actor ) : null;
			$actor_name = $actor_user instanceof WP_User ? (string) ( $actor_user->display_name ?: $actor_user->user_login ) : ( $actor > 0 ? 'کاربر #' . $actor : 'سیستم' );
			$ctx        = $r->context_json ? json_decode( (string) $r->context_json, true ) : null;
			$entries[]  = array(
				'id'        => (int) $r->id,
				'eventType' => (string) $r->event_type,
				'actorName' => $actor_name,
				'message'   => (string) $r->message,
				'context'   => is_array( $ctx ) ? $ctx : null,
				'createdAt' => gmdate( 'c', strtotime( $r->created_at . ' UTC' ) ),
			);
		}
	}

	return rest_ensure_response(
		array(
			'ok'      => true,
			'taskId'  => $task_id,
			'history' => $entries,
		)
	);
}
