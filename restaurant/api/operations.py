from flask import Blueprint, g, jsonify, request

from restaurant.forms import ActionForm
from restaurant.route_utils import require_api_role, validated_data
from restaurant.services import allocation, closeout
from restaurant.services.queue_manager import QueueManager


operations_bp = Blueprint("operations", __name__, url_prefix="/operations")


@operations_bp.get("/closeout")
def closing_check():
    denied = require_api_role("frontdesk", "admin")
    if denied is not None:
        return denied
    return jsonify(ok=True, closeout=closeout.read(request.args.get("business_date")))


@operations_bp.post("/closeout/complete", defaults={"action": "complete"})
@operations_bp.post("/closeout/handoff", defaults={"action": "handoff"})
def sign_closing_check(action):
    roles = ("admin",) if action == "handoff" else ("frontdesk", "admin")
    denied = require_api_role(*roles)
    if denied is not None:
        return denied
    validated_data(ActionForm)
    snapshot = closeout.sign(request.form.get("business_date"), request.form.get("revision"),
                             action, request.form.get("reason"), g.account)
    return jsonify(ok=True, closeout=snapshot)


@operations_bp.post("/refresh")
def refresh():
    denied = require_api_role("customer", "frontdesk", "kitchen", "admin")
    if denied is not None:
        return denied
    validated_data(ActionForm)
    role = g.account["role"]
    if role == "customer":
        allocation.advance_customer_deadlines(g.account["username"])
    elif role == "frontdesk":
        if allocation.enabled():
            allocation.advance_service()
        else:
            QueueManager.expire_called()
    else:
        QueueManager.enqueue_due_preorders()
    return jsonify(ok=True)
