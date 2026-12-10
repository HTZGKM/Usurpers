"""Shared order fields for the isolated SQLite compatibility test database.

The reservation allocator remains PostgreSQL-only; production changes are the
numbered SQL migrations, which are deployed explicitly before the application.
"""


def ensure_sqlite_business_schema(db):
    for table, column, declaration in (
        ("orders", "queue_id", "INTEGER REFERENCES waiting_queue(queue_id)"),
        ("orders", "replaces_item_id", "INTEGER REFERENCES order_items(order_item_id)"),
        ("orders", "served_by", "TEXT"),
        ("orders", "served_at", "TEXT"),
        ("order_items", "dish_name_snapshot", "TEXT"),
        ("order_items", "category_snapshot", "TEXT"),
        ("order_items", "supply_issue", "TEXT"),
        ("order_items", "issue_reported_by", "TEXT"),
        ("order_items", "issue_reported_at", "TEXT"),
        ("waiting_queue", "source_booking_id", "INTEGER REFERENCES bookings(booking_id)"),
        ("waiting_queue", "service_ends_at", "TEXT"),
        ("waiting_queue", "version", "INTEGER NOT NULL DEFAULT 1"),
    ):
        known = {row[1] for row in db.execute(f"PRAGMA table_info({table})")}
        if column not in known:
            db.execute(f"ALTER TABLE {table} ADD COLUMN {column} {declaration}")
    for statement in (
        """CREATE TABLE IF NOT EXISTS checkout_bills (
            bill_id TEXT PRIMARY KEY,
            visit_id INTEGER NOT NULL REFERENCES dining_sessions(visit_id),
            customer_phone TEXT REFERENCES customers(customer_phone),
            snapshot TEXT NOT NULL,
            requested INTEGER NOT NULL DEFAULT 0 CHECK (requested IN (0,1)),
            channel TEXT CHECK (channel IN ('website','counter')),
            paid_at TEXT,
            torn_at TEXT,
            CHECK ((channel IS NULL) = (paid_at IS NULL)),
            CHECK (torn_at IS NULL OR channel IS NOT NULL)
        )""",
        """CREATE UNIQUE INDEX IF NOT EXISTS uq_open_checkout ON checkout_bills(visit_id) WHERE paid_at IS NULL""",
        """CREATE INDEX IF NOT EXISTS idx_customer_receipts ON checkout_bills(customer_phone, torn_at, paid_at)""",

        """CREATE TABLE IF NOT EXISTS service_closeouts (
            business_date TEXT NOT NULL, sequence INTEGER NOT NULL CHECK(sequence > 0),
            state TEXT NOT NULL CHECK(state IN ('complete','handed_over')), actor TEXT NOT NULL,
            reason TEXT NOT NULL, recorded_at TEXT NOT NULL, reviewed_revision TEXT NOT NULL,
            reviewed_items TEXT NOT NULL, PRIMARY KEY(business_date,sequence),
            CHECK ((state='complete' AND reason='') OR
                (state='handed_over' AND length(trim(reason)) BETWEEN 1 AND 500)))""",
        """CREATE TABLE IF NOT EXISTS kitchen_settings (
            id INTEGER PRIMARY KEY CHECK(id=1), max_active_orders INTEGER NOT NULL DEFAULT 5,
            version INTEGER NOT NULL DEFAULT 1)""",
        "INSERT OR IGNORE INTO kitchen_settings(id) VALUES(1)",
        """CREATE TABLE IF NOT EXISTS kitchen_settings_audit (
            id INTEGER PRIMARY KEY AUTOINCREMENT, actor TEXT NOT NULL,
            old_limit INTEGER NOT NULL, new_limit INTEGER NOT NULL,
            changed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)""",
        """CREATE TABLE IF NOT EXISTS order_resolution_audit (
            id INTEGER PRIMARY KEY AUTOINCREMENT, order_item_id INTEGER NOT NULL REFERENCES order_items,
            action TEXT NOT NULL, reason TEXT NOT NULL, actor TEXT NOT NULL,
            replacement_order_id INTEGER REFERENCES orders,
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)""",
    ):
        db.execute(statement)
    # Existing rows predate snapshots; preserve their current known labels once.
    db.execute("""UPDATE order_items SET
        dish_name_snapshot=(SELECT dish_name FROM dishes WHERE dishes.dish_id=order_items.dish_id),
        category_snapshot=(SELECT category FROM dishes WHERE dishes.dish_id=order_items.dish_id)
        WHERE dish_name_snapshot IS NULL""")
