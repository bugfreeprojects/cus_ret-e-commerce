from __future__ import annotations

import hashlib
import hmac
from decimal import Decimal, ROUND_HALF_UP
from typing import Any

import httpx
from fastapi import HTTPException, status

from .config import Settings


def _require_razorpay(settings: Settings) -> tuple[str, str]:
    if not settings.razorpay_key_id or not settings.razorpay_key_secret:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Razorpay is not configured. Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET to enable payments.",
        )
    return settings.razorpay_key_id, settings.razorpay_key_secret


def to_smallest_currency_unit(amount: float, currency: str) -> int:
    normalized = Decimal(str(amount)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    multiplier = Decimal("1") if currency.lower() in {"jpy", "krw"} else Decimal("100")
    return int((normalized * multiplier).to_integral_value(rounding=ROUND_HALF_UP))


def create_razorpay_order(*, settings: Settings, amount: float, currency: str, receipt: str, notes: dict[str, str]) -> dict[str, Any]:
    key_id, key_secret = _require_razorpay(settings)
    payload = {
        "amount": to_smallest_currency_unit(amount, currency),
        "currency": currency.upper(),
        "receipt": receipt,
        "notes": notes,
    }

    try:
        with httpx.Client(timeout=20.0, auth=(key_id, key_secret)) as client:
            response = client.post("https://api.razorpay.com/v1/orders", json=payload)
        response.raise_for_status()
        order = response.json()
    except httpx.HTTPError as error:
        detail = "Unable to create Razorpay order."
        if isinstance(error, httpx.HTTPStatusError):
            try:
                payload = error.response.json()
                detail = payload.get("error", {}).get("description", detail)
            except Exception:  # noqa: BLE001
                detail = error.response.text or detail
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=detail) from error

    return {
        "key_id": key_id,
        "razorpay_order_id": order["id"],
        "amount": int(order["amount"]),
        "currency": order["currency"].lower(),
    }


def verify_checkout_signature(
    *,
    settings: Settings,
    razorpay_order_id: str,
    razorpay_payment_id: str,
    razorpay_signature: str,
    expected_user_id: str,
) -> dict[str, str]:
    _, key_secret = _require_razorpay(settings)
    message = f"{razorpay_order_id}|{razorpay_payment_id}".encode("utf-8")
    expected = hmac.new(key_secret.encode("utf-8"), message, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected, razorpay_signature):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid Razorpay payment signature.")

    return {
        "payment_provider": "razorpay",
        "payment_order_id": razorpay_order_id,
        "payment_id": razorpay_payment_id,
        "customer_user_id": expected_user_id,
    }


def verify_webhook_signature(*, settings: Settings, payload: bytes, signature: str | None) -> dict[str, Any]:
    if not settings.razorpay_webhook_secret:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Razorpay webhook secret is not configured.",
        )
    if not signature:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Missing X-Razorpay-Signature header.")

    expected = hmac.new(settings.razorpay_webhook_secret.encode("utf-8"), payload, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected, signature):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid Razorpay webhook signature.")

    try:
        return httpx.Response(200, content=payload).json()
    except ValueError as error:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid webhook payload.") from error
