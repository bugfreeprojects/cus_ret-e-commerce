from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field


Role = Literal["customer", "retailer"]
OrderStatus = Literal["pending", "payment_pending", "paid", "failed", "cancelled"]


class AuthenticatedUser(BaseModel):
    id: str
    email: str
    source: Literal["supabase", "demo"]


class UserProfile(BaseModel):
    id: str
    email: str
    full_name: str
    role: Role


class ProductSummary(BaseModel):
    id: str
    sku: str
    name: str
    category: str
    description: str
    image_url: str | None = None
    active: bool = True
    seller_count: int = 0
    lowest_price: float | None = None
    fastest_delivery_days: int | None = None
    highest_rating: float | None = None


class ProductDetail(BaseModel):
    id: str
    sku: str
    name: str
    category: str
    description: str
    image_url: str | None = None
    active: bool = True


class SellerSummary(BaseModel):
    id: str
    product_id: str
    seller_name: str
    price: float
    delivery_days: int
    rating: float
    stock: int
    active: bool = True


class CartAddRequest(BaseModel):
    product_id: str = Field(min_length=1, max_length=100)
    seller_id: str = Field(min_length=1, max_length=100)
    quantity: int = Field(ge=1, le=50)


class CartItemResponse(BaseModel):
    id: str
    product_id: str
    seller_id: str
    quantity: int
    product_name: str
    seller_name: str
    image_url: str | None = None
    unit_price: float
    delivery_days: int
    stock: int
    line_total: float


class CartResponse(BaseModel):
    items: list[CartItemResponse]
    total_items: int
    subtotal: float
    shipping: float
    grand_total: float
    currency: str


class ShippingAddress(BaseModel):
    full_name: str = Field(min_length=2, max_length=120)
    line1: str = Field(min_length=5, max_length=240)
    city: str = Field(min_length=2, max_length=120)
    state: str = Field(min_length=2, max_length=120)
    postal_code: str = Field(min_length=3, max_length=20)
    country: str = Field(min_length=2, max_length=80)


class OrderCreateRequest(BaseModel):
    shipping_address: ShippingAddress
    razorpay_order_id: str | None = Field(default=None, max_length=120)
    razorpay_payment_id: str | None = Field(default=None, max_length=120)
    razorpay_signature: str | None = Field(default=None, max_length=512)


class OrderResponse(BaseModel):
    id: str
    customer_user_id: str
    status: OrderStatus
    total_amount: float
    currency: str
    payment_provider: str | None = None
    payment_order_id: str | None = None
    payment_id: str | None = None
    line_items: list[dict[str, Any]]
    shipping_address: dict[str, Any]
    created_at: str


class RazorpayOrderResponse(BaseModel):
    key_id: str
    razorpay_order_id: str
    amount: int
    currency: str
    merchant_name: str
    description: str
    customer_user_id: str


class ForecastSalesResponse(BaseModel):
    labels: list[str]
    actual_sales: list[float]
    predicted_sales: list[float]


class ForecastAlertsResponse(BaseModel):
    alerts: list[dict[str, Any]]


class ForecastSuggestionsResponse(BaseModel):
    promotion_recommendations: list[str]
    business_insights: list[str]
    shap_summary: list[str]
    shap_actions: list[str]
