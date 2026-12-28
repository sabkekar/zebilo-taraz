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
	define( 'TARAZ_DB_VERSION', '1.1.0' );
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
	$t_item_costs   = taraz_table( 'order_item_costs' );
	$t_goals        = taraz_table( 'goals' );
	$t_sync_runs    = taraz_table( 'sync_runs' );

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
	recurrence_rule varchar(32) NOT NULL DEFAULT 'none',
	parent_task_id bigint(20) unsigned DEFAULT NULL,
	source varchar(24) NOT NULL DEFAULT 'manual',
	idempotency_key varchar(100) DEFAULT NULL,
	completed_at datetime DEFAULT NULL,
	created_by bigint(20) unsigned NOT NULL DEFAULT 0,
	created_at datetime NOT NULL,
	updated_at datetime NOT NULL,
	PRIMARY KEY  (id),
	UNIQUE KEY idempotency_key (idempotency_key),
	KEY task_date (task_date),
	KEY status (status),
	KEY recurrence_rule (recurrence_rule)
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
";

	dbDelta( $sql );
	update_option( 'taraz_db_version', TARAZ_DB_VERSION, false );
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

	$wpdb->insert(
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

	return array(
		'token'     => $raw_token,
		'expiresAt' => gmdate( 'c', strtotime( $expires_at . ' UTC' ) ),
		'sessionId' => (int) $wpdb->insert_id,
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

function taraz_idempotency_get( $request_key, $endpoint ) {
	global $wpdb;
	if ( $request_key === '' ) {
		return null;
	}
	$table = taraz_table( 'idempotency' );
	$row   = $wpdb->get_row(
		$wpdb->prepare(
			"SELECT response_json FROM {$table} WHERE request_key = %s AND endpoint = %s LIMIT 1",
			$request_key,
			sanitize_text_field( $endpoint )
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
	$wpdb->replace(
		$table,
		array(
			'request_key'   => $request_key,
			'endpoint'      => substr( sanitize_text_field( $endpoint ), 0, 120 ),
			'user_id'       => absint( $user_id ),
			'response_json' => wp_json_encode( $response_data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES ),
			'created_at'    => gmdate( 'Y-m-d H:i:s' ),
		),
		array( '%s', '%s', '%d', '%s', '%s' )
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
		'order_item_costs',
		'goals',
		'sync_runs',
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
