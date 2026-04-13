from __future__ import annotations

import logging
from abc import ABC, abstractmethod
from copy import deepcopy
from datetime import UTC, datetime
from decimal import Decimal, ROUND_HALF_UP
from threading import Lock
from typing import Any
from uuid import uuid4

import httpx
from fastapi import Depends, HTTPException, status

from .catalog_seed import seed_snapshot
from .config import Settings, get_settings
from .schemas import CartAddRequest, OrderCreateRequest, UserProfile


LOGGER = logging.getLogger("dual_portal.repositories")
SHIPPING_FLAT_RATE = Decimal("149.00")
MONEY_QUANT = Decimal("0.01")


def quantize_money(value: Decimal | float | int | str) -> Decimal:
    return Decimal(str(value)).quantize(MONEY_QUANT, rounding=ROUND_HALF_UP)


class Repository(ABC):
    @abstractmethod
    def get_user_profile(self, user_id: str) -> dict[str, Any] | None:
        raise NotImplementedError

    @abstractmethod
    def list_products(self, *, search: str | None = None, category: str | None = None, limit: int = 50) -> list[dict[str, Any]]:
        raise NotImplementedError

    @abstractmethod
    def get_product(self, product_id: str) -> dict[str, Any] | None:
        raise NotImplementedError

    @abstractmethod
    def get_sellers(self, product_id: str) -> list[dict[str, Any]]:
        raise NotImplementedError

    @abstractmethod
    def add_cart_item(self, *, user_id: str, payload: CartAddRequest, jwt: str | None = None) -> dict[str, Any]:
        raise NotImplementedError

    @abstractmethod
    def get_cart(self, *, user_id: str, jwt: str | None = None) -> dict[str, Any]:
        raise NotImplementedError

    @abstractmethod
    def create_order(
        self,
        *,
        user_id: str,
        payload: OrderCreateRequest,
        jwt: str | None = None,
        payment_context: dict[str, str] | None = None,
    ) -> dict[str, Any]:
        raise NotImplementedError

    @abstractmethod
    def mark_order_paid_by_payment_reference(self, payment_order_id: str, payment_id: str | None = None) -> None:
        raise NotImplementedError


class MemoryRepository(Repository):
    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self._lock = Lock()
        self._state = seed_snapshot()

    def _product_index(self) -> dict[str, dict[str, Any]]:
        return {product["id"]: product for product in self._state["products"]}

    def _seller_index(self) -> dict[str, dict[str, Any]]:
        return {seller["id"]: seller for seller in self._state["sellers"]}

    def get_user_profile(self, user_id: str) -> dict[str, Any] | None:
        return next((deepcopy(user) for user in self._state["users"] if user["id"] == user_id), None)

    def list_products(self, *, search: str | None = None, category: str | None = None, limit: int = 50) -> list[dict[str, Any]]:
        products = [deepcopy(product) for product in self._state["products"] if product.get("active", True)]
        if category:
            products = [product for product in products if product["category"].lower() == category.lower()]
        if search:
            query = search.lower().strip()
            products = [
                product for product in products
                if query in product["name"].lower() or query in product["description"].lower() or query in product["category"].lower()
            ]

        sellers = self._state["sellers"]
        summaries: list[dict[str, Any]] = []
        for product in products[:limit]:
            product_sellers = [seller for seller in sellers if seller["product_id"] == product["id"] and seller.get("active", True)]
            lowest_price = min((quantize_money(seller["price"]) for seller in product_sellers), default=None)
            fastest_delivery = min((int(seller["delivery_days"]) for seller in product_sellers), default=None)
            highest_rating = max((Decimal(str(seller["rating"])) for seller in product_sellers), default=None)
            summaries.append(
                {
                    **product,
                    "seller_count": len(product_sellers),
                    "lowest_price": float(lowest_price) if lowest_price is not None else None,
                    "fastest_delivery_days": fastest_delivery,
                    "highest_rating": float(highest_rating) if highest_rating is not None else None,
                }
            )
        return summaries

    def get_product(self, product_id: str) -> dict[str, Any] | None:
        product = next((product for product in self._state["products"] if product["id"] == product_id and product.get("active", True)), None)
        return deepcopy(product) if product else None

    def get_sellers(self, product_id: str) -> list[dict[str, Any]]:
        sellers = [deepcopy(seller) for seller in self._state["sellers"] if seller["product_id"] == product_id and seller.get("active", True)]
        for seller in sellers:
            seller["price"] = float(quantize_money(seller["price"]))
            seller["rating"] = float(Decimal(str(seller["rating"])))
        return sellers

    def add_cart_item(self, *, user_id: str, payload: CartAddRequest, jwt: str | None = None) -> dict[str, Any]:
        _ = jwt
        product = self.get_product(payload.product_id)
        seller = next((seller for seller in self._state["sellers"] if seller["id"] == payload.seller_id and seller["product_id"] == payload.product_id), None)
        if not product or not seller:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Product or seller not found.")

        if payload.quantity > int(seller["stock"]):
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Requested quantity exceeds available stock.")

        with self._lock:
            existing = next(
                (
                    item
                    for item in self._state["cart_items"]
                    if item["customer_user_id"] == user_id and item["product_id"] == payload.product_id and item["seller_id"] == payload.seller_id
                ),
                None,
            )
            if existing:
                new_quantity = existing["quantity"] + payload.quantity
                if new_quantity > int(seller["stock"]):
                    raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Requested quantity exceeds available stock.")
                existing["quantity"] = new_quantity
            else:
                self._state["cart_items"].append(
                    {
                        "id": str(uuid4()),
                        "customer_user_id": user_id,
                        "product_id": payload.product_id,
                        "seller_id": payload.seller_id,
                        "quantity": payload.quantity,
                        "created_at": datetime.now(UTC).isoformat(),
                    }
                )
        return self.get_cart(user_id=user_id)

    def get_cart(self, *, user_id: str, jwt: str | None = None) -> dict[str, Any]:
        _ = jwt
        product_index = self._product_index()
        seller_index = self._seller_index()
        raw_items = [deepcopy(item) for item in self._state["cart_items"] if item["customer_user_id"] == user_id]

        items: list[dict[str, Any]] = []
        subtotal = Decimal("0.00")
        total_items = 0
        for item in raw_items:
            product = product_index.get(item["product_id"])
            seller = seller_index.get(item["seller_id"])
            if not product or not seller:
                continue
            quantity = int(item["quantity"])
            unit_price = quantize_money(seller["price"])
            line_total = quantize_money(unit_price * quantity)
            subtotal += line_total
            total_items += quantity
            items.append(
                {
                    "id": item["id"],
                    "product_id": product["id"],
                    "seller_id": seller["id"],
                    "quantity": quantity,
                    "product_name": product["name"],
                    "seller_name": seller["seller_name"],
                    "image_url": product.get("image_url"),
                    "unit_price": float(unit_price),
                    "delivery_days": int(seller["delivery_days"]),
                    "stock": int(seller["stock"]),
                    "line_total": float(line_total),
                }
            )

        shipping = SHIPPING_FLAT_RATE if items else Decimal("0.00")
        return {
            "items": items,
            "total_items": total_items,
            "subtotal": float(quantize_money(subtotal)),
            "shipping": float(shipping),
            "grand_total": float(quantize_money(subtotal + shipping)),
            "currency": self.settings.default_currency,
        }

    def create_order(
        self,
        *,
        user_id: str,
        payload: OrderCreateRequest,
        jwt: str | None = None,
        payment_context: dict[str, str] | None = None,
    ) -> dict[str, Any]:
        _ = jwt
        cart = self.get_cart(user_id=user_id)
        if not cart["items"]:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Cart is empty.")

        order = {
            "id": str(uuid4()),
            "customer_user_id": user_id,
            "status": "paid" if payment_context else "pending",
            "total_amount": cart["grand_total"],
            "currency": cart["currency"],
            "payment_provider": payment_context.get("payment_provider") if payment_context else None,
            "payment_order_id": payment_context.get("payment_order_id") if payment_context else None,
            "payment_id": payment_context.get("payment_id") if payment_context else None,
            "line_items": deepcopy(cart["items"]),
            "shipping_address": payload.shipping_address.model_dump(),
            "created_at": datetime.now(UTC).isoformat(),
        }

        with self._lock:
            for item in cart["items"]:
                seller = next((entry for entry in self._state["sellers"] if entry["id"] == item["seller_id"]), None)
                if seller is not None:
                    seller["stock"] = max(0, int(seller["stock"]) - int(item["quantity"]))
            self._state["orders"].append(deepcopy(order))
            self._state["cart_items"] = [item for item in self._state["cart_items"] if item["customer_user_id"] != user_id]

        return order

    def mark_order_paid_by_payment_reference(self, payment_order_id: str, payment_id: str | None = None) -> None:
        with self._lock:
            for order in self._state["orders"]:
                if order.get("payment_order_id") == payment_order_id:
                    order["status"] = "paid"
                    if payment_id:
                        order["payment_id"] = payment_id
                    return


class SupabaseRepository(Repository):
    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.rest_base = f"{settings.supabase_url.rstrip('/')}/rest/v1"

    def _headers(self, *, jwt: str | None = None, use_service: bool = False, prefer: str | None = None) -> dict[str, str]:
        api_key = self.settings.supabase_service_role_key if use_service else self.settings.supabase_anon_key
        bearer = jwt or api_key
        headers = {
            "apikey": str(api_key),
            "Authorization": f"Bearer {bearer}",
            "Content-Type": "application/json",
        }
        if prefer:
            headers["Prefer"] = prefer
        return headers

    def _request(
        self,
        method: str,
        table: str,
        *,
        params: dict[str, Any] | None = None,
        json_body: Any | None = None,
        jwt: str | None = None,
        use_service: bool = False,
        prefer: str | None = None,
    ) -> Any:
        with httpx.Client(timeout=20.0) as client:
            response = client.request(
                method,
                f"{self.rest_base}/{table}",
                params=params,
                json=json_body,
                headers=self._headers(jwt=jwt, use_service=use_service, prefer=prefer),
            )
        if response.status_code >= 400:
            detail = response.text
            LOGGER.warning("Supabase request failed %s %s: %s", method, table, detail)
            if response.status_code == 404:
                return None
            raise HTTPException(status_code=response.status_code, detail="Supabase request failed.")
        if not response.content:
            return None
        return response.json()

    def get_user_profile(self, user_id: str) -> dict[str, Any] | None:
        rows = self._request(
            "GET",
            "users",
            params={"id": f"eq.{user_id}", "select": "id,email,full_name,role", "limit": 1},
            use_service=True,
        )
        return rows[0] if rows else None

    def list_products(self, *, search: str | None = None, category: str | None = None, limit: int = 50) -> list[dict[str, Any]]:
        params: dict[str, Any] = {
            "select": "id,sku,name,category,description,image_url,active",
            "active": "eq.true",
            "order": "name.asc",
            "limit": str(limit),
        }
        if category:
            params["category"] = f"eq.{category}"
        if search:
            params["or"] = f"(name.ilike.*{search}*,description.ilike.*{search}*,category.ilike.*{search}*)"
        products = self._request("GET", "products", params=params) or []
        if not products:
            return []
        product_ids = ",".join(product["id"] for product in products)
        sellers = self._request(
            "GET",
            "sellers",
            params={
                "select": "product_id,price,delivery_days,rating",
                "product_id": f"in.({product_ids})",
                "active": "eq.true",
            },
        ) or []
        grouped: dict[str, list[dict[str, Any]]] = {}
        for seller in sellers:
            grouped.setdefault(seller["product_id"], []).append(seller)

        summaries: list[dict[str, Any]] = []
        for product in products:
            product_sellers = grouped.get(product["id"], [])
            summaries.append(
                {
                    **product,
                    "seller_count": len(product_sellers),
                    "lowest_price": min((float(seller["price"]) for seller in product_sellers), default=None),
                    "fastest_delivery_days": min((int(seller["delivery_days"]) for seller in product_sellers), default=None),
                    "highest_rating": max((float(seller["rating"]) for seller in product_sellers), default=None),
                }
            )
        return summaries

    def get_product(self, product_id: str) -> dict[str, Any] | None:
        rows = self._request(
            "GET",
            "products",
            params={"id": f"eq.{product_id}", "active": "eq.true", "select": "id,sku,name,category,description,image_url,active", "limit": 1},
        )
        return rows[0] if rows else None

    def get_sellers(self, product_id: str) -> list[dict[str, Any]]:
        sellers = self._request(
            "GET",
            "sellers",
            params={
                "product_id": f"eq.{product_id}",
                "active": "eq.true",
                "select": "id,product_id,seller_name,price,delivery_days,rating,stock,active",
                "order": "price.asc",
            },
        ) or []
        return sellers

    def add_cart_item(self, *, user_id: str, payload: CartAddRequest, jwt: str | None = None) -> dict[str, Any]:
        if not jwt:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Missing access token for cart write.")
        sellers = self.get_sellers(payload.product_id)
        seller = next((item for item in sellers if item["id"] == payload.seller_id), None)
        if seller is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Seller not found for product.")
        if payload.quantity > int(seller["stock"]):
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Requested quantity exceeds available stock.")

        existing = self._request(
            "GET",
            "cart_items",
            params={
                "customer_user_id": f"eq.{user_id}",
                "product_id": f"eq.{payload.product_id}",
                "seller_id": f"eq.{payload.seller_id}",
                "select": "id,quantity",
                "limit": 1,
            },
            jwt=jwt,
        ) or []

        if existing:
            new_quantity = int(existing[0]["quantity"]) + payload.quantity
            if new_quantity > int(seller["stock"]):
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Requested quantity exceeds available stock.")
            self._request(
                "PATCH",
                "cart_items",
                params={"id": f"eq.{existing[0]['id']}", "customer_user_id": f"eq.{user_id}"},
                json_body={"quantity": new_quantity},
                jwt=jwt,
                prefer="return=representation",
            )
        else:
            self._request(
                "POST",
                "cart_items",
                json_body={
                    "customer_user_id": user_id,
                    "product_id": payload.product_id,
                    "seller_id": payload.seller_id,
                    "quantity": payload.quantity,
                },
                jwt=jwt,
                prefer="return=representation",
            )
        return self.get_cart(user_id=user_id, jwt=jwt)

    def get_cart(self, *, user_id: str, jwt: str | None = None) -> dict[str, Any]:
        if not jwt:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Missing access token for cart access.")
        raw_items = self._request(
            "GET",
            "cart_items",
            params={"customer_user_id": f"eq.{user_id}", "select": "id,product_id,seller_id,quantity,created_at"},
            jwt=jwt,
        ) or []
        if not raw_items:
            return {
                "items": [],
                "total_items": 0,
                "subtotal": 0.0,
                "shipping": 0.0,
                "grand_total": 0.0,
                "currency": self.settings.default_currency,
            }

        product_ids = ",".join({item["product_id"] for item in raw_items})
        seller_ids = ",".join({item["seller_id"] for item in raw_items})
        products = self._request(
            "GET",
            "products",
            params={"id": f"in.({product_ids})", "select": "id,name,image_url"},
            jwt=jwt,
        ) or []
        sellers = self._request(
            "GET",
            "sellers",
            params={"id": f"in.({seller_ids})", "select": "id,seller_name,price,delivery_days,stock"},
            jwt=jwt,
        ) or []
        product_index = {item["id"]: item for item in products}
        seller_index = {item["id"]: item for item in sellers}

        items: list[dict[str, Any]] = []
        subtotal = Decimal("0.00")
        total_items = 0
        for item in raw_items:
            product = product_index.get(item["product_id"])
            seller = seller_index.get(item["seller_id"])
            if product is None or seller is None:
                continue
            quantity = int(item["quantity"])
            unit_price = quantize_money(seller["price"])
            line_total = quantize_money(unit_price * quantity)
            subtotal += line_total
            total_items += quantity
            items.append(
                {
                    "id": item["id"],
                    "product_id": product["id"],
                    "seller_id": seller["id"],
                    "quantity": quantity,
                    "product_name": product["name"],
                    "seller_name": seller["seller_name"],
                    "image_url": product.get("image_url"),
                    "unit_price": float(unit_price),
                    "delivery_days": int(seller["delivery_days"]),
                    "stock": int(seller["stock"]),
                    "line_total": float(line_total),
                }
            )
        shipping = SHIPPING_FLAT_RATE if items else Decimal("0.00")
        return {
            "items": items,
            "total_items": total_items,
            "subtotal": float(quantize_money(subtotal)),
            "shipping": float(shipping),
            "grand_total": float(quantize_money(subtotal + shipping)),
            "currency": self.settings.default_currency,
        }

    def create_order(
        self,
        *,
        user_id: str,
        payload: OrderCreateRequest,
        jwt: str | None = None,
        payment_context: dict[str, str] | None = None,
    ) -> dict[str, Any]:
        if not jwt:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Missing access token for order creation.")
        cart = self.get_cart(user_id=user_id, jwt=jwt)
        if not cart["items"]:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Cart is empty.")

        order_payload = {
            "customer_user_id": user_id,
            "status": "paid" if payment_context else "pending",
            "total_amount": cart["grand_total"],
            "currency": cart["currency"],
            "payment_provider": payment_context.get("payment_provider") if payment_context else None,
            "payment_order_id": payment_context.get("payment_order_id") if payment_context else None,
            "payment_id": payment_context.get("payment_id") if payment_context else None,
            "line_items": cart["items"],
            "shipping_address": payload.shipping_address.model_dump(),
        }
        created = self._request(
            "POST",
            "orders",
            json_body=order_payload,
            jwt=jwt,
            prefer="return=representation",
        ) or []
        order = created[0] if created else None
        if order is None:
            raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Order could not be created.")

        for item in cart["items"]:
            sellers = self.get_sellers(item["product_id"])
            seller = next((entry for entry in sellers if entry["id"] == item["seller_id"]), None)
            if seller is not None:
                next_stock = max(0, int(seller["stock"]) - int(item["quantity"]))
                self._request(
                    "PATCH",
                    "sellers",
                    params={"id": f"eq.{seller['id']}"},
                    json_body={"stock": next_stock},
                    use_service=True,
                    prefer="return=minimal",
                )

        self._request(
            "DELETE",
            "cart_items",
            params={"customer_user_id": f"eq.{user_id}"},
            jwt=jwt,
            prefer="return=minimal",
        )
        return order

    def mark_order_paid_by_payment_reference(self, payment_order_id: str, payment_id: str | None = None) -> None:
        self._request(
            "PATCH",
            "orders",
            params={"payment_order_id": f"eq.{payment_order_id}"},
            json_body={"status": "paid", "payment_id": payment_id},
            use_service=True,
            prefer="return=minimal",
        )


_memory_repository: MemoryRepository | None = None
_supabase_repository: SupabaseRepository | None = None


def get_repository(settings: Settings = Depends(get_settings)) -> Repository:
    global _memory_repository, _supabase_repository
    if settings.supabase_enabled:
        if _supabase_repository is None:
            _supabase_repository = SupabaseRepository(settings)
        return _supabase_repository

    if _memory_repository is None:
        _memory_repository = MemoryRepository(settings)
    return _memory_repository


def require_role(repository: Repository, user_id: str, allowed_roles: set[str]) -> UserProfile:
    profile = repository.get_user_profile(user_id)
    if profile is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User profile not found.")
    validated = UserProfile.model_validate(profile)
    if validated.role not in allowed_roles:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="You do not have access to this resource.")
    return validated
