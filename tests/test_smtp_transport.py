import io
import os
import smtplib
import unittest
from contextlib import redirect_stderr, redirect_stdout
from unittest.mock import patch

from restaurant.check_smtp import main as check_smtp
from restaurant.services import account_recovery as recovery


class SmtpTransportTests(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.dict(os.environ, {
            "USURPERS_PUBLIC_URL": "https://restaurant.example.test",
            "USURPERS_SMTP_HOST": "smtp.example.test",
            "USURPERS_SMTP_FROM": "desk@example.test",
            "USURPERS_SMTP_TLS": "starttls",
            "USURPERS_SMTP_PORT": "587",
            "USURPERS_SMTP_USER": "fixture",
            "USURPERS_SMTP_PASSWORD": "fixture-password",
        }))

    def test_starttls_verification_message(self):
        with patch.object(smtplib, "SMTP") as smtp:
            server = smtp.return_value.__enter__.return_value
            server.send_message.return_value = {}
            recovery._send(recovery.smtp_settings(), "guest@example.test", "verify_email", "fixture-token")

        self.assertEqual([call[0] for call in server.method_calls], ["starttls", "login", "send_message"])
        message = server.send_message.call_args.args[0]
        self.assertEqual((message["From"], message["To"]), ("desk@example.test", "guest@example.test"))
        self.assertIn("https://restaurant.example.test/auth/verify-email?token=fixture-token", message.get_content())
        self.assertIn("30 minutes", message.get_content())

    def test_implicit_tls_reset_message(self):
        with patch.dict(os.environ, {"USURPERS_SMTP_TLS": "ssl", "USURPERS_SMTP_PORT": "465"}), \
                patch.object(smtplib, "SMTP_SSL") as smtp:
            server = smtp.return_value.__enter__.return_value
            server.send_message.return_value = {}
            recovery._send(recovery.smtp_settings(), "guest@example.test", "reset_password", "fixture-token")

        self.assertEqual(smtp.call_args.args, ("smtp.example.test", 465))
        self.assertIsNotNone(smtp.call_args.kwargs["context"])
        self.assertEqual([call[0] for call in server.method_calls], ["login", "send_message"])
        message = server.send_message.call_args.args[0]
        self.assertIn("https://restaurant.example.test/auth/reset-password?token=fixture-token", message.get_content())
        self.assertIn("15 minutes", message.get_content())

    def test_connection_check_never_sends_or_exposes_provider_responses(self):
        with patch.object(smtplib, "SMTP") as smtp:
            server = smtp.return_value.__enter__.return_value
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
