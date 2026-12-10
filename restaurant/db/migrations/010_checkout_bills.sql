BEGIN;
SET LOCAL lock_timeout = '5s';
SELECT pg_advisory_xact_lock(731593001);

CREATE TABLE IF NOT EXISTS checkout_bills (
    bill_id TEXT PRIMARY KEY,
    visit_id INTEGER NOT NULL REFERENCES dining_sessions(visit_id),
    customer_phone TEXT REFERENCES customers(customer_phone),
    snapshot TEXT NOT NULL,
    requested INTEGER NOT NULL DEFAULT 0 CHECK (requested IN (0,1)),
    channel TEXT CHECK (channel IN ('website','counter')),
    paid_at TIMESTAMP,
    torn_at TIMESTAMP,
    CHECK ((channel IS NULL) = (paid_at IS NULL)),
    CHECK (torn_at IS NULL OR channel IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_open_checkout ON checkout_bills(visit_id) WHERE paid_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_customer_receipts ON checkout_bills(customer_phone, torn_at, paid_at);
INSERT INTO reservation_schema_versions(version) VALUES(10) ON CONFLICT(version) DO NOTHING;
COMMIT;
