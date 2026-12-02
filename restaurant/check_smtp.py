"""Check the web application's SMTP configuration without sending a message."""
import smtplib
import sys

from restaurant.services.account_recovery import smtp_connection, smtp_settings
from restaurant.services.common import ServiceError


def main():
    try:
        settings = smtp_settings()
        with smtp_connection(settings, operation="check") as server:
            code, _ = server.noop()
            if code != 250:
                raise smtplib.SMTPResponseException(code, b"")
    except ServiceError as error:
        message = error.message
    else:
        print("SMTP connection check passed. Test email verification and password reset from the website.")
        return 0
    print(message, file=sys.stderr)
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
