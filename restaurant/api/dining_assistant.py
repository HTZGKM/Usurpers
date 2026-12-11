"""Optional, read-only interpretation of a dining request using the Responses API."""
from collections import deque
from datetime import date, time
from http.client import HTTPSConnection, HTTPException
import json
import os
import re
import threading
from time import monotonic
from urllib.error import HTTPError
from urllib.request import HTTPSHandler, HTTPRedirectHandler, Request, build_opener, urlopen

from flask import Blueprint, g, has_request_context, jsonify, request

from restaurant.forms import ActionForm
from restaurant.route_utils import require_api_role, validated_data


assistant_bp = Blueprint("dining_assistant", __name__)
_recent = deque()
_budget_lock = threading.Lock()
_preferences = ["mixed", "burger", "pizza", "drinks", "sides", "restricted"]
_topics = ["about", "location", "journal", "delivery", "payment", "queue", "account", "hours", "allergy", "menu", "reservations"]
_properties = {
    "intent": {"type": "string", "enum": ["booking", "meal", "info", "help"]},
    "date": {"type": ["string", "null"]},
    "time": {"type": ["string", "null"]},
    "guests": {"type": ["integer", "null"]},
    "budget": {"type": ["number", "null"]},
    "preference": {"enum": _preferences + [None], "type": ["string", "null"]},
    "topic": {"enum": _topics + [None], "type": ["string", "null"]},
}

# Project only dining vocabulary. Identity fields, arbitrary prose, links, and
# chat history are never passed on to the provider, even on a direct POST.
_vocabulary = set("""
    a an at on of for with to by and or about around between next this coming after
    last before in within under over less than most per each total party budget about
    zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen
    fifteen sixteen seventeen eighteen nineteen twenty thirty forty fifty sixty seventy
    eighty ninety hundred thousand half quarter pair couple
    me us friends friend people persons person guest guests adults children child diners
    arrive arriving arrival book booking reserve reservation reservations table booth
    seat seats seating window lunch dinner breakfast late early tonight today tomorrow
    monday tuesday wednesday thursday friday saturday sunday week weekend afternoon noon
    evening night morning pm am oclock yuan rmb cny spend spending afford feed recommend
    eat food meal menu burger burgers pizza pizzas sides drinks vegetarian vegan halal
    allergy allergies gluten free pork beef chicken cheese no without avoid ingredients
    open hours close delivery takeaway queue waitlist pay payment receipt bill recovery
    password forgot account sign in how where when can get would like want need
    address location kitchen journal restaurant double portion about
""".split())
_tokens = re.compile(
    r"[a-z]+|\d{1,4}(?!\d)|[¥￥:.-]|"
    r"后天|明天|今天|下周|星期|周末|周|下午|晚上|中午|早上|点半|人均|预算|少于|不超过|"
    r"订座|订位|预订|预约|到店|就餐|靠窗|座位|餐桌|用餐|晚餐|午餐|推荐|菜单|"
    r"披萨|比萨|汉堡|小食|饮料|不吃|不要|过敏|素食|清真|排队|外卖|支付|营业|"
    r"[零一二两三四五六七八九十百千万日天年月号点时分半元块位人名]"
)


def dining_words(message):
    if re.search(r"@|https?://|\d(?:[ ()+.-]*\d){8,}|密码|验证码|邮箱|手机号", message, re.I):
        return ""
    words = []
    for token in _tokens.findall(message.lower()):
        if not token.isascii() or not token.isalpha() or token in _vocabulary:
            words.append(token)
    return " ".join(words) if any(word.isalpha() for word in words) else ""


def _has_capacity():
    with _budget_lock:
        now = monotonic()
        while _recent and now - _recent[0] >= 60:
            _recent.popleft()
        if len(_recent) >= 12:
            return False
        _recent.append(now)
        return True


def _validated(plan):
    if not isinstance(plan, dict) or plan.get("intent") not in _properties["intent"]["enum"]:
        return None
    result = {"intent": plan["intent"]}
    for key, choices in (("topic", _topics), ("preference", _preferences)):
        if plan.get(key) in choices:
            result[key] = plan[key]
    for key, bound in (("guests", 99), ("budget", 100000)):
        value = plan.get(key)
        if type(value) in (int, float) and 0 < value <= bound and (key == "budget" or type(value) is int):
            result[key] = value
    try:
        if plan.get("date"):
            result["date"] = date.fromisoformat(plan["date"]).isoformat()
        if plan.get("time"):
            result["time"] = time.fromisoformat(plan["time"]).strftime("%H:%M")
    except (TypeError, ValueError):
        return None
    return result


_scnet_pairs = (
    ("USURPERS_SCNET_GLM_KEY", "GLM-5.3-Flash"),
    ("USURPERS_SCNET_DEEPSEEK_KEY", "DeepSeek-V4.1-Flash-1017-Event"),
)
_quota_retry_at = {}
_provider_timeout = 16


def _outcome(status, plan=None):
    # Only fixed categories leave this process. Provider error bodies may
    # include request text or credentials and must not be echoed or logged.
    if has_request_context():
        g.dining_model_status = status
    return plan


def _http_status(code):
    return {400: "request_rejected", 401: "credentials", 403: "forbidden",
            404: "model_or_endpoint_missing", 408: "timeout",
            429: "rate_limited"}.get(code, "upstream_error")


def _transport_status(error):
    return "timeout" if isinstance(getattr(error, "reason", error), TimeoutError) else "connection"


def _scnet_keys():
    return [(model, os.environ[name]) for name, model in _scnet_pairs if os.environ.get(name)]


class _NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def _scnet_open(outgoing, *, timeout, attempt):
    deadline = monotonic() + timeout
    attempt["stage"] = "connect"

    def time_left():
        left = deadline - monotonic()
        if left <= 0:
            raise TimeoutError()
        return left

    class TimedConnection(HTTPSConnection):
        def connect(self):
            super().connect()
            attempt["stage"] = "send"
            self.sock.settimeout(time_left())

        def getresponse(self):
            attempt["stage"] = "response_headers"
            sock = self.sock
            sock.settimeout(time_left())
            response = super().getresponse()
            if sock.fileno() >= 0:
                sock.settimeout(time_left())
            return response

    class Handler(HTTPSHandler):
        def https_open(self, req):
            return self.do_open(TimedConnection, req)

    return build_opener(Handler(), _NoRedirect()).open(outgoing, timeout=min(7, timeout))


def _scnet_plan(pairs, instructions, user_input):
    schema = json.dumps(_properties, ensure_ascii=False)
    with _budget_lock:
        available = [(model, key) for model, key in pairs if monotonic() >= _quota_retry_at.get(model, 0)]
    attempts = []
    if has_request_context():
        g.dining_model_attempts = attempts
    status = "quota"
    for index, (model, key) in enumerate(available):
        timeout = 12 if index == 0 and len(available) > 1 else 22
        attempt = {"model": model, "stage": "connect"}
        attempts.append(attempt)
        started = monotonic()
        body = {
            "model": model, "stream": False, "max_tokens": 1024,
            "response_format": {"type": "json_object"},
            "messages": [
                {"role": "system", "content": instructions + " Return exactly one JSON object. Field definitions: " + schema},
                {"role": "user", "content": user_input},
            ],
        }
        if model.startswith("DeepSeek-V4"):
            body["enable_thinking"] = False
        outgoing = Request("https://api.scnet.cn/api/llm/v1/chat/completions", data=json.dumps(body).encode(),
                           headers={"Authorization": "Bearer " + key, "Content-Type": "application/json"})
        try:
            with _scnet_open(outgoing, timeout=timeout, attempt=attempt) as response:
                attempt["stage"] = "response_body"
                reply = json.loads(response.read(32768))["choices"][0]
            attempt["stage"] = "decode"
            if reply.get("finish_reason") != "stop":
                status = "output_limit" if reply.get("finish_reason") == "length" else "incomplete"
                return _outcome(status)
            plan = _validated(json.loads(reply["message"]["content"]))
            status = "ok" if plan else "invalid_output"
            return _outcome(status, plan)
        except HTTPError as error:
            attempt["stage"] = "http"
            attempt["http_status"] = error.code
            with error:
                exhausted = error.code == 402 or (error.code == 429 and
                    b"allocated quota exceeded" in error.read(8192).lower())
            status = "quota" if exhausted else _http_status(error.code)
            if exhausted:
                with _budget_lock:
                    _quota_retry_at[model] = monotonic() + 300
            elif error.code != 408 and not 500 <= error.code < 600:
                return _outcome(status)
        except (OSError, HTTPException) as error:
            status = _transport_status(error)
        except (ValueError, AttributeError, IndexError, KeyError, TypeError):
            status = "invalid_output"
            return _outcome(status)
        finally:
            attempt.update(status=status, elapsed_ms=round((monotonic()-started)*1000))
    return _outcome(status)


def interpret(message, today, active_intent=None):
    pairs = _scnet_keys()
    key = os.environ.get("USURPERS_AI_API_KEY")
    words = dining_words(message)
    if not (pairs or key):
        return _outcome("disabled")
    if not words:
        return _outcome("local_only")
    if not _has_capacity():
        return _outcome("busy")
    body = {
        "model": os.environ.get("USURPERS_AI_MODEL") or "gpt-4o-mini",
        "store": False,
        "max_output_tokens": 230,
        "instructions": (
            "Interpret only the supplied dining vocabulary, in its original order. "
            "Requests for dishes, recommendations or spending on food are meal intent. "
            "Head count alone is not evidence of a booking. Interpret spelled-out cardinal numbers "
            "and distinguish a stated total from a per-person allowance. "
            "Use a supplied active intent for short follow-ups; change to booking only when the guest "
            "asks for seating or a reservation. Extract an explicit total budget in CNY, head count, 24-hour arrival time "
            "and local ISO date relative to the supplied restaurant date. Leave unknowns null. "
            "Use restricted for exclusions and dietary requirements. Use help for unsupported "
            "requests or ambiguity. Never invent a budget, time, table or party size."
        ),
        "input": json.dumps({"restaurant_date": today, "dining_words": words,
                             "active_intent": active_intent if active_intent in ("meal", "booking") else None}, ensure_ascii=False),
        "text": {"format": {"type": "json_schema", "name": "dining_intent", "strict": True,
                            "schema": {"type": "object", "properties": _properties,
                                       "required": list(_properties), "additionalProperties": False}}},
    }
    if pairs:
        return _scnet_plan(pairs, body["instructions"], body["input"])
    outgoing = Request("https://api.openai.com/v1/responses", data=json.dumps(body).encode(),
                       headers={"Authorization": "Bearer " + key, "Content-Type": "application/json"})
    try:
        with urlopen(outgoing, timeout=_provider_timeout) as response:
            envelope = json.loads(response.read(32768))
        if envelope.get("status") != "completed":
            return _outcome("incomplete")
        for item in envelope.get("output", []):
            for part in item.get("content", []):
                if part.get("type") == "output_text":
                    plan = _validated(json.loads(part["text"]))
                    return _outcome("ok" if plan else "invalid_output", plan)
    except HTTPError as error:
        with error:
            return _outcome(_http_status(error.code))
    except OSError as error:
        return _outcome(_transport_status(error))
    except (ValueError, AttributeError, KeyError, TypeError):
        return _outcome("invalid_output")
    return _outcome("incomplete")


@assistant_bp.post("/assistant/interpret")
def assistant_interpret():
    denied = require_api_role("customer")
    if denied is not None:
        return denied
    if request.content_length and request.content_length > 4096:
        return jsonify(ok=False), 413
    validated_data(ActionForm)
    message = request.form.get("message", "").strip()
    try:
        today = date.fromisoformat(request.form.get("today", "")).isoformat()
    except ValueError:
        return jsonify(ok=False), 400
    if not 1 <= len(message) <= 360:
        return jsonify(ok=False), 400
    plan = interpret(message, today, request.form.get("active_intent"))
    response = dict(ok=True, enabled=bool(_scnet_keys() or os.environ.get("USURPERS_AI_API_KEY")),
                    plan=plan, provider_status=g.get("dining_model_status"))
    if g.get("dining_model_attempts"):
        response["provider_attempts"] = g.dining_model_attempts
    return jsonify(response)
