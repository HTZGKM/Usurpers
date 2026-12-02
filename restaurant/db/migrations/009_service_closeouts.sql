BEGIN;
SET LOCAL lock_timeout = '5s';
SELECT pg_advisory_xact_lock(731593001);

CREATE TABLE IF NOT EXISTS service_closeouts (
    business_date date NOT NULL,
    sequence integer NOT NULL CHECK (sequence > 0),
    state text NOT NULL CHECK (state IN ('complete','handed_over')),
    actor text NOT NULL,
    reason text NOT NULL,
    recorded_at timestamptz NOT NULL,
    reviewed_revision text NOT NULL,
    reviewed_items text NOT NULL,
    PRIMARY KEY (business_date, sequence),
    CHECK ((state = 'complete' AND reason = '') OR
           (state = 'handed_over' AND length(trim(reason)) BETWEEN 1 AND 500))
);
CREATE INDEX IF NOT EXISTS idx_open_handoffs ON service_closeouts(business_date)
    WHERE state = 'handed_over';
CREATE INDEX IF NOT EXISTS idx_closeout_unpaid_visits ON orders(visit_id)
    WHERE visit_id IS NOT NULL AND status <> 'cancelled' AND payment_status = 'unpaid';
CREATE INDEX IF NOT EXISTS idx_unfinished_order_lines ON order_items(order_id)
    WHERE status NOT IN ('served','cancelled') OR supply_issue IS NOT NULL;
INSERT INTO reservation_schema_versions(version) VALUES(9) ON CONFLICT(version) DO NOTHING;
COMMIT;
