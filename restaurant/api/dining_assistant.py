"""Optional, read-only interpretation of a dining request using the Responses API."""
from collections import deque
from datetime import date, time
import json
import os
import re
import threading
from time import monotonic
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from flask import Blueprint, jsonify, request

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
    zero one two three four five six seven eight nine ten eleven twelve fifteen twenty
    thirty forty fifty sixty seventy eighty ninety hundred half quarter pair couple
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


def _scnet_keys():
    return [(model, os.environ[name]) for name, model in _scnet_pairs if os.environ.get(name)]


def _scnet_plan(pairs, instructions, user_input):
    schema = json.dumps(_properties, ensure_ascii=False)
    for model, key in pairs:
        with _budget_lock:
            if monotonic() < _quota_retry_at.get(model, 0):
                continue
        body = {
            "model": model, "stream": False, "max_tokens": 320,
            "messages": [
                {"role": "system", "content": instructions + " Return exactly one JSON object. Field definitions: " + schema},
                {"role": "user", "content": user_input},
            ],
        }
        outgoing = Request("https://api.scnet.cn/api/llm/v1/chat/completions", data=json.dumps(body).encode(),
                           headers={"Authorization": "Bearer " + key, "Content-Type": "application/json"})
        try:
            with urlopen(outgoing, timeout=4) as response:
                reply = json.loads(response.read(32768))["choices"][0]
            if reply.get("finish_reason") != "stop":
                return None
            return _validated(json.loads(reply["message"]["content"]))
        except HTTPError as error:
            with error:
                exhausted = error.code == 402 or (error.code == 429 and
                    b"allocated quota exceeded" in error.read(8192).lower())
            if not exhausted:
                return None
            with _budget_lock:
                _quota_retry_at[model] = monotonic() + 300
        except (OSError, ValueError, AttributeError, IndexError, KeyError, TypeError):
            return None
    return None


def interpret(message, today):
    pairs = _scnet_keys()
    key = os.environ.get("USURPERS_AI_API_KEY")
    words = dining_words(message)
    if not (pairs or key) or not words or not _has_capacity():
        return None
    body = {
        "model": os.environ.get("USURPERS_AI_MODEL") or "gpt-4o-mini",
        "store": False,
        "max_output_tokens": 230,
        "instructions": (
            "Interpret only the supplied dining vocabulary, in its original order. "
            "Extract an explicit total budget in CNY, head count, 24-hour arrival time "
            "and local ISO date relative to the supplied restaurant date. Leave unknowns null. "
            "Use restricted for exclusions and dietary requirements. Use help for unsupported "
            "requests or ambiguity. Never invent a budget, time, table or party size."
        ),
        "input": json.dumps({"restaurant_date": today, "dining_words": words}, ensure_ascii=False),
        "text": {"format": {"type": "json_schema", "name": "dining_intent", "strict": True,
                            "schema": {"type": "object", "properties": _properties,
                                       "required": list(_properties), "additionalProperties": False}}},
    }
    if pairs:
        return _scnet_plan(pairs, body["instructions"], body["input"])
    outgoing = Request("https://api.openai.com/v1/responses", data=json.dumps(body).encode(),
                       headers={"Authorization": "Bearer " + key, "Content-Type": "application/json"})
    try:
        with urlopen(outgoing, timeout=4) as response:
            envelope = json.loads(response.read(32768))
        if envelope.get("status") != "completed":
            return None
        for item in envelope.get("output", []):
            for part in item.get("content", []):
                if part.get("type") == "output_text":
                    return _validated(json.loads(part["text"]))
    except (OSError, URLError, ValueError, AttributeError, KeyError, TypeError):
        return None
    return None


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
    return jsonify(ok=True, enabled=bool(_scnet_keys() or os.environ.get("USURPERS_AI_API_KEY")), plan=interpret(message, today))
