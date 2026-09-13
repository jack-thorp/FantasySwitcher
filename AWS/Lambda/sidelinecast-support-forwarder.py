import os
import boto3
import urllib.parse

from email import policy
from email.parser import BytesParser
from email.utils import formataddr, formatdate, make_msgid

from email.utils import (
    formataddr,
    formatdate,
    make_msgid,
    parseaddr
)


BUCKET_NAME = os.environ.get(
    "BUCKET_NAME",
    "sidelinecast-inbound-email"
)

FORWARD_TO = os.environ.get(
    "FORWARD_TO",
    "jack.thorp4@gmail.com"
)

FORWARD_FROM = os.environ.get(
    "FORWARD_FROM",
    "support@sidelinecast.com"
)

DELETE_AFTER_FORWARD = (
    os.environ.get(
        "DELETE_AFTER_FORWARD",
        "true"
    ).lower() == "true"
)


s3 = boto3.client("s3")
ses = boto3.client("sesv2")


def lambda_handler(event, context):

    print("Received S3 event")

    for record in event.get("Records", []):

        if record.get("eventSource") != "aws:s3":
            print("Skipping non-S3 event")
            continue

        bucket_name = (
            record["s3"]["bucket"]["name"]
        )

        object_key = urllib.parse.unquote_plus(
            record["s3"]["object"]["key"]
        )

        print(
            f"S3 object created: "
            f"s3://{bucket_name}/{object_key}"
        )

        # SES creates this during setup/validation
        if object_key.endswith(
            "AMAZON_SES_SETUP_NOTIFICATION"
        ):
            print("Ignoring SES setup notification")
            continue

        # Safety: only process inbound email objects
        if not object_key.startswith("incoming/"):
            print(
                f"Ignoring unexpected S3 key: "
                f"{object_key}"
            )
            continue

        response = s3.get_object(
            Bucket=bucket_name,
            Key=object_key
        )

        raw_email = response["Body"].read()

        print(
            f"Loaded inbound email: "
            f"{len(raw_email)} bytes"
        )

        msg = BytesParser(
            policy=policy.default
        ).parsebytes(raw_email)

        original_from = str(
            msg.get("Reply-To")
            or msg.get("From")
            or ""
        )

        original_to = str(
            msg.get(
                "To",
                "support@sidelinecast.com"
            )
        )

        original_subject = str(
            msg.get(
                "Subject",
                "(no subject)"
            )
        )

        original_name, original_email = parseaddr(original_from)

        if original_name:
            sender_display = f"{original_name} via Sideline Cast"
        elif original_email:
            sender_display = f"{original_email} via Sideline Cast"
        else:
            sender_display = "Unknown sender via Sideline Cast"


        headers_to_remove = [
            "From",
            "To",
            "Cc",
            "Bcc",
            "Reply-To",
            "Sender",
            "Return-Path",
            "DKIM-Signature",
            "Authentication-Results",
            "Received-SPF",
            "ARC-Seal",
            "ARC-Message-Signature",
            "ARC-Authentication-Results",
            "Message-ID",
            "Date",
        ]

        for header in headers_to_remove:
            while header in msg:
                del msg[header]


        # Rebuild forwarding headers

        msg["From"] = formataddr(
            (
                sender_display,
                FORWARD_FROM
            )
        )

        msg["To"] = FORWARD_TO

        if original_email:
            msg["Reply-To"] = original_email


        new_subject = (
            f"[Sideline Cast Support] "
            f"{original_subject}"
        )

        if "Subject" in msg:
            msg.replace_header(
                "Subject",
                new_subject
            )
        else:
            msg["Subject"] = new_subject


        msg["Date"] = formatdate(
            localtime=False
        )

        msg["Message-ID"] = make_msgid(
            domain="sidelinecast.com"
        )

        if original_from:
            msg["X-Original-From"] = original_from

        if original_to:
            msg["X-Original-To"] = original_to

        forwarded_email = msg.as_bytes(
            policy=policy.SMTP
        )

        result = ses.send_email(
            FromEmailAddress=FORWARD_FROM,
            Destination={
                "ToAddresses": [
                    FORWARD_TO
                ]
            },
            Content={
                "Raw": {
                    "Data": forwarded_email
                }
            }
        )

        print(
            f"Forwarded successfully. "
            f"SES outgoing MessageId: "
            f"{result.get('MessageId')}"
        )

        if DELETE_AFTER_FORWARD:

            s3.delete_object(
                Bucket=bucket_name,
                Key=object_key
            )

            print(
                f"Deleted processed email: "
                f"{object_key}"
            )

    return {
        "status": "ok"
    }