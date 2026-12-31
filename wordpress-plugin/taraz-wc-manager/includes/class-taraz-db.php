<?php
/**
 * Database schema, migrations, sessions, idempotency, audit logging,
 * and JSON backup helpers for Taraz (تراز).
 *
 * Compatible with WordPress 6.0+ / PHP 7.4+ / WooCommerce HPOS.
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

if ( ! defined( 'TARAZ_DB_VERSION' ) ) {
	define( 'TARAZ_DB_VERSION', '1.6.0' );
}

/**
 * Resolve Taraz application role from WordPress capabilities without a parallel RBAC system.
 * - owner:   manage_options (Administrator)
 * - manager: manage_woocommerce without manage_options (Shop Manager)
 */
function taraz_user_role( $user = null ) {
	if ( $user === null ) {
		$user = wp_get_current_user();
	}
	if ( ! $user instanceof WP_User || ! $user->ID ) {
		return 'none';
	}
	if ( user_can( $user, 'manage_options' ) ) {
		return 'owner';
	}
	if ( user_can( $user, 'manage_woocommerce' ) ) {
		return 'manager';
	}
	return 'none';
}

function taraz_current_user_is_owner() {
	return taraz_user_role() === 'owner';
}

/**
 * Store timezone helpers — WordPress configured timezone is the single source of truth.
 */
function taraz_store_timezone() {
	if ( function_exists( 'wp_timezone' ) ) {
		return wp_timezone();
	}
	$tz_string = get_option( 'timezone_string' );
	if ( is_string( $tz_string ) && $tz_string !== '' ) {
		try {
			return new DateTimeZone( $tz_string );
		} catch ( Exception $e ) {
			// Fall back to UTC below.
		}
	}
	return new DateTimeZone( 'UTC' );
}

function taraz_store_timezone_string() {
	if ( function_exists( 'wp_timezone_string' ) ) {
		return wp_timezone_string();
	}
	return taraz_store_timezone()->getName();
}

function taraz_store_today() {
	$dt = new DateTimeImmutable( 'now', taraz_store_timezone() );
	return $dt->format( 'Y-m-d' );
}

function taraz_store_tomorrow() {
	$dt = new DateTimeImmutable( 'tomorrow', taraz_store_timezone() );
	return $dt->format( 'Y-m-d' );
}

/**
 * Returns full table name with the WordPress prefix.
 */
function taraz_table( $suffix ) {
	global $wpdb;
	return $wpdb->prefix . 'taraz_' . sanitize_key( $suffix );
}

/**
 * Run idempotent schema migrations using dbDelta.
 * Creates foundation tables for Phase 1 and schema shells for Phases 2–5.
 */
function taraz_db_migrate() {
	global $wpdb;

	require_once ABSPATH . 'wp-admin/includes/upgrade.php';

	$charset_collate = $wpdb->get_charset_collate();

	$t_sessions     = taraz_table( 'sessions' );
	$t_idempotency  = taraz_table( 'idempotency' );
	$t_audit_logs   = taraz_table( 'audit_logs' );
	$t_tasks        = taraz_table( 'tasks' );
	$t_daily_rev    = taraz_table( 'daily_reviews' );
	$t_journal      = taraz_table( 'journal' );
	$t_expenses     = taraz_table( 'expenses' );
	$t_misc_income  = taraz_table( 'misc_income' );
	$t_order_ops    = taraz_table( 'order_ops' );
	$t_order_issues = taraz_table( 'order_issues' );
	$t_item_costs   = taraz_table( 'order_item_costs' );
	$t_goals          = taraz_table( 'goals' );
	$t_sync_runs      = taraz_table( 'sync_runs' );
	$t_suppliers      = taraz_table( 'suppliers' );
	$t_purchases      = taraz_table( 'purchases' );
	$t_purchase_items = taraz_table( 'purchase_items' );
	$t_sup_payments   = taraz_table( 'supplier_payments' );
	$t_inv_movements  = taraz_table( 'inventory_movements' );
	$t_inv_issues     = taraz_table( 'inventory_issues' );

	$previous_version = (string) get_option( 'taraz_db_version', '0.0.0' );

	$sql = "
CREATE TABLE {$t_sessions} (
	id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
	user_id bigint(20) unsigned NOT NULL,
	token_hash char(64) NOT NULL,
	device_name varchar(120) NOT NULL DEFAULT '',
	platform varchar(32) NOT NULL DEFAULT 'web',
	expires_at datetime NOT NULL,
	last_used_at datetime DEFAULT NULL,
	revoked_at datetime DEFAULT NULL,
	created_at datetime NOT NULL,
	PRIMARY KEY  (id),
	UNIQUE KEY token_hash (token_hash),
	KEY user_id (user_id),
	KEY expires_at (expires_at)
) {$charset_collate};

CREATE TABLE {$t_idempotency} (
	id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
	request_key varchar(100) NOT NULL,
	endpoint varchar(120) NOT NULL,
	user_id bigint(20) unsigned NOT NULL DEFAULT 0,
	response_json longtext DEFAULT NULL,
	created_at datetime NOT NULL,
	PRIMARY KEY  (id),
	UNIQUE KEY request_key (request_key),
	KEY created_at (created_at)
) {$charset_collate};

CREATE TABLE {$t_audit_logs} (
	id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
	event_type varchar(64) NOT NULL,
	severity varchar(16) NOT NULL DEFAULT 'info',
	actor_user_id bigint(20) unsigned NOT NULL DEFAULT 0,
	entity_type varchar(48) NOT NULL DEFAULT '',
	entity_id varchar(64) NOT NULL DEFAULT '',
	message text NOT NULL,
	context_json longtext DEFAULT NULL,
	created_at datetime NOT NULL,
	PRIMARY KEY  (id),
	KEY event_type (event_type),
	KEY severity (severity),
	KEY created_at (created_at)
) {$charset_collate};

CREATE TABLE {$t_tasks} (
	id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
	title varchar(255) NOT NULL,
	notes text DEFAULT NULL,
	task_date date NOT NULL,
	due_time varchar(10) DEFAULT NULL,
	priority varchar(16) NOT NULL DEFAULT 'normal',
	category varchar(48) NOT NULL DEFAULT 'general',
	status varchar(24) NOT NULL DEFAULT 'todo',
	assignee_user_id bigint(20) unsigned DEFAULT NULL,
	assignee_name_snapshot varchar(120) DEFAULT NULL,
	completion_note text DEFAULT NULL,
	linked_order_id bigint(20) unsigned DEFAULT NULL,
	recurrence_rule varchar(32) NOT NULL DEFAULT 'none',
	recurrence_instance_key varchar(100) DEFAULT NULL,
	parent_task_id bigint(20) unsigned DEFAULT NULL,
	postpone_count int(10) unsigned NOT NULL DEFAULT 0,
	source varchar(24) NOT NULL DEFAULT 'manual',
	idempotency_key varchar(100) DEFAULT NULL,
	completed_at datetime DEFAULT NULL,
	deleted_at datetime DEFAULT NULL,
	created_by bigint(20) unsigned NOT NULL DEFAULT 0,
	created_at datetime NOT NULL,
	updated_at datetime NOT NULL,
	PRIMARY KEY  (id),
	UNIQUE KEY idempotency_key (idempotency_key),
	UNIQUE KEY recurrence_instance_key (recurrence_instance_key),
	KEY task_date (task_date),
	KEY status (status),
	KEY priority (priority),
	KEY assignee_user_id (assignee_user_id),
	KEY linked_order_id (linked_order_id),
	KEY recurrence_rule (recurrence_rule),
	KEY deleted_at (deleted_at)
) {$charset_collate};

CREATE TABLE {$t_daily_rev} (
	id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
	review_date date NOT NULL,
	completed_count int(11) NOT NULL DEFAULT 0,
	pending_count int(11) NOT NULL DEFAULT 0,
	rating tinyint(3) unsigned DEFAULT NULL,
	summary_text text DEFAULT NULL,
	tomorrow_notes text DEFAULT NULL,
	snapshot_json longtext DEFAULT NULL,
	created_by bigint(20) unsigned NOT NULL DEFAULT 0,
	created_at datetime NOT NULL,
	updated_at datetime NOT NULL,
	PRIMARY KEY  (id),
	UNIQUE KEY review_date (review_date)
) {$charset_collate};

CREATE TABLE {$t_journal} (
	id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
	entry_date date NOT NULL,
	title varchar(255) NOT NULL,
	body text DEFAULT NULL,
	category varchar(48) NOT NULL DEFAULT 'note',
	follow_up_status varchar(24) NOT NULL DEFAULT 'none',
	linked_task_id bigint(20) unsigned DEFAULT NULL,
	idempotency_key varchar(100) DEFAULT NULL,
	created_by bigint(20) unsigned NOT NULL DEFAULT 0,
	created_at datetime NOT NULL,
	updated_at datetime NOT NULL,
	PRIMARY KEY  (id),
	UNIQUE KEY idempotency_key (idempotency_key),
	KEY entry_date (entry_date),
	KEY category (category)
) {$charset_collate};

CREATE TABLE {$t_expenses} (
	id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
	title varchar(255) NOT NULL,
	amount decimal(18,2) NOT NULL DEFAULT 0.00,
	currency char(3) NOT NULL DEFAULT 'IRT',
	expense_date date NOT NULL,
	category varchar(64) NOT NULL DEFAULT 'operating',
	order_id bigint(20) unsigned DEFAULT NULL,
	receipt_attachment_id bigint(20) unsigned DEFAULT NULL,
	receipt_url varchar(500) DEFAULT NULL,
	notes text DEFAULT NULL,
	idempotency_key varchar(100) DEFAULT NULL,
	created_by bigint(20) unsigned NOT NULL DEFAULT 0,
	created_at datetime NOT NULL,
	updated_at datetime NOT NULL,
	PRIMARY KEY  (id),
	UNIQUE KEY idempotency_key (idempotency_key),
	KEY expense_date (expense_date),
	KEY category (category),
	KEY order_id (order_id)
) {$charset_collate};

CREATE TABLE {$t_misc_income} (
	id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
	title varchar(255) NOT NULL,
	amount decimal(18,2) NOT NULL DEFAULT 0.00,
	currency char(3) NOT NULL DEFAULT 'IRT',
	income_date date NOT NULL,
	category varchar(64) NOT NULL DEFAULT 'other',
	notes text DEFAULT NULL,
	idempotency_key varchar(100) DEFAULT NULL,
	created_by bigint(20) unsigned NOT NULL DEFAULT 0,
	created_at datetime NOT NULL,
	updated_at datetime NOT NULL,
	PRIMARY KEY  (id),
	UNIQUE KEY idempotency_key (idempotency_key),
	KEY income_date (income_date),
	KEY category (category)
) {$charset_collate};

CREATE TABLE {$t_order_ops} (
	order_id bigint(20) unsigned NOT NULL,
	op_status varchar(40) NOT NULL DEFAULT 'new',
	actual_cogs decimal(18,2) DEFAULT NULL,
	packaging_cost decimal(18,2) DEFAULT NULL,
	shipping_cost decimal(18,2) DEFAULT NULL,
	extra_cost decimal(18,2) DEFAULT NULL,
	currency char(3) NOT NULL DEFAULT 'IRT',
	prep_minutes int(10) unsigned DEFAULT NULL,
	delivery_minutes int(10) unsigned DEFAULT NULL,
	cancel_reason varchar(255) DEFAULT NULL,
	stock_shortage tinyint(1) NOT NULL DEFAULT 0,
	price_changed tinyint(1) NOT NULL DEFAULT 0,
	notes text DEFAULT NULL,
	updated_by bigint(20) unsigned NOT NULL DEFAULT 0,
	updated_at datetime NOT NULL,
	PRIMARY KEY  (order_id),
	KEY op_status (op_status)
) {$charset_collate};

CREATE TABLE {$t_order_issues} (
	id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
	order_id bigint(20) unsigned NOT NULL,
	issue_type varchar(40) NOT NULL,
	severity varchar(16) NOT NULL DEFAULT 'medium',
	description text NOT NULL,
	status varchar(24) NOT NULL DEFAULT 'open',
	resolution_note text DEFAULT NULL,
	created_by bigint(20) unsigned NOT NULL DEFAULT 0,
	created_by_snapshot varchar(120) DEFAULT NULL,
	resolved_by bigint(20) unsigned DEFAULT NULL,
	resolved_by_snapshot varchar(120) DEFAULT NULL,
	resolved_at datetime DEFAULT NULL,
	idempotency_key varchar(100) DEFAULT NULL,
	version int(10) unsigned NOT NULL DEFAULT 1,
	created_at datetime NOT NULL,
	updated_at datetime NOT NULL,
	PRIMARY KEY  (id),
	UNIQUE KEY idempotency_key (idempotency_key),
	KEY order_status (order_id, status),
	KEY issue_type (issue_type),
	KEY status_created (status, created_at)
) {$charset_collate};

CREATE TABLE {$t_item_costs} (
	id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
	order_id bigint(20) unsigned NOT NULL,
	product_id bigint(20) unsigned NOT NULL,
	order_item_id bigint(20) unsigned DEFAULT NULL,
	unit_purchase_cost decimal(18,2) DEFAULT NULL,
	quantity int(10) unsigned NOT NULL DEFAULT 1,
	currency char(3) NOT NULL DEFAULT 'IRT',
	source varchar(32) NOT NULL DEFAULT 'manual',
	updated_by bigint(20) unsigned NOT NULL DEFAULT 0,
	updated_at datetime NOT NULL,
	PRIMARY KEY  (id),
	KEY order_id (order_id),
	KEY product_id (product_id)
) {$charset_collate};

CREATE TABLE {$t_goals} (
	id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
	title varchar(255) NOT NULL,
	metric_type varchar(48) NOT NULL DEFAULT 'net_revenue',
	target_value decimal(18,2) NOT NULL DEFAULT 0.00,
	currency char(3) DEFAULT NULL,
	period_type varchar(24) NOT NULL DEFAULT 'monthly',
	start_date date NOT NULL,
	end_date date NOT NULL,
	status varchar(24) NOT NULL DEFAULT 'active',
	notes text DEFAULT NULL,
	idempotency_key varchar(100) DEFAULT NULL,
	created_by bigint(20) unsigned NOT NULL DEFAULT 0,
	created_at datetime NOT NULL,
	updated_at datetime NOT NULL,
	PRIMARY KEY  (id),
	UNIQUE KEY idempotency_key (idempotency_key),
	KEY status (status),
	KEY start_date (start_date)
) {$charset_collate};

CREATE TABLE {$t_sync_runs} (
	id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
	source varchar(48) NOT NULL DEFAULT 'okala',
	status varchar(24) NOT NULL DEFAULT 'success',
	started_at datetime NOT NULL,
	finished_at datetime DEFAULT NULL,
	next_expected_at datetime DEFAULT NULL,
	checked_count int(10) unsigned NOT NULL DEFAULT 0,
	updated_count int(10) unsigned NOT NULL DEFAULT 0,
	price_changed_count int(10) unsigned NOT NULL DEFAULT 0,
	stock_changed_count int(10) unsigned NOT NULL DEFAULT 0,
	error_count int(10) unsigned NOT NULL DEFAULT 0,
	summary_text text DEFAULT NULL,
	error_details_json longtext DEFAULT NULL,
	created_at datetime NOT NULL,
	PRIMARY KEY  (id),
	KEY source (source),
	KEY status (status),
	KEY started_at (started_at)
) {$charset_collate};

CREATE TABLE {$t_suppliers} (
	id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
	name varchar(200) NOT NULL,
	contact_name varchar(150) DEFAULT NULL,
	phone varchar(64) DEFAULT NULL,
	address text DEFAULT NULL,
	notes text DEFAULT NULL,
	is_active tinyint(1) NOT NULL DEFAULT 1,
	version int(10) unsigned NOT NULL DEFAULT 1,
	created_by bigint(20) unsigned NOT NULL DEFAULT 0,
	updated_by bigint(20) unsigned DEFAULT NULL,
	created_at datetime NOT NULL,
	updated_at datetime NOT NULL,
	PRIMARY KEY  (id),
	KEY name (name(100)),
	KEY is_active (is_active)
) {$charset_collate};

CREATE TABLE {$t_purchases} (
	id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
	supplier_id bigint(20) unsigned NOT NULL,
	invoice_number varchar(100) NOT NULL DEFAULT '',
	purchase_date date NOT NULL,
	status varchar(24) NOT NULL DEFAULT 'draft',
	subtotal decimal(18,2) NOT NULL DEFAULT 0.00,
	discount_total decimal(18,2) NOT NULL DEFAULT 0.00,
	shipping_cost decimal(18,2) NOT NULL DEFAULT 0.00,
	other_costs decimal(18,2) NOT NULL DEFAULT 0.00,
	grand_total decimal(18,2) NOT NULL DEFAULT 0.00,
	paid_amount decimal(18,2) NOT NULL DEFAULT 0.00,
	balance_due decimal(18,2) NOT NULL DEFAULT 0.00,
	currency char(3) NOT NULL DEFAULT 'IRT',
	notes text DEFAULT NULL,
	linked_expense_id bigint(20) unsigned DEFAULT NULL,
	revision_of_id bigint(20) unsigned DEFAULT NULL,
	deleted_at datetime DEFAULT NULL,
	version int(10) unsigned NOT NULL DEFAULT 1,
	idempotency_key varchar(100) DEFAULT NULL,
	created_by bigint(20) unsigned NOT NULL DEFAULT 0,
	updated_by bigint(20) unsigned DEFAULT NULL,
	created_at datetime NOT NULL,
	updated_at datetime NOT NULL,
	PRIMARY KEY  (id),
	UNIQUE KEY idempotency_key (idempotency_key),
	KEY supplier_id (supplier_id),
	KEY purchase_date (purchase_date),
	KEY status (status),
	KEY invoice_number (invoice_number),
	KEY linked_expense_id (linked_expense_id),
	KEY deleted_at (deleted_at)
) {$charset_collate};

CREATE TABLE {$t_purchase_items} (
	id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
	purchase_id bigint(20) unsigned NOT NULL,
	wc_product_id bigint(20) unsigned DEFAULT NULL,
	product_name varchar(255) NOT NULL,
	sku varchar(100) DEFAULT NULL,
	quantity decimal(12,3) NOT NULL DEFAULT 1.000,
	unit_price decimal(18,2) NOT NULL DEFAULT 0.00,
	discount_amount decimal(18,2) NOT NULL DEFAULT 0.00,
	line_total decimal(18,2) NOT NULL DEFAULT 0.00,
	allocated_shipping decimal(18,2) NOT NULL DEFAULT 0.00,
	allocated_other_costs decimal(18,2) NOT NULL DEFAULT 0.00,
	landed_unit_cost decimal(18,2) NOT NULL DEFAULT 0.00,
	created_at datetime NOT NULL,
	updated_at datetime NOT NULL,
	PRIMARY KEY  (id),
	KEY purchase_id (purchase_id),
	KEY wc_product_id (wc_product_id)
) {$charset_collate};

CREATE TABLE {$t_sup_payments} (
	id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
	purchase_id bigint(20) unsigned NOT NULL,
	supplier_id bigint(20) unsigned NOT NULL,
	amount decimal(18,2) NOT NULL DEFAULT 0.00,
	payment_date date NOT NULL,
	payment_method varchar(32) NOT NULL DEFAULT 'bank_transfer',
	reference_code varchar(100) DEFAULT NULL,
	notes text DEFAULT NULL,
	deleted_at datetime DEFAULT NULL,
	version int(10) unsigned NOT NULL DEFAULT 1,
	idempotency_key varchar(100) DEFAULT NULL,
	created_by bigint(20) unsigned NOT NULL DEFAULT 0,
	updated_by bigint(20) unsigned DEFAULT NULL,
	created_at datetime NOT NULL,
	updated_at datetime NOT NULL,
	PRIMARY KEY  (id),
	UNIQUE KEY idempotency_key (idempotency_key),
	KEY purchase_id (purchase_id),
	KEY supplier_id (supplier_id),
	KEY payment_date (payment_date),
	KEY deleted_at (deleted_at)
) {$charset_collate};

CREATE TABLE {$t_inv_movements} (
	id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
	wc_product_id bigint(20) unsigned DEFAULT NULL,
	product_name varchar(255) NOT NULL,
	sku varchar(100) DEFAULT NULL,
	movement_type varchar(32) NOT NULL,
	direction varchar(8) NOT NULL,
	quantity decimal(12,3) NOT NULL DEFAULT 0.000,
	movement_date datetime NOT NULL,
	movement_day date NOT NULL,
	reference_type varchar(32) NOT NULL DEFAULT 'manual',
	reference_id bigint(20) unsigned DEFAULT NULL,
	reference_code varchar(100) DEFAULT NULL,
	reference_line_key varchar(140) DEFAULT NULL,
	reverses_movement_id bigint(20) unsigned DEFAULT NULL,
	status varchar(16) NOT NULL DEFAULT 'posted',
	notes text DEFAULT NULL,
	idempotency_key varchar(100) DEFAULT NULL,
	version int(10) unsigned NOT NULL DEFAULT 1,
	created_by bigint(20) unsigned NOT NULL DEFAULT 0,
	created_at datetime NOT NULL,
	updated_at datetime NOT NULL,
	PRIMARY KEY  (id),
	UNIQUE KEY idempotency_key (idempotency_key),
	UNIQUE KEY reference_line_key (reference_line_key),
	KEY wc_product_id (wc_product_id),
	KEY movement_type (movement_type),
	KEY movement_day (movement_day),
	KEY reference_lookup (reference_type, reference_id),
	KEY status (status)
) {$charset_collate};

CREATE TABLE {$t_inv_issues} (
	id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
	wc_product_id bigint(20) unsigned DEFAULT NULL,
	product_name varchar(255) NOT NULL,
	sku varchar(100) DEFAULT NULL,
	issue_type varchar(32) NOT NULL,
	quantity decimal(12,3) NOT NULL DEFAULT 0.000,
	description text NOT NULL,
	attachment_id bigint(20) unsigned DEFAULT NULL,
	attachment_url varchar(500) DEFAULT NULL,
	status varchar(24) NOT NULL DEFAULT 'open',
	resolution_note text DEFAULT NULL,
	linked_movement_id bigint(20) unsigned DEFAULT NULL,
	reported_at datetime NOT NULL,
	resolved_by bigint(20) unsigned DEFAULT NULL,
	resolved_at datetime DEFAULT NULL,
	idempotency_key varchar(100) DEFAULT NULL,
	version int(10) unsigned NOT NULL DEFAULT 1,
	created_by bigint(20) unsigned NOT NULL DEFAULT 0,
	updated_by bigint(20) unsigned DEFAULT NULL,
	created_at datetime NOT NULL,
	updated_at datetime NOT NULL,
	PRIMARY KEY  (id),
	UNIQUE KEY idempotency_key (idempotency_key),
	KEY wc_product_id (wc_product_id),
	KEY issue_type (issue_type),
	KEY status (status),
	KEY reported_at (reported_at)
) {$charset_collate};
";

	dbDelta( $sql );

	// Stage 2.2a strictly additive, guarded schema upgrades (1.2.0 -> 1.3.0).
	// Using SHOW COLUMNS / SHOW INDEX avoids dbDelta duplicate-index quirks and preserves all existing data.
	$errors = array();

	// 1) taraz_idempotency structural columns (runtime lock logic deferred to Stage 2.2b).
	$idem_columns = array(
		'status'       => "varchar(16) NOT NULL DEFAULT 'completed'",
		'request_hash' => 'char(64) DEFAULT NULL',
		'http_status'  => 'smallint(5) unsigned NOT NULL DEFAULT 200',
		'updated_at'   => 'datetime DEFAULT NULL',
	);
	foreach ( $idem_columns as $col_name => $col_def ) {
		$err = taraz_db_ensure_column( $t_idempotency, $col_name, $col_def );
		if ( $err !== '' ) {
			$errors[] = $err;
		}
	}

	// 2) taraz_order_ops operational columns & indexes.
	$ops_columns = array(
		'fulfillment_type'       => "varchar(16) NOT NULL DEFAULT 'delivery'",
		'assignee_user_id'       => 'bigint(20) unsigned DEFAULT NULL',
		'assignee_name_snapshot' => 'varchar(120) DEFAULT NULL',
		'op_started_at'          => 'datetime DEFAULT NULL',
		'op_ready_at'            => 'datetime DEFAULT NULL',
		'op_out_for_delivery_at' => 'datetime DEFAULT NULL',
		'op_delivered_at'        => 'datetime DEFAULT NULL',
		'op_cancelled_at'        => 'datetime DEFAULT NULL',
		'status_changed_at'      => 'datetime DEFAULT NULL',
		'version'                => 'int(10) unsigned NOT NULL DEFAULT 1',
	);
	foreach ( $ops_columns as $col_name => $col_def ) {
		$err = taraz_db_ensure_column( $t_order_ops, $col_name, $col_def );
		if ( $err !== '' ) {
			$errors[] = $err;
		}
	}

	$ops_indexes = array(
		'fulfillment_type'  => '`fulfillment_type`',
		'assignee_user_id'  => '`assignee_user_id`',
		'status_changed_at' => '`status_changed_at`',
	);
	foreach ( $ops_indexes as $idx_name => $idx_cols ) {
		$err = taraz_db_ensure_index( $t_order_ops, $idx_name, $idx_cols );
		if ( $err !== '' ) {
			$errors[] = $err;
		}
	}

	// 3) Verify taraz_order_issues table exists after dbDelta.
	if ( ! taraz_db_table_exists( $t_order_issues ) ) {
		$errors[] = "Table missing after dbDelta: {$t_order_issues}";
	}

	// 4) Guarded composite index on taraz_audit_logs for fast per-entity timeline lookup.
	$audit_idx_err = taraz_db_ensure_index( $t_audit_logs, 'entity_lookup', '`entity_type`, `entity_id`, `created_at`' );
	if ( $audit_idx_err !== '' ) {
		$errors[] = $audit_idx_err;
	}

	// Stage 3 strictly additive, guarded finance schema upgrades (1.3.0 -> 1.4.0).
	// Preserves all existing financial data and avoids destructive alterations.
	$finance_extra_cols = array(
		'reference_code' => 'varchar(100) DEFAULT NULL',
		'deleted_at'     => 'datetime DEFAULT NULL',
		'updated_by'     => 'bigint(20) unsigned DEFAULT NULL',
		'version'        => 'int(10) unsigned NOT NULL DEFAULT 1',
	);
	foreach ( array( $t_expenses, $t_misc_income ) as $fin_table ) {
		foreach ( $finance_extra_cols as $col_name => $col_def ) {
			$err = taraz_db_ensure_column( $fin_table, $col_name, $col_def );
			if ( $err !== '' ) {
				$errors[] = $err;
			}
		}
		$err = taraz_db_ensure_index( $fin_table, 'deleted_at', '`deleted_at`' );
		if ( $err !== '' ) {
			$errors[] = $err;
		}
	}

	// Stage 4 verification of additive procurement tables (1.4.0 -> 1.5.0).
	foreach ( array( $t_suppliers, $t_purchases, $t_purchase_items, $t_sup_payments ) as $proc_table ) {
		if ( ! taraz_db_table_exists( $proc_table ) ) {
			$errors[] = "Table missing after dbDelta: {$proc_table}";
		}
	}

	// Stage 5 verification of additive inventory ledger & issues tables (1.5.0 -> 1.6.0).
	foreach ( array( $t_inv_movements, $t_inv_issues ) as $inv_table ) {
		if ( ! taraz_db_table_exists( $inv_table ) ) {
			$errors[] = "Table missing after dbDelta: {$inv_table}";
		}
	}

	$engines = taraz_db_get_table_engines();
	update_option(
		'taraz_db_last_migration',
		array(
			'fromVersion' => $previous_version,
			'toVersion'   => TARAZ_DB_VERSION,
			'status'      => empty( $errors ) ? 'ok' : 'error',
			'errors'      => $errors,
			'engines'     => $engines,
			'migratedAt'  => gmdate( 'c' ),
		),
		false
	);

	// Only bump stored DB version when every additive step succeeded cleanly.
	if ( empty( $errors ) ) {
		update_option( 'taraz_db_version', TARAZ_DB_VERSION, false );
	}
}

/**
 * Low-level schema guard helpers for safe, idempotent migrations.
 */
function taraz_db_table_exists( $table ) {
	global $wpdb;
	return $wpdb->get_var( $wpdb->prepare( 'SHOW TABLES LIKE %s', $wpdb->esc_like( $table ) ) ) === $table;
}

function taraz_db_column_exists( $table, $column ) {
	global $wpdb;
	if ( ! taraz_db_table_exists( $table ) ) {
		return false;
	}
	$row = $wpdb->get_row( $wpdb->prepare( "SHOW COLUMNS FROM `{$table}` LIKE %s", $wpdb->esc_like( $column ) ) ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
	return ! empty( $row );
}

function taraz_db_index_exists( $table, $index_name ) {
	global $wpdb;
	if ( ! taraz_db_table_exists( $table ) ) {
		return false;
	}
	$row = $wpdb->get_row( $wpdb->prepare( "SHOW INDEX FROM `{$table}` WHERE Key_name = %s", $index_name ) ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
	return ! empty( $row );
}

function taraz_db_ensure_column( $table, $column, $definition ) {
	global $wpdb;
	$clean_col = preg_replace( '/[^a-zA-Z0-9_]/', '', (string) $column );
	if ( $clean_col === '' || ! taraz_db_table_exists( $table ) ) {
		return "Cannot add column {$column}: table missing ({$table})";
	}
	if ( taraz_db_column_exists( $table, $clean_col ) ) {
		return '';
	}
	$res = $wpdb->query( "ALTER TABLE `{$table}` ADD COLUMN `{$clean_col}` {$definition}" ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
	if ( $res === false ) {
		return "Failed adding column {$table}.{$clean_col}: " . (string) $wpdb->last_error;
	}
	return '';
}

function taraz_db_ensure_index( $table, $index_name, $columns_sql, $unique = false ) {
	global $wpdb;
	$clean_idx = preg_replace( '/[^a-zA-Z0-9_]/', '', (string) $index_name );
	if ( $clean_idx === '' || ! taraz_db_table_exists( $table ) ) {
		return "Cannot add index {$index_name}: table missing ({$table})";
	}
	if ( taraz_db_index_exists( $table, $clean_idx ) ) {
		return '';
	}
	$keyword = $unique ? 'UNIQUE INDEX' : 'INDEX';
	$res     = $wpdb->query( "ALTER TABLE `{$table}` ADD {$keyword} `{$clean_idx}` ({$columns_sql})" ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
	if ( $res === false ) {
		return "Failed adding index {$table}.{$clean_idx}: " . (string) $wpdb->last_error;
	}
	return '';
}

/**
 * Inspect Storage Engine of all Taraz management tables (read-only diagnostic).
 */
function taraz_db_get_table_engines() {
	global $wpdb;
	$suffixes = array(
		'sessions',
		'idempotency',
		'audit_logs',
		'tasks',
		'daily_reviews',
		'journal',
		'expenses',
		'misc_income',
		'order_ops',
		'order_issues',
		'order_item_costs',
		'goals',
		'sync_runs',
		'suppliers',
		'purchases',
		'purchase_items',
		'supplier_payments',
		'inventory_movements',
		'inventory_issues',
	);
	$table_map = array();
	foreach ( $suffixes as $suffix ) {
		$table_map[ taraz_table( $suffix ) ] = $suffix;
	}
	$names        = array_keys( $table_map );
	$placeholders = implode( ', ', array_fill( 0, count( $names ), '%s' ) );

	$rows = $wpdb->get_results(
		$wpdb->prepare(
			"SELECT TABLE_NAME, ENGINE FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN ({$placeholders})", // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
			...$names
		),
		ARRAY_A
	);

	$found = array();
	if ( is_array( $rows ) ) {
		foreach ( $rows as $row ) {
			if ( isset( $row['TABLE_NAME'] ) ) {
				$found[ (string) $row['TABLE_NAME'] ] = strtoupper( (string) ( $row['ENGINE'] ?? '' ) );
			}
		}
	}

	$tables            = array();
	$all_transactional = true;
	foreach ( $table_map as $full_name => $suffix ) {
		$exists = array_key_exists( $full_name, $found );
		$engine = $exists ? $found[ $full_name ] : null;
		if ( ! $exists || $engine !== 'INNODB' ) {
			$all_transactional = false;
		}
		$tables[ $suffix ] = array(
			'table'  => $full_name,
			'exists' => $exists,
			'engine' => $engine,
		);
	}

	return array(
		'checkedAt'        => gmdate( 'c' ),
		'allTransactional' => $all_transactional,
		'tables'           => $tables,
	);
}

/**
 * Ensure migrations run when plugin version changes.
 */
function taraz_db_maybe_migrate() {
	if ( get_option( 'taraz_db_version' ) !== TARAZ_DB_VERSION ) {
		taraz_db_migrate();
	}
}

/**
 * Log an audit or error event safely without secrets.
 */
function taraz_audit_log( $event_type, $message, $options = array() ) {
	global $wpdb;
	$table = taraz_table( 'audit_logs' );

	$severity    = isset( $options['severity'] ) ? sanitize_key( $options['severity'] ) : 'info';
	$entity_type = isset( $options['entity_type'] ) ? sanitize_key( $options['entity_type'] ) : '';
	$entity_id   = isset( $options['entity_id'] ) ? sanitize_text_field( (string) $options['entity_id'] ) : '';
	$actor_id    = isset( $options['actor_user_id'] ) ? absint( $options['actor_user_id'] ) : get_current_user_id();
	$context     = isset( $options['context'] ) ? wp_json_encode( $options['context'], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES ) : null;

	$inserted = $wpdb->insert(
		$table,
		array(
			'event_type'    => substr( sanitize_key( $event_type ), 0, 64 ),
			'severity'      => in_array( $severity, array( 'info', 'warning', 'error' ), true ) ? $severity : 'info',
			'actor_user_id' => $actor_id,
			'entity_type'   => substr( $entity_type, 0, 48 ),
			'entity_id'     => substr( $entity_id, 0, 64 ),
			'message'       => sanitize_textarea_field( (string) $message ),
			'context_json'  => $context,
			'created_at'    => gmdate( 'Y-m-d H:i:s' ),
		),
		array( '%s', '%s', '%d', '%s', '%s', '%s', '%s', '%s' )
	);
	return $inserted !== false;
}

/**
 * Create a revocable Bearer session for an authenticated WordPress manager.
 * Stores ONLY the SHA-256 hash of the token in the database.
 */
function taraz_session_create( $user_id, $device_name = '', $platform = 'web', $ttl_seconds = 604800 ) {
	global $wpdb;
	$table      = taraz_table( 'sessions' );
	$raw_token  = 'tz_' . bin2hex( random_bytes( 32 ) );
	$token_hash = hash( 'sha256', $raw_token );
	$now        = gmdate( 'Y-m-d H:i:s' );
	$expires_at = gmdate( 'Y-m-d H:i:s', time() + max( 3600, (int) $ttl_seconds ) );

	$inserted = $wpdb->insert(
		$table,
		array(
			'user_id'      => absint( $user_id ),
			'token_hash'   => $token_hash,
			'device_name'  => substr( sanitize_text_field( (string) $device_name ), 0, 120 ),
			'platform'     => in_array( $platform, array( 'web', 'android', 'ios' ), true ) ? $platform : 'web',
			'expires_at'   => $expires_at,
			'last_used_at' => $now,
			'created_at'   => $now,
		),
		array( '%d', '%s', '%s', '%s', '%s', '%s', '%s' )
	);

	if ( ! $inserted ) {
		return null;
	}

	if ( mt_rand( 1, 20 ) === 1 ) {
		taraz_db_prune_expired();
	}

	return array(
		'token'     => $raw_token,
		'expiresAt' => gmdate( 'c', strtotime( $expires_at . ' UTC' ) ),
		'sessionId' => (int) $wpdb->insert_id,
	);
}

/**
 * Opportunistically prune expired/revoked sessions and old idempotency records.
 */
function taraz_db_prune_expired() {
	global $wpdb;
	$sessions_table = taraz_table( 'sessions' );
	$idem_table     = taraz_table( 'idempotency' );
	$now_utc        = gmdate( 'Y-m-d H:i:s' );
	$idem_cutoff    = gmdate( 'Y-m-d H:i:s', time() - DAY_IN_SECONDS );

	$wpdb->query(
		$wpdb->prepare(
			"DELETE FROM {$sessions_table} WHERE expires_at < %s OR (revoked_at IS NOT NULL AND revoked_at < %s)",
			$now_utc,
			$idem_cutoff
		)
	);
	$wpdb->query(
		$wpdb->prepare(
			"DELETE FROM {$idem_table} WHERE created_at < %s",
			$idem_cutoff
		)
	);
}

/**
 * Extract Authorization: Bearer token safely.
 */
function taraz_get_bearer_token() {
	$header = '';
	if ( isset( $_SERVER['HTTP_AUTHORIZATION'] ) ) {
		$header = (string) wp_unslash( $_SERVER['HTTP_AUTHORIZATION'] );
	} elseif ( isset( $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ) ) {
		$header = (string) wp_unslash( $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] );
	}
	if ( $header === '' && function_exists( 'getallheaders' ) ) {
		$headers = getallheaders();
		foreach ( $headers as $key => $val ) {
			if ( strtolower( (string) $key ) === 'authorization' ) {
				$header = (string) $val;
				break;
			}
		}
	}
	if ( preg_match( '/^\s*Bearer\s+(\S+)\s*$/i', $header, $matches ) ) {
		return trim( $matches[1] );
	}
	return '';
}

/**
 * Validate Bearer session token and return associated WP_User if active and authorized.
 */
function taraz_session_validate_bearer( $raw_token ) {
	global $wpdb;
	if ( ! is_string( $raw_token ) || strlen( $raw_token ) < 20 ) {
		return null;
	}
	$table      = taraz_table( 'sessions' );
	$token_hash = hash( 'sha256', $raw_token );
	$row        = $wpdb->get_row(
		$wpdb->prepare(
			"SELECT id, user_id, token_hash, expires_at, revoked_at FROM {$table} WHERE token_hash = %s LIMIT 1",
			$token_hash
		)
	);
	if ( ! $row ) {
		return null;
	}
	if ( ! hash_equals( (string) $row->token_hash, $token_hash ) ) {
		return null;
	}
	if ( ! empty( $row->revoked_at ) ) {
		return null;
	}
	if ( strtotime( $row->expires_at . ' UTC' ) < time() ) {
		return null;
	}
	$user = get_user_by( 'id', absint( $row->user_id ) );
	if ( ! $user ) {
		return null;
	}
	if ( ! user_can( $user, 'manage_woocommerce' ) && ! user_can( $user, 'manage_options' ) ) {
		return null;
	}

	// Best-effort touch last_used_at.
	$wpdb->update(
		$table,
		array( 'last_used_at' => gmdate( 'Y-m-d H:i:s' ) ),
		array( 'id' => absint( $row->id ) ),
		array( '%s' ),
		array( '%d' )
	);

	return array(
		'session_id' => (int) $row->id,
		'user'       => $user,
	);
}

/**
 * Revoke a session by raw token.
 */
function taraz_session_revoke_token( $raw_token ) {
	global $wpdb;
	if ( ! is_string( $raw_token ) || $raw_token === '' ) {
		return false;
	}
	$table      = taraz_table( 'sessions' );
	$token_hash = hash( 'sha256', $raw_token );
	return (bool) $wpdb->update(
		$table,
		array( 'revoked_at' => gmdate( 'Y-m-d H:i:s' ) ),
		array( 'token_hash' => $token_hash ),
		array( '%s' ),
		array( '%s' )
	);
}

/**
 * Idempotency helpers for mutation routes.
 */
function taraz_extract_idempotency_key( WP_REST_Request $request ) {
	$key = $request->get_header( 'x-idempotency-key' );
	if ( ! is_string( $key ) || trim( $key ) === '' ) {
		$key = $request->get_param( 'clientRequestId' );
	}
	if ( ! is_string( $key ) ) {
		return '';
	}
	$clean = preg_replace( '/[^a-zA-Z0-9_\-:.]/', '', trim( $key ) );
	if ( strlen( $clean ) < 8 ) {
		return '';
	}
	return substr( $clean, 0, 100 );
}

function taraz_idempotency_get( $request_key, $endpoint, $user_id = 0 ) {
	global $wpdb;
	if ( $request_key === '' ) {
		return null;
	}
	$table  = taraz_table( 'idempotency' );
	$cutoff = gmdate( 'Y-m-d H:i:s', time() - DAY_IN_SECONDS );
	$row    = $wpdb->get_row(
		$wpdb->prepare(
			"SELECT response_json FROM {$table} WHERE request_key = %s AND endpoint = %s AND user_id = %d AND created_at >= %s LIMIT 1",
			$request_key,
			sanitize_text_field( $endpoint ),
			absint( $user_id ),
			$cutoff
		)
	);
	if ( ! $row || empty( $row->response_json ) ) {
		return null;
	}
	$decoded = json_decode( (string) $row->response_json, true );
	return is_array( $decoded ) ? $decoded : null;
}

function taraz_idempotency_save( $request_key, $endpoint, $response_data, $user_id = 0 ) {
	global $wpdb;
	if ( $request_key === '' ) {
		return;
	}
	$table = taraz_table( 'idempotency' );
	$now   = gmdate( 'Y-m-d H:i:s' );

	// Use INSERT IGNORE semantics so a colliding key never overwrites another user's or endpoint's record.
	$wpdb->query(
		$wpdb->prepare(
			"INSERT IGNORE INTO {$table} (request_key, endpoint, user_id, response_json, created_at) VALUES (%s, %s, %d, %s, %s)",
			$request_key,
			substr( sanitize_text_field( $endpoint ), 0, 120 ),
			absint( $user_id ),
			wp_json_encode( $response_data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES ),
			$now
		)
	);

	if ( mt_rand( 1, 20 ) === 1 ) {
		taraz_db_prune_expired();
	}
}

/**
 * Check whether all given Taraz table suffixes exist and use InnoDB.
 */
function taraz_db_are_tables_innodb( array $suffixes ) {
	static $cached_engines = null;
	if ( $cached_engines === null ) {
		$cached_engines = taraz_db_get_table_engines();
	}
	$tables = isset( $cached_engines['tables'] ) && is_array( $cached_engines['tables'] ) ? $cached_engines['tables'] : array();
	foreach ( $suffixes as $suffix ) {
		if ( empty( $tables[ $suffix ]['exists'] ) || strtoupper( (string) ( $tables[ $suffix ]['engine'] ?? '' ) ) !== 'INNODB' ) {
			return false;
		}
	}
	return true;
}

/**
 * Recursively canonicalize payloads for deterministic Idempotency request_hash.
 */
function taraz_idempotency_canonicalize( $value ) {
	if ( is_array( $value ) ) {
		$is_list = array_keys( $value ) === range( 0, count( $value ) - 1 );
		if ( $is_list ) {
			return array_map( 'taraz_idempotency_canonicalize', $value );
		}
		ksort( $value );
		$out = array();
		foreach ( $value as $k => $v ) {
			if ( $k === 'clientRequestId' ) {
				continue;
			}
			$out[ (string) $k ] = taraz_idempotency_canonicalize( $v );
		}
		return $out;
	}
	if ( is_string( $value ) ) {
		return trim( $value );
	}
	if ( is_bool( $value ) || is_int( $value ) || is_float( $value ) || $value === null ) {
		return $value;
	}
	return (string) $value;
}

function taraz_idempotency_hash( $endpoint, $payload ) {
	$canonical = array(
		'endpoint' => (string) $endpoint,
		'payload'  => taraz_idempotency_canonicalize( is_array( $payload ) ? $payload : array() ),
	);
	return hash( 'sha256', (string) wp_json_encode( $canonical, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES ) );
}

/**
 * Atomically acquire an Idempotency lock (INSERT IGNORE + conditional reclaim with request_hash in WHERE).
 *
 * Returns one of:
 * - array( 'state' => 'acquired', 'reclaimed' => bool )
 * - array( 'state' => 'replay', 'httpStatus' => int, 'response' => array )
 * - array( 'state' => 'in_progress', 'status' => 409, 'code' => 'request_in_progress', 'retryAfter' => 2, 'error' => string )
 * - array( 'state' => 'conflict', 'status' => 409, 'code' => 'idempotency_key_conflict', 'error' => string )
 */
function taraz_idempotency_acquire( $request_key, $endpoint, $user_id, $request_hash, $stale_seconds = 60 ) {
	global $wpdb;
	if ( $request_key === '' ) {
		return array( 'state' => 'bypass' );
	}

	$table        = taraz_table( 'idempotency' );
	$clean_ep     = substr( sanitize_text_field( (string) $endpoint ), 0, 120 );
	$uid          = absint( $user_id );
	$now_utc      = gmdate( 'Y-m-d H:i:s' );
	$stale_cutoff = gmdate( 'Y-m-d H:i:s', time() - max( 10, (int) $stale_seconds ) );

	// Step 1: Atomic initial reservation.
	$inserted = $wpdb->query(
		$wpdb->prepare(
			"INSERT IGNORE INTO {$table} (request_key, endpoint, user_id, status, request_hash, http_status, response_json, created_at, updated_at) VALUES (%s, %s, %d, 'in_progress', %s, 0, NULL, %s, %s)", // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
			$request_key,
			$clean_ep,
			$uid,
			$request_hash,
			$now_utc,
			$now_utc
		)
	);
	if ( $inserted && $wpdb->rows_affected > 0 ) {
		return array(
			'state'     => 'acquired',
			'reclaimed' => false,
		);
	}

	// Step 2: Atomic reclaim strictly requiring matching request_hash inside UPDATE WHERE.
	// Legacy NULL-hash rows NEVER match `request_hash = %s` and remain read-only.
	$reclaimed = $wpdb->query(
		$wpdb->prepare(
			"UPDATE {$table}
			 SET status = 'in_progress',
			     response_json = NULL,
			     http_status = 0,
			     updated_at = %s
			 WHERE request_key = %s
			   AND endpoint = %s
			   AND user_id = %d
			   AND request_hash = %s
			   AND (
			     status = 'failed'
			     OR (status = 'in_progress' AND updated_at < %s)
			   )", // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
			$now_utc,
			$request_key,
			$clean_ep,
			$uid,
			$request_hash,
			$stale_cutoff
		)
	);
	if ( $reclaimed && $wpdb->rows_affected > 0 ) {
		return array(
			'state'     => 'acquired',
			'reclaimed' => true,
		);
	}

	// Step 3: Read-only inspection purely to choose the exact response code.
	$row = $wpdb->get_row(
		$wpdb->prepare(
			"SELECT endpoint, user_id, status, request_hash, http_status, response_json, updated_at FROM {$table} WHERE request_key = %s LIMIT 1", // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
			$request_key
		)
	);
	if ( ! $row ) {
		return array(
			'state'  => 'conflict',
			'status' => 409,
			'code'   => 'idempotency_key_conflict',
			'error'  => 'کلید یکتایی درخواست در دسترس نیست. لطفاً دوباره تلاش کنید.',
		);
	}

	// Scope mismatch (endpoint or user_id) -> always 409.
	if ( (string) $row->endpoint !== $clean_ep || absint( $row->user_id ) !== $uid ) {
		return array(
			'state'  => 'conflict',
			'status' => 409,
			'code'   => 'idempotency_key_conflict',
			'error'  => 'این کلید یکتایی قبلاً برای مسیر یا کاربر دیگری استفاده شده است.',
		);
	}

	$row_status = (string) ( $row->status ?? 'completed' );
	$row_hash   = $row->request_hash !== null ? (string) $row->request_hash : null;

	// Legacy v1.1/v1.2 records (request_hash IS NULL): read-only replay if completed; never reclaimable.
	if ( $row_hash === null ) {
		if ( $row_status === 'completed' && ! empty( $row->response_json ) ) {
			$decoded = json_decode( (string) $row->response_json, true );
			if ( is_array( $decoded ) ) {
				return array(
					'state'      => 'replay',
					'httpStatus' => (int) ( $row->http_status ?: 200 ),
					'response'   => $decoded,
					'legacy'     => true,
				);
			}
		}
		return array(
			'state'  => 'conflict',
			'status' => 409,
			'code'   => 'idempotency_key_conflict',
			'error'  => 'این کلید یکتایی متعلق به رکورد قدیمی است و قابل بازیابی نیست.',
		);
	}

	// Uniform strict check across ALL statuses (completed, failed, in_progress).
	if ( ! hash_equals( $row_hash, (string) $request_hash ) ) {
		return array(
			'state'  => 'conflict',
			'status' => 409,
			'code'   => 'idempotency_key_conflict',
			'error'  => 'این کلید یکتایی قبلاً با بدنه درخواست متفاوتی ثبت شده است.',
		);
	}

	if ( $row_status === 'completed' && ! empty( $row->response_json ) ) {
		$decoded = json_decode( (string) $row->response_json, true );
		if ( is_array( $decoded ) ) {
			return array(
				'state'      => 'replay',
				'httpStatus' => (int) ( $row->http_status ?: 200 ),
				'response'   => $decoded,
			);
		}
	}

	if ( $row_status === 'in_progress' ) {
		return array(
			'state'      => 'in_progress',
			'status'     => 409,
			'code'       => 'request_in_progress',
			'retryAfter' => 2,
			'error'      => 'این درخواست هم‌اکنون در حال پردازش است. چند لحظه دیگر تلاش کنید.',
		);
	}

	return array(
		'state'  => 'conflict',
		'status' => 409,
		'code'   => 'idempotency_key_conflict',
		'error'  => 'تداخل در کلید یکتایی درخواست رخ داد. لطفاً با کلید جدید تلاش کنید.',
	);
}

/**
 * Mark an acquired Idempotency record as completed (intended to run INSIDE the InnoDB transaction).
 */
function taraz_idempotency_complete( $request_key, $endpoint, $user_id, $request_hash, $response_data, $http_status = 200 ) {
	global $wpdb;
	if ( $request_key === '' ) {
		return true;
	}
	$table    = taraz_table( 'idempotency' );
	$clean_ep = substr( sanitize_text_field( (string) $endpoint ), 0, 120 );
	$uid      = absint( $user_id );
	$json     = wp_json_encode( $response_data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES );
	$updated  = $wpdb->query(
		$wpdb->prepare(
			"UPDATE {$table}
			 SET status = 'completed',
			     http_status = %d,
			     response_json = %s,
			     updated_at = %s
			 WHERE request_key = %s
			   AND endpoint = %s
			   AND user_id = %d
			   AND request_hash = %s
			   AND status = 'in_progress'", // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
			(int) $http_status,
			$json,
			gmdate( 'Y-m-d H:i:s' ),
			$request_key,
			$clean_ep,
			$uid,
			$request_hash
		)
	);
	$affected = (int) $wpdb->rows_affected;
	return $updated !== false && $affected === 1;
}

/**
 * Mark an acquired Idempotency record as failed so the same request_hash can safely retry.
 */
function taraz_idempotency_fail( $request_key, $endpoint, $user_id, $request_hash, $http_status = 400 ) {
	global $wpdb;
	if ( $request_key === '' ) {
		return;
	}
	$table    = taraz_table( 'idempotency' );
	$clean_ep = substr( sanitize_text_field( (string) $endpoint ), 0, 120 );
	$uid      = absint( $user_id );
	$wpdb->query(
		$wpdb->prepare(
			"UPDATE {$table}
			 SET status = 'failed',
			     http_status = %d,
			     response_json = NULL,
			     updated_at = %s
			 WHERE request_key = %s
			   AND endpoint = %s
			   AND user_id = %d
			   AND request_hash = %s
			   AND status = 'in_progress'", // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
			(int) $http_status,
			gmdate( 'Y-m-d H:i:s' ),
			$request_key,
			$clean_ep,
			$uid,
			$request_hash
		)
	);
}

/**
 * Export a safe JSON backup of all Taraz management tables (excluding session hashes/secrets).
 */
function taraz_export_backup_data() {
	global $wpdb;
	$export_tables = array(
		'tasks',
		'daily_reviews',
		'journal',
		'expenses',
		'misc_income',
		'order_ops',
		'order_issues',
		'order_item_costs',
		'goals',
		'sync_runs',
		'suppliers',
		'purchases',
		'purchase_items',
		'supplier_payments',
		'inventory_movements',
		'inventory_issues',
		'audit_logs',
	);

	$tables_data = array();
	foreach ( $export_tables as $suffix ) {
		$table = taraz_table( $suffix );
		$exists = $wpdb->get_var( $wpdb->prepare( 'SHOW TABLES LIKE %s', $table ) );
		if ( $exists !== $table ) {
			$tables_data[ $suffix ] = array();
			continue;
		}
		$rows = $wpdb->get_results( "SELECT * FROM `{$table}` ORDER BY 1 DESC LIMIT 5000", ARRAY_A ); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		$tables_data[ $suffix ] = is_array( $rows ) ? $rows : array();
	}

	return array(
		'schema'        => 'taraz-backup-v1',
		'pluginVersion' => defined( 'TARAZ_WC_VERSION' ) ? TARAZ_WC_VERSION : '1.1.0',
		'dbVersion'     => TARAZ_DB_VERSION,
		'siteUrl'       => home_url( '/' ),
		'storeCurrency' => function_exists( 'get_woocommerce_currency' ) ? get_woocommerce_currency() : 'IRT',
		'exportedAt'    => gmdate( 'c' ),
		'tables'        => $tables_data,
	);
}
