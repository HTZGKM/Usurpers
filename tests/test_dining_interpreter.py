import json
from io import BytesIO
from unittest import TestCase
from unittest.mock import patch

from flask import Flask
from flask_wtf.csrf import generate_csrf

from restaurant.api import dining_assistant as api


class InterpreterTests(TestCase):
    def setUp(self):
        self.app = Flask(__name__)
        self.app.config.update(SECRET_KEY="test-restaurant")
        self.app.register_blueprint(api.assistant_bp)
        self.app.add_url_rule("/token", view_func=generate_csrf)
        self.client = self.app.test_client()

    @patch("restaurant.services.session_service.session_account", side_effect=lambda token: {"role":"customer", "is_active":True})
    def test_free_fallback_and_csrf(self, _account):
        payload = dict(message="book a table tomorrow", today="2026-12-11")
        from restaurant.route_utils import FormValidationError
        self.app.register_error_handler(FormValidationError, lambda exc: (exc.as_dict(), 400))
        self.assertEqual(self.client.post("/assistant/interpret", data=payload).status_code, 400)
        payload["csrf_token"] = self.client.get("/token").text
        with patch.dict("os.environ", {"USURPERS_AI_API_KEY": ""}), patch.object(api, "urlopen") as network:
            response = self.client.post("/assistant/interpret", data=payload)
        self.assertEqual(response.json, {"ok": True, "enabled": False, "plan": None, "provider_status":"disabled"})
        network.assert_not_called()

    def test_guest_and_staff_cannot_invoke_provider(self):
        payload = dict(message="tomorrow dinner", today="2026-12-11", csrf_token=self.client.get("/token").text)
        with patch.dict("os.environ", {"USURPERS_AI_API_KEY":"test-key"}), patch.object(api, "interpret") as interpreter:
            self.assertEqual(self.client.post("/assistant/interpret",data=payload).status_code,401)
            for role in ("frontdesk","admin","kitchen"):
                with patch("restaurant.services.session_service.session_account", return_value={"role":role,"is_active":True}):
                    self.assertEqual(self.client.post("/assistant/interpret",data=payload).status_code,403)
            interpreter.assert_not_called()
            with patch("restaurant.services.session_service.session_account", return_value={"role":"customer","is_active":True}):
                interpreter.return_value = {"intent":"booking"}
                self.assertEqual(self.client.post("/assistant/interpret",data=payload).json["plan"],{"intent":"booking"})
            interpreter.assert_called_once_with("tomorrow dinner","2026-12-11",None)

    def test_projected_request_and_structured_response(self):
        model = {"intent":"booking", "guests":2, "date":"2026-12-12", "time":"18:30"}
        envelope = {"status":"completed","output":[{"content":[{"type":"output_text","text":json.dumps(model)}]}]}
        with patch.dict("os.environ", {"USURPERS_AI_API_KEY": "test-key"}), patch.object(api, "_has_capacity", return_value=True), patch.object(api, "urlopen", return_value=BytesIO(json.dumps(envelope).encode())) as network:
            self.assertEqual(api.interpret("Book tomorrow for Lydia and two guests", "2026-12-11","booking"),model)
        outgoing = network.call_args.args[0]
        data = json.loads(outgoing.data)
        self.assertEqual(outgoing.full_url, "https://api.openai.com/v1/responses")
        self.assertNotIn("lydia", data["input"].lower())
        self.assertIn("two guests", data["input"].lower())
        self.assertEqual(json.loads(data["input"])["active_intent"],"booking")
        self.assertIs(data["store"], False)

    def test_sensitive_messages_and_unknown_fields(self):
        for text in ("call 12345678901 tomorrow", "my email is personal@example.com"):
            self.assertEqual(api.dining_words(text), "")
        self.assertIsNone(api._validated({"intent":"charge"}))
        self.assertIsNone(api._validated({"intent":"booking","date":"not-a-date"}))
        self.assertEqual(api._validated({"intent":"meal","budget":-1,"sql":"text"}),{"intent":"meal"})

    def test_timeout_incomplete_result_and_throttling_fall_back(self):
        with patch.dict("os.environ", {"USURPERS_AI_API_KEY": "test-key"}), patch.object(api, "_has_capacity", return_value=True):
            with patch.object(api, "urlopen", side_effect=TimeoutError):
                self.assertIsNone(api.interpret("book a table", "2026-12-11"))
            with patch.object(api, "urlopen", return_value=BytesIO(b'{"status":"incomplete"}')):
                self.assertIsNone(api.interpret("book a table", "2026-12-11"))
        with patch.dict("os.environ", {"USURPERS_AI_API_KEY": "test-key"}), patch.object(api, "_has_capacity", return_value=False), patch.object(api, "urlopen") as network:
            self.assertIsNone(api.interpret("book a table", "2026-12-11"))
        network.assert_not_called()

    def test_scnet_respects_quota_cooldown_and_stops_on_generic_rate_limit(self):
        from urllib.error import HTTPError
        keys = {"USURPERS_SCNET_GLM_KEY":"glm-test", "USURPERS_SCNET_DEEPSEEK_KEY":"deep-test"}
        def success():
            return BytesIO(json.dumps({"choices":[{"finish_reason":"stop","message":{"content":'{"intent":"booking"}'}}]}).encode())
        for code, detail, should_switch in ((402,b"",True),(429,b'{"message":"Allocated Quota Exceeded"}',True),
                                            (429,b"rate limited",False),(401,b"",False)):
            with self.subTest(code=code,detail=detail), patch.dict("os.environ",keys,clear=True), patch.dict(api._quota_retry_at,clear=True), patch.object(api,"_has_capacity",return_value=True):
                failure = HTTPError("https://api.scnet.cn",code,"test",{},BytesIO(detail))
                with patch.object(api,"_scnet_open",side_effect=[failure,success(),success()]) as network:
                    result = api.interpret("book a table","2026-12-11")
                    first = network.call_args_list[0].args[0]
                    self.assertEqual(first.get_header("Authorization"),"Bearer glm-test")
                    self.assertEqual(json.loads(first.data)["model"],"GLM-5.3-Flash")
                    self.assertEqual(json.loads(first.data)["response_format"],{"type":"json_object"})
                    self.assertNotIn("enable_thinking",json.loads(first.data))
                    self.assertGreater(network.call_args_list[0].kwargs["timeout"],4)
                    if should_switch:
                        self.assertEqual(result,{"intent":"booking"})
                        self.assertEqual(api.interpret("book tomorrow","2026-12-11"),result)
                        for call in network.call_args_list[1:]:
                            self.assertEqual(call.args[0].get_header("Authorization"),"Bearer deep-test")
                            self.assertEqual(json.loads(call.args[0].data)["model"],"DeepSeek-V4.1-Flash-1017-Event")
                            self.assertIs(json.loads(call.args[0].data)["enable_thinking"],False)
                        self.assertEqual(network.call_count,3)
                    else:
                        self.assertIsNone(result)
                        self.assertEqual(network.call_count,1)

    def test_customer_receives_only_fixed_diagnostic_for_upstream_failures(self):
        from urllib.error import HTTPError, URLError
        payload = dict(message="table tomorrow", today="2026-12-11", csrf_token=self.client.get("/token").text)
        def reply(choice):
            return BytesIO(json.dumps({"choices":[choice]}).encode())
        cases = [
            (TimeoutError(), "timeout"),
            (URLError(TimeoutError()), "timeout"),
            (URLError("private network details"), "connection"),
            (HTTPError("https://api.scnet.cn", 401, "private text", {}, BytesIO(b"private-body")), "credentials"),
            (reply({"finish_reason":"length","message":{"content":""}}), "output_limit"),
            (reply({"finish_reason":"stop","message":{"content":"not JSON"}}), "invalid_output"),
            (reply({"finish_reason":"stop","message":{"content":'{"intent":"booking"}'}}), "ok"),
        ]
        for upstream, status in cases:
            with self.subTest(status=status), patch.dict("os.environ",{"USURPERS_SCNET_GLM_KEY":"private-key"},clear=True), patch.dict(api._quota_retry_at,clear=True), patch.object(api,"_has_capacity",return_value=True), patch("restaurant.services.session_service.session_account",return_value={"role":"customer","is_active":True}), patch.object(api,"_scnet_open",side_effect=[upstream]) as call:
                response = self.client.post("/assistant/interpret",data=payload)
                self.assertEqual(response.json["provider_status"],status)
                self.assertEqual(response.json["plan"],{"intent":"booking"} if status=="ok" else None)
                self.assertNotIn("private",response.text)
                self.assertEqual(call.call_count,1)

    def test_backup_has_its_own_timeout_and_reports_actual_attempts(self):
        from urllib.error import HTTPError
        payload = dict(message="book dinner", today="2026-12-11", csrf_token=self.client.get("/token").text)
        keys = {"USURPERS_SCNET_GLM_KEY":"private-glm", "USURPERS_SCNET_DEEPSEEK_KEY":"private-deep"}
        for first_stage, failure, status in [
            ("connect", OSError("private"), "connection"),
            ("response_headers", TimeoutError(), "timeout"),
            ("http", HTTPError("https://api.scnet.cn", 503, "", {}, BytesIO()), "upstream_error"),
        ]:
            def upstream(req, *, timeout, attempt):
                if attempt["model"] == api._scnet_pairs[0][1]:
                    self.assertEqual(timeout,12)
                    attempt["stage"] = first_stage
                    raise failure
                self.assertEqual(timeout,22)
                return BytesIO(b'{"choices":[{"finish_reason":"stop","message":{"content":"{\\"intent\\":\\"meal\\",\\"guests\\":2}"}}]}')
            with self.subTest(first_stage=first_stage), patch.dict("os.environ",keys,clear=True), patch.dict(api._quota_retry_at,clear=True), patch.object(api,"_has_capacity",return_value=True), patch("restaurant.services.session_service.session_account",return_value={"role":"customer","is_active":True}), patch.object(api,"_scnet_open",side_effect=upstream) as network:
                response = self.client.post("/assistant/interpret",data=payload)
                self.assertEqual(network.call_count,2)
                self.assertEqual(response.json["plan"],{"intent":"meal","guests":2})
                self.assertEqual(response.json["provider_status"],"ok")
                first, second = response.json["provider_attempts"]
                self.assertEqual((first["model"],first["stage"],first["status"]),(api._scnet_pairs[0][1],first_stage,status))
                self.assertEqual((second["model"],second["stage"],second["status"]),(api._scnet_pairs[1][1],"decode","ok"))
                self.assertNotIn("private",response.text)

    def test_only_configured_backup_gets_full_budget(self):
        with patch.dict("os.environ", {"USURPERS_SCNET_DEEPSEEK_KEY":"private-deep"},clear=True), patch.dict(api._quota_retry_at,clear=True), patch.object(api,"_has_capacity",return_value=True), patch.object(api,"_scnet_open",side_effect=TimeoutError) as network:
            self.assertIsNone(api.interpret("book dinner","2026-12-11"))
            network.assert_called_once()
            call = network.call_args
            self.assertEqual(call.kwargs["timeout"],22)
            self.assertEqual(call.kwargs["attempt"]["model"],"DeepSeek-V4.1-Flash-1017-Event")
            self.assertEqual(call.args[0].get_header("Authorization"),"Bearer private-deep")
            self.assertIs(json.loads(call.args[0].data)["enable_thinking"],False)

    @patch.dict("os.environ", {"NO_PROXY":"*"})
    def test_https_transport_tracks_socket_and_response_headers(self):
        import socket
        outgoing = api.Request("https://api.scnet.cn/api/llm/v1/chat/completions", data=b"{}")
        with patch.object(api.HTTPSConnection,"connect",side_effect=TimeoutError):
            attempt = {}
            with self.assertRaises(OSError):
                api._scnet_open(outgoing,timeout=1,attempt=attempt)
            self.assertEqual(attempt["stage"],"connect")
        for stall in (True,False):
            client, server = socket.socketpair()
            with client, server, patch.object(api.HTTPSConnection,"connect",lambda conn: setattr(conn,"sock",client)):
                attempt = {}
                if stall:
                    with self.assertRaises(TimeoutError):
                        api._scnet_open(outgoing,timeout=0.1,attempt=attempt)
                else:
                    server.sendall(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}")
                    with api._scnet_open(outgoing,timeout=1,attempt=attempt) as response:
                        self.assertEqual(response.read(),b"{}")
                self.assertEqual(attempt["stage"],"response_headers")
