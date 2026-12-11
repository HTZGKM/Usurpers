from backend_test_helpers import RestaurantTestCase
from restaurant.services import menu_service


class MenuCheckTests(RestaurantTestCase):
    def test_current_price_availability_and_customer_identity(self):
        dish = menu_service.get_available_items()[0]
        url = f"/menu/{dish['dish_id']}/check"
        self.assertEqual(self.client.get(url).status_code, 401)
        client = self.signed_in("13900000002")
        menu_service.update_price(dish["dish_id"], "43.50")
        response = client.get(url)
        self.assertTrue(response.cache_control.no_store)
        self.assertEqual(response.json["username"], "13900000002")
        self.assertEqual(float(response.json["price"]), 43.5)
        menu_service.mark_sold_out(dish["dish_id"])
        self.assertIsNone(client.get(url).json["price"])
        menu_service.archive_item(dish["dish_id"])
        self.assertIsNone(client.get(url).json["price"])
