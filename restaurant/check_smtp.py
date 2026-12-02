"""Check the web application's SMTP configuration without sending a message."""
import smtplib
import ssl
import sys

from restaurant.services.account_recovery import smtp_connection, smtp_settings
from restaurant.services.common import ServiceError


def main():
    try:
        settings = smtp_settings()
        with smtp_connection(settings) as server:
            code, _ = server.noop()
            if code != 250:
                raise smtplib.SMTPException
    except ServiceError as error:
        message = error.message
    except smtplib.SMTPAuthenticationError:
        message = "SMTP authentication failed. Check the provider's SMTP credentials."
    except (ssl.SSLError, smtplib.SMTPNotSupportedError):
        message = "The secure SMTP session failed. Check the server, port and TLS mode."
    except (OSError, smtplib.SMTPException):
        message = "The SMTP server could not complete the check. Verify connectivity and provider settings."
    else:
        print("SMTP connection check passed. Test email verification and password reset from the website.")
        return 0
    print(message, file=sys.stderr)
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
