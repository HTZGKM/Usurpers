"""Read live end-of-day work and record staff sign-off without changing the dining records."""
from datetime import datetime, timedelta, timezone
from hashlib import sha256
import json

from restaurant.business_time import RESTAURANT_TIME
from restaurant.db.database import begin_read, begin_write, get_connection, using_postgres
from . import allocation
from .common import ServiceError, valid_date


def _outstanding(db, day):
    # The production allocator records arrival and actual clearance separately. The
    # SQLite compatibility flow closes a visit and releases its table in one step.
    if using_postgres():
        visit_day = """(COALESCE(v.seated_at, v.arrived_at AT TIME ZONE 'UTC')
            AT TIME ZONE 'Asia/Shanghai')::date"""
        cleaning = "v.status='closed' AND v.table_id IS NOT NULL AND v.clearance_processed_at IS NULL"
        waiting = """UNION ALL
            SELECT 'waiting_reservation', b.booking_id, b.booking_date, b.table_id,
                   NULL, NULL, b.booking_id, b.version
            FROM bookings b WHERE b.status='booked' AND b.checked_in_at IS NOT NULL
                AND b.booking_date <= ?"""
    else:
        visit_day = "date(v.arrived_at, '+8 hours')"
        cleaning, waiting = "0", ""

    rows = db.execute(f"""
        WITH visits AS NOT MATERIALIZED (
            SELECT v.visit_id, v.booking_id, v.table_id, v.status, {visit_day} AS day,
                   ({cleaning}) AS needs_cleaning
            FROM dining_sessions v WHERE {visit_day} <= ?
        )
        SELECT 'open_visit' AS kind, visit_id AS id, day AS business_date, table_id,
               visit_id, CAST(NULL AS INTEGER) AS order_id, booking_id,
               CASE WHEN status='waiting' THEN 1 ELSE 2 END AS version
            FROM visits WHERE status IN ('waiting','seated')
        UNION ALL
        SELECT 'uncleared_table', visit_id, day, table_id, visit_id, NULL, booking_id, 1
            FROM visits WHERE needs_cleaning
        UNION ALL
        SELECT 'unpaid_bill', v.visit_id, v.day, v.table_id, v.visit_id, o.order_id, v.booking_id, o.version
            FROM visits v JOIN orders o ON o.visit_id=v.visit_id
            WHERE o.status<>'cancelled' AND o.payment_status='unpaid'
        UNION ALL
        SELECT 'unfinished_order', o.order_id, v.day, v.table_id, v.visit_id, o.order_id, v.booking_id, o.version
            FROM visits v JOIN orders o ON o.visit_id=v.visit_id
            WHERE o.status<>'cancelled' AND EXISTS (
                SELECT 1 FROM order_items i WHERE i.order_id=o.order_id
                    AND (i.status NOT IN ('served','cancelled') OR i.supply_issue IS NOT NULL))
        {waiting}
        ORDER BY business_date, kind, id, order_id
    """, (day, day) if waiting else (day,))
    items = []
    for row in rows:
        item = dict(row)
        if item["kind"] == "unpaid_bill":
            order = [item["order_id"], item["version"]]
            if items and items[-1]["kind"] == "unpaid_bill" and items[-1]["id"] == item["id"]:
                items[-1]["orders"].append(order)
                continue
            item.update(order_id=None, orders=[order])
        items.append(item)
    return items


def _record(row):
    if row is None:
        return None
    return {field: row[field] for field in ("business_date", "state", "actor", "reason", "recorded_at")}


def _task_keys(items):
    keys = set()
    for item in items:
        if item["kind"] == "unpaid_bill":
            # Another order can be added to an already outstanding table bill.
            keys.update(("unpaid_bill", item["id"], order_id) for order_id, _ in item["orders"])
        else:
            keys.add((item["kind"], item["id"]))
    return keys


def _review_state(latest, items):
    if not latest:
        return "open"
    if latest["state"] == "complete":
        return "open" if items else "complete"
    reviewed = json.loads(latest["reviewed_items"])
    return "handed_over" if _task_keys(items) <= _task_keys(reviewed) else "open"


def _snapshot(db, day_value):
    if using_postgres():
        if db.execute("SELECT to_regclass('service_closeouts') IS NULL").fetchone()[0]:
            raise ServiceError("Closing checks are awaiting database setup.", 503, code="CLOSEOUT_SETUP")
        now = allocation.database_now(db).astimezone(RESTAURANT_TIME)
    else:
        now = datetime.now(timezone.utc).astimezone(RESTAURANT_TIME)
    today = now.date().isoformat()
    day = today if day_value is None else valid_date(day_value, "business_date")
    if day > today:
        raise ServiceError("Choose today or an earlier service day.", field="business_date")
    closing = datetime.combine(now.date(), allocation.SERVICE_WINDOWS[-1][1], RESTAURANT_TIME)
    items = _outstanding(db, day)
    latest = db.execute("""SELECT sequence, business_date, state, actor, reason, recorded_at,
                                  reviewed_revision, reviewed_items
        FROM service_closeouts WHERE business_date=? ORDER BY sequence DESC LIMIT 1""", (day,)).fetchone()
    # Only the most recent decision on each unresolved handoff day is relevant.
    # A day with live issues also appears if no one recorded a handoff that evening.
    prior_items = {}
    for item in items:
        if item["business_date"] < day:
            prior_items.setdefault(item["business_date"], []).append(item)
    carryovers = {
        date: dict(business_date=date, state="open", actor=None, reason=None, recorded_at=None)
        for date in prior_items
    }
    for row in db.execute("""SELECT business_date, state, actor, reason, recorded_at, reviewed_items
        FROM service_closeouts c WHERE state='handed_over' AND business_date < ?
            AND NOT EXISTS (SELECT 1 FROM service_closeouts later WHERE later.business_date=c.business_date
                            AND later.sequence>c.sequence)""", (day,)):
        record = _record(row)
        record["state"] = _review_state(row, prior_items.get(row["business_date"], []))
        carryovers[row["business_date"]] = record
    sequence = latest["sequence"] if latest else 0
    revision = sha256(json.dumps([day, sequence, items], sort_keys=True).encode()).hexdigest()
    snapshot = dict(
        business_date=day,
        today=today,
        revision=revision,
        state=_review_state(latest, items),
        record=_record(latest),
        items=items,
        carryovers=[carryovers[key] for key in sorted(carryovers)],
        can_sign=day < today or now >= closing,
        show_reminder=bool(carryovers) or day < today or now >= closing - timedelta(minutes=30),
    )
    return snapshot, latest, now


def read(day=None):
    with get_connection() as db:
        begin_read(db)
        return _snapshot(db, day)[0]


def sign(day, revision, action, reason, account):
    state = {"complete": "complete", "handoff": "handed_over"}[action]
    if action == "handoff" and account["role"] != "admin":
        raise ServiceError("Only a supervisor can authorize an overnight handoff.", 403, code="FORBIDDEN")
    reason = (reason or "").strip() if action == "handoff" else ""
    if action == "handoff" and not 1 <= len(reason) <= 500:
        raise ServiceError("Enter a handoff reason of up to 500 characters.", field="reason")
    day = valid_date(day, "business_date")
    with get_connection() as db:
        begin_write(db)
        snapshot, latest, now = _snapshot(db, day)
        if latest and latest["reviewed_revision"] == revision:
            if latest["state"] == state == snapshot["state"] and latest["reason"] == reason:
                return snapshot  # Safe retry after a committed response was lost.
        if revision != snapshot["revision"]:
            raise ServiceError("Closing tasks changed. Refresh and review them again.", 409, code="CLOSEOUT_CHANGED")
        if not snapshot["can_sign"]:
            raise ServiceError("Sign off after the final service ends.", 409, code="SERVICE_OPEN")
        if action == "complete":
            if snapshot["items"]:
                raise ServiceError("Resolve outstanding tasks before marking the day complete.", 409, code="CLOSEOUT_PENDING")
            if snapshot["state"] == "complete":
                return snapshot
        elif not snapshot["items"]:
            raise ServiceError("There are no outstanding tasks to hand over.", 409, code="CLOSEOUT_EMPTY")
        sequence = latest["sequence"] + 1 if latest else 1
        db.execute("""INSERT INTO service_closeouts
            (business_date,sequence,state,actor,reason,recorded_at,reviewed_revision,reviewed_items)
            VALUES(?,?,?,?,?,?,?,?)""", (
            day, sequence, state, account["username"], reason, now.isoformat(),
            revision, json.dumps(snapshot["items"], sort_keys=True),
        ))
        return _snapshot(db, day)[0]
