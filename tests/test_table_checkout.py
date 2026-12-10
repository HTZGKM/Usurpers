"""Both payment channels compete for the same immutable set of orders."""
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

from backend_test_helpers import RestaurantTestCase, write
from restaurant.db.database import get_connection
from restaurant.services import checkout, order_service
from restaurant.services.common import ServiceError


class TableCheckoutTests(RestaurantTestCase):
    owner = "13900000002"
    other = "13900000003"

    def setUp(self):
        super().setUp()
        with get_connection() as db:
            db.execute("UPDATE order_items SET status='served' WHERE order_id=9001")
            db.execute("UPDATE orders SET status='completed' WHERE order_id=9001")
        self.fields = dict(order_ids="9001", total_cents=5600, idempotency_key="test-quote")

    def test_reminder_is_not_a_sale_and_late_dishes_are_a_separate_bill(self):
        desk = self.signed_in("frontdesk@shuangfen.local")
        guest = self.signed_in(self.owner)
        other = self.signed_in(self.other)
        url = "/visits/1/checkout"
        first = write(desk, url, self.fields).json["bill"]
        key = first["bill_id"]
        self.assertEqual(write(desk, url, self.fields).json["bill"]["bill_id"], key)
        self.assertEqual(write(guest, url, self.fields).json["bill"]["bill_id"], key)
        self.assertEqual(write(other, url, self.fields).status_code, 404)
        self.assertEqual(other.get("/checkout/inbox").json["bills"], [])
        self.assertEqual(desk.get("/checkout/inbox").status_code, 403)
        self.assertTrue(guest.get("/checkout/inbox").json["bills"][0]["requested"])
        take = f"/checkout/{key}/take"
        self.assertEqual(write(guest, take).status_code, 404)
        self.assertEqual(order_service.get_order(9001)["payment_status"], "unpaid")

        later = order_service.create_dine_in_order(1, [dict(dish_id=1, quantity=1)], self.owner)["order_id"]
        quote = checkout.get_visit_bill(1)
        self.assertTrue(quote["later_orders"] and quote["can_pay"])
        self.assertEqual(quote["order_ids"], [9001])
        self.assertEqual(quote["total_cents"], 5600)
        payment = dict(self.fields, bill_id=key)
        self.assertEqual(write(guest, "/visits/1/pay", payment).json["payment"]["channel"], "website")
        self.assertTrue(write(guest, "/visits/1/pay", payment).json["payment"]["already_paid"])
        self.assertEqual(write(desk, "/visits/1/pay", payment).status_code, 409)
        self.assertEqual(write(desk, url, self.fields).status_code, 409)
        self.assertEqual(checkout.get_visit_bill(1)["order_ids"], [later])
        self.assertFalse(checkout.get_visit_bill(1)["can_pay"])
        self.assertEqual(order_service.get_order(later)["payment_status"], "unpaid")
        self.assertEqual(write(other, take).status_code, 404)
        self.assertFalse(checkout.inbox(self.owner)["stub"])
        self.assertEqual(checkout.inbox(self.owner)["bills"][0]["items"], first["items"])
        for _ in range(2):
            self.assertEqual(write(guest, take).status_code, 200)
        self.assertEqual(checkout.inbox(self.owner), dict(stub=True, bills=[]))
        self.assertEqual(checkout.inbox(self.other), dict(stub=False, bills=[]))
        with get_connection() as db:
            db.execute("UPDATE order_items SET status='served' WHERE order_id=?", (later,))
        next_bill = checkout.start_checkout(1, self.owner, [later], 3800)
        self.assertNotEqual(next_bill["bill_id"], key)
        self.assertTrue(next_bill["stub"])
        self.assertEqual(write(desk, "/visits/1/pay", payment).status_code, 409)
        self.assertEqual(order_service.get_order(later)["payment_status"], "unpaid")

    def test_simultaneous_desk_and_website_commit_once(self):
        bill = checkout.start_checkout(1, self.owner, [9001], 5600)
        gate = Barrier(4)
        with get_connection() as db:
            before = db.execute("SELECT version FROM orders WHERE order_id=9001").fetchone()[0]

        def pay(index):
            gate.wait()
            try:
                return checkout.pay_visit(1, self.owner if index % 2 else None, [9001], 5600,
                                          request_key=str(index), actor=str(index), bill_id=bill["bill_id"])
            except ServiceError as error:
                self.assertEqual(error.code, "BILL_CHANGED")
                return None

        with ThreadPoolExecutor(max_workers=4) as workers:
            winners = list(filter(None, workers.map(pay, range(4))))
        self.assertEqual(len(winners), 1)
        with get_connection() as db:
            self.assertEqual(db.execute("SELECT COUNT(*) FROM checkout_bills WHERE paid_at IS NOT NULL").fetchone()[0], 1)
            self.assertEqual(db.execute("SELECT version FROM orders WHERE order_id=9001").fetchone()[0], before+1)
            total = db.execute("""SELECT SUM(i.total_price) FROM orders o JOIN order_items i USING(order_id)
                WHERE visit_id=1 AND payment_status='paid' AND i.status<>'cancelled'""").fetchone()[0]
            self.assertEqual(total, 56)

    def test_stale_quote_and_anonymous_table(self):
        with get_connection() as db:
            db.execute("UPDATE dining_sessions SET customer_phone=NULL WHERE visit_id=1")
        self.assertFalse(checkout.get_visit_bill(1)["web_available"])
        with self.assertRaises(ServiceError):
            checkout.start_checkout(1, None, [9001], 5600)
        with self.assertRaises(ServiceError):
            checkout.pay_visit(1, None, [9001], 5500)
        self.assertEqual(checkout.pay_visit(1, None, [9001], 5600)["channel"], "counter")
        self.assertFalse(checkout.inbox(self.owner)["bills"])
