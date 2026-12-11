"""A visit can have successive, disjoint bills. Orders remain the revenue ledger."""
import json
from uuid import uuid4

from restaurant.db.database import begin_read, begin_write, get_connection
from . import submission
from .common import ServiceError, positive_int


def _changed():
    raise ServiceError("This bill changed or was settled. Review the current balance.",
                       409, code="BILL_CHANGED")


def _visit(db, visit_id, owner):
    visit = db.execute("""SELECT v.*, c.is_active FROM dining_sessions v
        LEFT JOIN customers c ON c.customer_phone=v.customer_phone WHERE visit_id=?""",
        (visit_id,)).fetchone()
    if not visit or (owner is not None and visit["customer_phone"] != owner):
        raise ServiceError("Dining visit not found.", 404, code="NOT_FOUND")
    return visit


def _quote(db, visit):
    visit_id = visit["visit_id"]
    active = db.execute("SELECT * FROM checkout_bills WHERE visit_id=? AND paid_at IS NULL",
                        (visit_id,)).fetchone()
    frozen = json.loads(active["snapshot"]) if active else None
    selected = set(frozen["order_ids"]) if frozen else None
    rows = db.execute("""SELECT o.order_id, i.status, i.quantity, i.total_price, i.supply_issue,
        COALESCE(i.dish_name_snapshot,d.dish_name) AS name
        FROM orders o JOIN order_items i USING(order_id) JOIN dishes d USING(dish_id)
        WHERE o.visit_id=? AND o.status<>'cancelled' AND o.payment_status='unpaid'
          AND i.status<>'cancelled' ORDER BY o.order_id,i.order_item_id""", (visit_id,)).fetchall()
    # Never let a subsequent round (even one still cooking) change a presented bill.
    lines = [r for r in rows if selected is None or r["order_id"] in selected]
    items = [dict(order_id=r["order_id"], name=r["name"], quantity=r["quantity"],
                  cents=round(r["total_price"] * 100)) for r in lines]
    snapshot = dict(visit_id=visit_id, table_id=visit["table_id"], items=items,
                    order_ids=sorted({r["order_id"] for r in lines}),
                    total_cents=sum(i["cents"] for i in items))
    if frozen and (snapshot != frozen or active["customer_phone"] != visit["customer_phone"]):
        _changed()
    reason = None
    if visit["status"] != "seated":
        reason = "This visit is no longer seated."
    elif not lines:
        reason = "No outstanding balance."
    elif any(r["status"] != "served" or r["supply_issue"] is not None for r in lines):
        reason = "You can pay once all dishes have been served and any substitutions are confirmed."
    return snapshot, active, reason, len(rows) > len(lines)


def get_visit_bill(visit_id, customer_phone=None):
    with get_connection() as db:
        begin_read(db)
        visit = _visit(db, positive_int(visit_id, "visit_id"), customer_phone)
        snapshot, active, reason, later = _quote(db, visit)
        return dict(snapshot, can_pay=not reason, blocked_reason=reason, later_orders=later,
                    bill_id=active["bill_id"] if active else None, web_available=bool(visit["is_active"]),
                    requested=bool(active and active["requested"]))


def _freeze(db, visit, ids, cents, *, notify=False, web=False, bill_id=None):
    snapshot, active, reason, later = _quote(db, visit)
    if bill_id and (not active or active["bill_id"] != bill_id):
        _changed()
    if reason:
        raise ServiceError(reason, 409, code="BILL_NOT_READY")
    if snapshot["order_ids"] != sorted(ids) or snapshot["total_cents"] != cents:
        _changed()
    if web and not visit["is_active"]:
        raise ServiceError("A linked, active customer account is required.", 409, code="NO_WEB_ACCOUNT")
    if not active:
        key = uuid4().hex
        db.execute("""INSERT INTO checkout_bills(bill_id,visit_id,customer_phone,snapshot,requested)
            VALUES(?,?,?,?,?)""", (key, visit["visit_id"], visit["customer_phone"],
                                    json.dumps(snapshot), int(notify)))
    else:
        key = active["bill_id"]
        if notify and not active["requested"]:
            db.execute("UPDATE checkout_bills SET requested=1 WHERE bill_id=?", (key,))
    return dict(snapshot, bill_id=key, later_orders=later)


def _stub(db, owner):
    return bool(db.execute("""SELECT 1 FROM checkout_bills
        WHERE customer_phone=? AND torn_at IS NOT NULL LIMIT 1""", (owner,)).fetchone())


def start_checkout(visit_id, owner, ids, cents):
    # Retrying the same quote finds the one open row. A settled quote cannot reopen.
    with get_connection() as db:
        begin_write(db)
        visit = _visit(db, visit_id, owner)
        bill = _freeze(db, visit, ids, cents, notify=owner is None, web=True)
        return dict(bill, stub=_stub(db, owner) if owner else False)


def pay_visit(visit_id, customer_phone, expected_ids, expected_cents, *,
              request_key=None, actor=None, bill_id=None):
    visit_id = positive_int(visit_id, "visit_id")
    identity = actor or customer_phone
    payload = [visit_id, sorted(expected_ids), expected_cents]
    if bill_id:
        payload.append(bill_id)
    with get_connection() as db:
        begin_write(db)
        visit = _visit(db, visit_id, customer_phone)
        previous = submission.replay(db, "table-payment", identity, request_key, payload)
        if previous is not None:
            return dict(previous, already_paid=True)
        bill = _freeze(db, visit, expected_ids, expected_cents, bill_id=bill_id)
        channel = "website" if customer_phone else "counter"
        for oid in bill["order_ids"]:
            if db.execute("""UPDATE orders SET payment_status='paid', paid_at=CURRENT_TIMESTAMP,
                    version=version+1 WHERE visit_id=? AND order_id=? AND payment_status='unpaid'""",
                    (visit_id, oid)).rowcount != 1:
                _changed()
        if db.execute("""UPDATE checkout_bills SET channel=?,paid_at=CURRENT_TIMESTAMP
                WHERE bill_id=? AND paid_at IS NULL""", (channel, bill["bill_id"])).rowcount != 1:
            _changed()
        result = dict(visit_id=visit_id, order_ids=bill["order_ids"], total_cents=expected_cents,
                      bill_id=bill["bill_id"], channel=channel, payment_status="paid", already_paid=False)
        return submission.record(db, "table-payment", identity, request_key, payload, result)


def inbox(owner):
    with get_connection() as db:
        begin_read(db)
        rows = db.execute("""SELECT b.* FROM checkout_bills b JOIN dining_sessions v USING(visit_id)
            WHERE b.customer_phone=? AND v.customer_phone=? AND b.torn_at IS NULL
              AND (b.paid_at IS NOT NULL OR v.status='seated')
            ORDER BY CASE WHEN b.paid_at IS NULL THEN 0 ELSE 1 END, b.paid_at DESC""",
            (owner, owner)).fetchall()
        return dict(stub=_stub(db, owner), bills=[
            dict(json.loads(r["snapshot"]), bill_id=r["bill_id"], requested=bool(r["requested"]),
                 channel=r["channel"], paid_at=r["paid_at"]) for r in rows])


def take_receipt(owner, bill_id):
    with get_connection() as db:
        begin_write(db)
        if db.execute("""UPDATE checkout_bills SET torn_at=COALESCE(torn_at,CURRENT_TIMESTAMP)
                WHERE bill_id=? AND customer_phone=? AND paid_at IS NOT NULL""",
                (bill_id, owner)).rowcount != 1:
            raise ServiceError("Receipt unavailable.", 404, code="NOT_FOUND")
