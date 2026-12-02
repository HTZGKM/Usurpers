import io
import os
import smtplib
import ssl
import unittest
from contextlib import redirect_stderr, redirect_stdout
from email.utils import parsedate_to_datetime
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

from backend_test_helpers import RestaurantTestCase
from restaurant.check_smtp import main as check_smtp
from restaurant.db.database import get_connection
from restaurant.services import account_recovery as recovery
from restaurant.services.common import ServiceError


SMTP_ENV = {
    "USURPERS_PUBLIC_URL": "https://restaurant.example.test",
    "USURPERS_SMTP_HOST": "smtp.example.test",
    "USURPERS_SMTP_FROM": "desk@example.test",
    "USURPERS_SMTP_TLS": "starttls",
    "USURPERS_SMTP_PORT": "587",
    "USURPERS_SMTP_USER": "fixture",
    "USURPERS_SMTP_PASSWORD": "fixture-password",
}


class SmtpTransportTests(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.dict(os.environ, SMTP_ENV))

    def test_starttls_verification_message(self):
        with patch.object(smtplib, "SMTP") as smtp:
            server = smtp.return_value
            server.quit.return_value = (221, b"Bye")
            server.send_message.return_value = {}
            recovery._send(recovery.smtp_settings(), "guest@example.test", "verify_email", "fixture-token")

        self.assertEqual([call[0] for call in server.method_calls], ["starttls", "login", "send_message", "quit", "close"])
        message = server.send_message.call_args.args[0]
        self.assertEqual((message["From"], message["To"]), ("desk@example.test", "guest@example.test"))
        self.assertIsNotNone(parsedate_to_datetime(message["Date"]).utcoffset())
        self.assertRegex(str(message["Message-ID"]), r"^<[^@<>]+@restaurant\.example\.test>$")
        self.assertIn("https://restaurant.example.test/auth/verify-email?token=fixture-token", message.get_content())
        self.assertIn("30 minutes", message.get_content())

    def test_implicit_tls_reset_message(self):
        with patch.dict(os.environ, {"USURPERS_SMTP_TLS": "ssl", "USURPERS_SMTP_PORT": "465"}), \
                patch.object(smtplib, "SMTP_SSL") as smtp:
            server = smtp.return_value
            server.quit.return_value = (221, b"Bye")
            server.send_message.return_value = {}
            recovery._send(recovery.smtp_settings(), "guest@example.test", "reset_password", "fixture-token")

        self.assertEqual(smtp.call_args.args, ("smtp.example.test", 465))
        self.assertIsNotNone(smtp.call_args.kwargs["context"])
        self.assertEqual([call[0] for call in server.method_calls], ["login", "send_message", "quit", "close"])
        message = server.send_message.call_args.args[0]
        self.assertIn("https://restaurant.example.test/auth/reset-password?token=fixture-token", message.get_content())
        self.assertIn("15 minutes", message.get_content())

    def test_connection_check_never_sends_or_exposes_provider_responses(self):
        with patch.object(smtplib, "SMTP") as smtp:
            server = smtp.return_value
            server.quit.return_value = (221, b"Bye")
            server.noop.return_value = (250, b"OK")
            with redirect_stdout(io.StringIO()):
                self.assertEqual(check_smtp(), 0)
            server.send_message.assert_not_called()
            server.login.side_effect = smtplib.SMTPAuthenticationError(535, b"private-provider-detail")
            with redirect_stderr(io.StringIO()) as errors:
                self.assertEqual(check_smtp(), 1)
            self.assertIn("authentication failed", errors.getvalue())
            self.assertNotIn("private-provider-detail", errors.getvalue())
            server.send_message.assert_not_called()

    def test_transport_failures_distinguish_stages_without_exposing_secrets(self):
        recipient = "guest@example.test"
        token = "fixture-token"
        details = b"private-provider-detail fixture-password fixture-token desk@example.test guest@example.test"
        read_timeout = smtplib.SMTPServerDisconnected("private-provider-detail")
        read_timeout.__context__ = TimeoutError(details)
        cases = [
            ("connect", None, TimeoutError(details), "timeout", None),
            ("tls", "starttls", ssl.SSLError(details), "tls", None),
            ("auth", "login", smtplib.SMTPAuthenticationError(535, details), "authentication", 535),
            ("auth", "login", ConnectionResetError(details), "interrupted", None),
            ("send", "send_message", read_timeout, "timeout", None),
            ("send", "send_message", smtplib.SMTPSenderRefused(553, details, "desk@example.test"), "sender", 553),
            ("send", "send_message", smtplib.SMTPRecipientsRefused({recipient: (550, details)}), "recipient", 550),
            ("send", "send_message", smtplib.SMTPDataError(554, details), "message", 554),
        ]
        displayed = {}
        for stage, method, error, kind, code in cases:
            with self.subTest(kind=kind), patch.object(smtplib, "SMTP") as smtp:
                server = smtp.return_value
                server.quit.return_value = (221, b"Bye")
                if method is None:
                    smtp.side_effect = error
                else:
                    getattr(server, method).side_effect = error
                with self.assertLogs(recovery.__name__, level="WARNING") as logs, self.assertRaises(ServiceError) as raised:
                    recovery._send(recovery.smtp_settings(), recipient, "verify_email", token)
                self.assertEqual(raised.exception.code, "EMAIL_UNAVAILABLE")
                message = raised.exception.message
                displayed[kind] = message
                logged = "\n".join(logs.output)
                self.assertIn("stage=" + stage, logged)
                self.assertIn("kind=" + kind, logged)
                if code is not None:
                    self.assertIn(str(code), logged)
                    self.assertIn(str(code), message)
                for private in details.decode().split():
                    self.assertNotIn(private, logged + message)
        self.assertEqual(len(set(displayed.values())), len({case[3] for case in cases}))

    def test_quit_failure_does_not_replace_original_rejection(self):
        with patch.object(smtplib, "SMTP") as smtp:
            server = smtp.return_value
            server.send_message.side_effect = smtplib.SMTPDataError(554, b"private reply")
            server.quit.side_effect = ConnectionResetError("private disconnection")
            with self.assertLogs(recovery.__name__, level="WARNING"), self.assertRaises(ServiceError) as caught:
                recovery._send(recovery.smtp_settings(), "guest@example.test", "verify_email", "fixture-token")
        self.assertIn("554", caught.exception.message)


class AcknowledgedVerificationTests(RestaurantTestCase):
    def test_accepted_email_can_be_verified_when_quit_reply_is_malformed(self):
        with patch.dict(os.environ, SMTP_ENV), patch.object(smtplib, "SMTP") as smtp:
            server = smtp.return_value
            server.send_message.return_value = {}
            server.quit.return_value = (-1, b"\x00")
            result = recovery.request_email_change("13900000001", "guest@example.test", "123456")
            self.assertIn("sent", result["message"].lower())
            server.send_message.assert_called_once()
            server.close.assert_called_once()
            message = server.send_message.call_args.args[0]
            url = next(line for line in message.get_content().splitlines() if line.startswith("https://"))
            token = parse_qs(urlsplit(url).query)["token"][0]
            recovery.verify_email(token)
            self.assertEqual(recovery.profile("13900000001")["email"], "guest@example.test")

    def test_anonymous_reset_hides_a_real_transport_failure(self):
        with get_connection() as db:
            db.execute("INSERT INTO customer_recovery(customer_phone,email,verified_at) VALUES(?,?,?)",
                       ("13900000001", "guest@example.test", 1))
        with patch.dict(os.environ, SMTP_ENV), patch.object(smtplib, "SMTP") as smtp:
            server = smtp.return_value
            server.login.side_effect = smtplib.SMTPAuthenticationError(535, b"private-provider-detail")
            server.quit.return_value = (221, b"Bye")
            with self.assertLogs(recovery.__name__, level="WARNING") as logs:
                known = recovery.request_password_reset("13900000001", "source1")
            unknown = recovery.request_password_reset("13999999999", "source2")
        self.assertEqual(known, unknown)
        self.assertEqual(known["message"], recovery.GENERIC_RESET_MESSAGE)
        self.assertNotIn("private-provider-detail", "\n".join(logs.output))
        self.assertTrue(any("535" in line for line in logs.output))
        with get_connection() as db:
            usable = db.execute("SELECT COUNT(*) FROM account_tokens WHERE purpose='reset_password' AND consumed_at IS NULL")
            self.assertEqual(usable.fetchone()[0], 0)
