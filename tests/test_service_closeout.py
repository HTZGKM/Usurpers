"""Closing checks use disposable databases; staff actions never operate on live visits."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
import unittest
from unittest.mock import patch

import psycopg

from backend_test_helpers import bind_test_session, csrf, RestaurantTestCase
import test_postgres_booking_consistency as postgres
from restaurant.db.database import get_connection
from restaurant.db.upgrade import upgrade


PATH = "/operations/closeout"
DAY = "2048-02-20"


def local_clock(hour, minute=0, days=0):
    instant = datetime(2048, 2, 20, hour, minute, tzinfo=timezone(timedelta(hours=8))) + timedelta(days=days)
    return patch("restaurant.services.allocation.database_now", return_value=instant)


class CompatibilityCloseoutTests(RestaurantTestCase):
    def test_staff_only_snapshot_in_compatibility_mode(self):
        self.assertEqual(self.client.get(PATH).status_code, 401)
        desk = self.signed_in("frontdesk@shuangfen.local")
        self.assertEqual(desk.get(PATH).json["ok"], True)
        kitchen = self.signed_in("kitchen@shuangfen.local")
        self.assertEqual(kitchen.get(PATH).status_code, 403)


@unittest.skipUnless(postgres.TEST_DSN, "requires disposable loopback PostgreSQL")
class ServiceCloseoutTests(unittest.TestCase):
    actor = postgres.PostgresBookingConsistencyTests.actor
    phone = staticmethod(postgres.PostgresBookingConsistencyTests.phone)
    send = staticmethod(postgres.PostgresBookingConsistencyTests.send)

    def setUp(self):
        postgres.PostgresBookingConsistencyTests.setUp(self)
        with psycopg.connect(self.dsn, autocommit=True) as db:
            for path in sorted((postgres.DB_SQL / "migrations").glob("*.sql")):
                if 2 <= int(path.name[:3]) <= 8:
                    db.execute(path.read_text(encoding="utf-8"))
            db.execute("""INSERT INTO staff(name,role,phone,email,password_hash)
                VALUES ('Supervisor','admin','13910000001','supervisor@example.test','unused')""")
        self.assertEqual(upgrade(self.dsn, 9, dry_run=True), ["009_service_closeouts.sql"])
        self.assertEqual(upgrade(self.dsn, 9), ["009_service_closeouts.sql"])
        self.assertEqual(upgrade(self.dsn, 9), [])
        self.desk = self.actor(staff=True)
        client = self.app.test_client()
        bind_test_session(client, staff_id=2)
        self.supervisor = client, csrf(client)

    def report(self, day=None):
        url = PATH + ("?business_date=" + day if day else "")
        response = self.desk[0].get(url)
        self.assertEqual(response.status_code, 200, response.get_data(as_text=True))
        return response.json["closeout"]

    def sign(self, actor, report, action="complete", reason=""):
        return self.send(actor, PATH + "/" + action, {"business_date": report["business_date"],
            "revision": report["revision"], "reason": reason})

    def create_work(self):
        with get_connection() as db:
            db.execute("""INSERT INTO dining_sessions(table_id,party_size,seated_at,arrived_at)
                VALUES(1,2,'2048-02-20 11:00+00','2048-02-20 11:00')""")
            db.execute("""INSERT INTO dining_sessions(table_id,party_size,status,arrived_at,closed_at)
                VALUES(2,2,'closed','2048-02-20 10:00','2048-02-20 11:00')""")
            db.execute("""INSERT INTO bookings(contact_name,phone_number,booking_date,time_slot,party_size,
                    table_id,checked_in_at)
                VALUES('Arrived','13911111111',?,'19:00-20:10',2,3,'2048-02-20 11:00+00'),
                      ('Future','13922222222','2048-02-21','19:00-20:10',2,3,NULL)""",(DAY,))
            db.execute("""INSERT INTO orders(visit_id,table_id) VALUES(1,1),(1,1)""")
            db.execute("""INSERT INTO orders(booking_id,order_type) VALUES(2,'preorder')""")
            db.execute("INSERT INTO dishes(dish_name,price) VALUES('Closing fixture',19)")
            db.execute("""INSERT INTO order_items(order_id,dish_id,quantity,unit_price,status)
                VALUES(1,1,1,19,'waiting'),(2,1,1,19,'served'),(3,1,1,19,'waiting')""")

    def test_upgrade_checkout_from_009_is_repeatable(self):
        with psycopg.connect(self.dsn, autocommit=True) as db:
            # The fresh schema also includes the table. Exercise the incremental DDL.
            db.execute("DROP TABLE checkout_bills")
        self.assertEqual(upgrade(self.dsn, 10, dry_run=True), ["010_checkout_bills.sql"])
        self.assertEqual(upgrade(self.dsn, 10), ["010_checkout_bills.sql"])
        self.assertEqual(upgrade(self.dsn, 10), [])

    def test_live_sources_and_handoff_followup(self):
        self.create_work()
        with local_clock(20, 29):
            first = self.report()
            self.assertFalse(first["show_reminder"])
        with local_clock(20, 30):
            preview = self.report()
            self.assertTrue(preview["show_reminder"])
            self.assertFalse(preview["can_sign"])
            self.assertEqual(self.sign(self.supervisor, preview, "handoff", "Review tomorrow").json["error"], "SERVICE_OPEN")
        with local_clock(21):
            report = self.report()
            self.assertTrue(report["can_sign"])
            self.assertEqual(sorted(item["kind"] for item in report["items"]), [
                "open_visit","uncleared_table","unfinished_order","unpaid_bill","waiting_reservation"])
            bill = next(item for item in report["items"] if item["kind"] == "unpaid_bill")
            self.assertEqual((bill["visit_id"], len(bill["orders"])), (1, 2))
            self.assertEqual(self.sign(self.desk, report).json["error"], "CLOSEOUT_PENDING")
            self.assertEqual(self.sign(self.desk, report, "handoff", "Reason").status_code, 403)
            self.assertEqual(self.actor()[0].get(PATH).status_code, 403)
            self.assertEqual(self.sign(self.supervisor, report, "handoff", "  ").status_code, 400)
            with get_connection() as db:
                db.execute("UPDATE orders SET version=version+1 WHERE order_id=2")
            self.assertEqual(self.sign(self.supervisor, report, "handoff", "Review").json["error"], "CLOSEOUT_CHANGED")
            report = self.report()
            for _ in range(2):
                result = self.sign(self.supervisor, report, "handoff", "Verify payment and table release")
                self.assertEqual(result.json["closeout"]["state"], "handed_over")
            with get_connection() as db:
                self.assertEqual(db.execute("SELECT count(*) FROM service_closeouts").fetchone()[0],1)
                self.assertIsNone(db.execute("SELECT clearance_processed_at FROM dining_sessions WHERE visit_id=2").fetchone()[0])
                self.assertEqual(db.execute("SELECT payment_status FROM orders WHERE order_id=1").fetchone()[0],"unpaid")
                late_order = db.execute("INSERT INTO orders(visit_id,table_id) VALUES(1,1) RETURNING order_id").fetchone()[0]
            self.assertEqual(self.report()["state"], "open")
            retry = self.sign(self.supervisor, report, "handoff", "Verify payment and table release")
            self.assertEqual((retry.status_code, retry.json["error"]), (409, "CLOSEOUT_CHANGED"))
            with get_connection() as db:
                db.execute("UPDATE orders SET status='cancelled' WHERE order_id=?", (late_order,))
            self.assertEqual(self.report()["state"], "handed_over")
        with local_clock(9, days=1):
            today = self.report()
            self.assertTrue(today["show_reminder"])
            self.assertFalse(today["can_sign"])
            self.assertEqual(today["carryovers"][0]["reason"], "Verify payment and table release")
            self.assertEqual(today["carryovers"][0]["actor"], "supervisor@example.test")
            # Simulate completion by the ordinary authorized workflows, leaving history intact.
            with get_connection() as db:
                db.execute("UPDATE order_items SET status='served' WHERE order_id=1")
                db.execute("UPDATE orders SET payment_status='paid' WHERE visit_id=1")
                db.execute("""UPDATE dining_sessions SET status='closed',clearance_processed_at='2048-02-21 01:00+00'""")
                db.execute("UPDATE bookings SET status='cancelled' WHERE booking_id=1")
            previous = self.report(DAY)
            self.assertEqual(previous["items"], [])
            self.assertEqual(self.sign(self.desk, previous).json["closeout"]["state"], "complete")
            self.assertEqual(self.report()["carryovers"], [])
            with get_connection() as db:
                decisions = db.execute("SELECT state,reviewed_items FROM service_closeouts ORDER BY sequence").fetchall()
            self.assertEqual([row["state"] for row in decisions], ["handed_over","complete"])
            self.assertIn("waiting_reservation",decisions[0]["reviewed_items"])

    def test_unreviewed_old_work_and_concurrent_signoff(self):
        with local_clock(21):
            empty = self.report()
            second = self.actor(staff=True)
            with ThreadPoolExecutor(max_workers=2) as workers:
                responses = list(workers.map(lambda actor: self.sign(actor, empty), (self.desk, second)))
            self.assertTrue(all(response.status_code == 200 for response in responses))
            self.create_work()
            self.assertEqual(self.report()["state"], "open")
            retry = self.sign(self.desk, empty)
            self.assertEqual((retry.status_code, retry.json["error"]), (409, "CLOSEOUT_CHANGED"))
        with local_clock(8, days=1):
            self.assertEqual(self.report()["carryovers"][0]["state"], "open")
            self.assertEqual(self.report(DAY)["items"][0]["business_date"], DAY)
            with get_connection() as db:
                self.assertEqual(db.execute("SELECT count(*) FROM service_closeouts").fetchone()[0],1)
