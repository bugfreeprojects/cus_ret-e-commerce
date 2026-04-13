from __future__ import annotations

import io
import logging
from pathlib import Path
from typing import Annotated, Any

import pandas as pd
from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, Query, Request, UploadFile, status
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from .auth import get_current_user
from .config import Settings, get_settings
from .forecast_engine import generate_forecast_payload
from .payments import create_razorpay_order, verify_checkout_signature, verify_webhook_signature
from .repositories import Repository, get_repository, require_role
from .schemas import (
    AuthenticatedUser,
    CartAddRequest,
    CartResponse,
    ForecastAlertsResponse,
    ForecastSalesResponse,
    ForecastSuggestionsResponse,
    OrderCreateRequest,
    OrderResponse,
    RazorpayOrderResponse,
    ProductDetail,
    ProductSummary,
    SellerSummary,
)


LOGGER = logging.getLogger("dual_portal.api")
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")

ALLOWED_EXTENSIONS = {".csv", ".xlsx", ".xls"}
settings = get_settings()
FRONTEND_DIR = settings.frontend_dir
INDEX_FILE = FRONTEND_DIR / "index.html"
ASSET_DIR = FRONTEND_DIR / "assets"
STATIC_DIR = FRONTEND_DIR / "static"
DEFAULT_DATASET_FILE = settings.sample_dataset_file

app = FastAPI(title=settings.app_name, version="2.0.0")
app.mount("/assets", StaticFiles(directory=str(ASSET_DIR)), name="assets")
app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")


def _parse_bool(raw_value: str) -> bool:
    normalized = str(raw_value).strip().lower()
    return normalized in {"1", "true", "yes", "y", "on"}


def _bearer_token(authorization: str | None) -> str | None:
    if authorization and authorization.lower().startswith("bearer "):
        return authorization.split(" ", 1)[1].strip()
    return None


async def _read_uploaded_table(upload_file: UploadFile) -> pd.DataFrame:
    file_name = upload_file.filename or ""
    extension = Path(file_name).suffix.lower()
    if extension not in ALLOWED_EXTENSIONS:
        raise HTTPException(status_code=400, detail="Invalid file type. Allowed: .csv, .xlsx, .xls")

    raw_bytes = await upload_file.read()
    if len(raw_bytes) == 0:
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")

    buffer = io.BytesIO(raw_bytes)
    try:
        if extension == ".csv":
            data_frame = pd.read_csv(buffer)
        elif extension == ".xls":
            data_frame = pd.read_excel(buffer, engine="xlrd")
        else:
            data_frame = pd.read_excel(buffer, engine="openpyxl")
    except Exception as error:  # noqa: BLE001
        LOGGER.warning("Failed to parse uploaded file: %s", error)
        raise HTTPException(status_code=400, detail="Unable to parse file. Provide a valid CSV or Excel document.") from error

    if data_frame.empty:
        raise HTTPException(status_code=400, detail="Dataset has no rows.")
    return data_frame


def _read_default_table() -> pd.DataFrame:
    if not DEFAULT_DATASET_FILE.exists():
        raise HTTPException(status_code=404, detail=f"Default dataset not found at {DEFAULT_DATASET_FILE}.")

    try:
        data_frame = pd.read_csv(DEFAULT_DATASET_FILE)
    except Exception as error:  # noqa: BLE001
        LOGGER.warning("Failed to parse default dataset: %s", error)
        raise HTTPException(status_code=400, detail="Unable to parse default dataset.") from error

    if data_frame.empty:
        raise HTTPException(status_code=400, detail="Default dataset is empty.")
    return data_frame


def _build_forecast_payload(horizon: int, include_promotion: str, include_holidays: str) -> dict[str, Any]:
    if horizon < 7 or horizon > 180:
        raise HTTPException(status_code=400, detail="Horizon must be between 7 and 180 days.")

    data_frame = _read_default_table()
    return generate_forecast_payload(
        source_df=data_frame,
        horizon=horizon,
        include_promotion=_parse_bool(include_promotion),
        include_holidays=_parse_bool(include_holidays),
    )


def _require_customer_profile(repository: Repository, user: AuthenticatedUser):
    return require_role(repository, user.id, {"customer"})


def _require_retailer_profile(repository: Repository, user: AuthenticatedUser):
    return require_role(repository, user.id, {"retailer"})


@app.get("/api/health")
def health_check() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/api/public-config")
def public_config(app_settings: Settings = Depends(get_settings)) -> dict[str, Any]:
    return {
        "appName": app_settings.app_name,
        "defaultCurrency": app_settings.default_currency,
        "supabaseEnabled": bool(app_settings.supabase_url and app_settings.supabase_anon_key),
        "supabaseUrl": app_settings.supabase_url,
        "supabaseAnonKey": app_settings.supabase_anon_key,
    }


@app.get("/api/session")
def get_session(
    current_user: AuthenticatedUser = Depends(get_current_user),
    repository: Repository = Depends(get_repository),
) -> dict[str, Any]:
    profile = require_role(repository, current_user.id, {"customer", "retailer"})
    return {
        "user": profile.model_dump(),
        "source": current_user.source,
        "recommended_portal": "retailer" if profile.role == "retailer" else "customer",
    }


@app.get("/api/products", response_model=list[ProductSummary])
def list_products(
    search: Annotated[str | None, Query(max_length=120)] = None,
    category: Annotated[str | None, Query(max_length=80)] = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    repository: Repository = Depends(get_repository),
) -> list[ProductSummary]:
    return [ProductSummary.model_validate(item) for item in repository.list_products(search=search, category=category, limit=limit)]


@app.get("/api/products/{product_id}", response_model=ProductDetail)
def get_product(product_id: str, repository: Repository = Depends(get_repository)) -> ProductDetail:
    product = repository.get_product(product_id)
    if product is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Product not found.")
    return ProductDetail.model_validate(product)


@app.get("/api/sellers/{product_id}", response_model=list[SellerSummary])
def get_sellers(product_id: str, repository: Repository = Depends(get_repository)) -> list[SellerSummary]:
    product = repository.get_product(product_id)
    if product is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Product not found.")
    sellers = repository.get_sellers(product_id)
    return [SellerSummary.model_validate(item) for item in sellers]


@app.post("/api/cart/add", response_model=CartResponse)
def add_to_cart(
    payload: CartAddRequest,
    current_user: AuthenticatedUser = Depends(get_current_user),
    repository: Repository = Depends(get_repository),
    authorization: str | None = Header(default=None, alias="Authorization"),
) -> CartResponse:
    _require_customer_profile(repository, current_user)
    cart = repository.add_cart_item(user_id=current_user.id, payload=payload, jwt=_bearer_token(authorization))
    return CartResponse.model_validate(cart)


@app.get("/api/cart", response_model=CartResponse)
def get_cart(
    current_user: AuthenticatedUser = Depends(get_current_user),
    repository: Repository = Depends(get_repository),
    authorization: str | None = Header(default=None, alias="Authorization"),
) -> CartResponse:
    _require_customer_profile(repository, current_user)
    cart = repository.get_cart(user_id=current_user.id, jwt=_bearer_token(authorization))
    return CartResponse.model_validate(cart)


@app.post("/api/orders/create", response_model=OrderResponse)
def create_order_endpoint(
    payload: OrderCreateRequest,
    current_user: AuthenticatedUser = Depends(get_current_user),
    repository: Repository = Depends(get_repository),
    authorization: str | None = Header(default=None, alias="Authorization"),
    app_settings: Settings = Depends(get_settings),
) -> OrderResponse:
    _require_customer_profile(repository, current_user)
    payment_context = None
    if payload.razorpay_order_id or payload.razorpay_payment_id or payload.razorpay_signature:
        if not (payload.razorpay_order_id and payload.razorpay_payment_id and payload.razorpay_signature):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="razorpay_order_id, razorpay_payment_id, and razorpay_signature are required together.",
            )
        payment_context = verify_checkout_signature(
            settings=app_settings,
            razorpay_order_id=payload.razorpay_order_id,
            razorpay_payment_id=payload.razorpay_payment_id,
            razorpay_signature=payload.razorpay_signature,
            expected_user_id=current_user.id,
        )
    order = repository.create_order(
        user_id=current_user.id,
        payload=payload,
        jwt=_bearer_token(authorization),
        payment_context=payment_context,
    )
    return OrderResponse.model_validate(order)


@app.post("/api/payments/create-order", response_model=RazorpayOrderResponse)
def create_payment_order_endpoint(
    current_user: AuthenticatedUser = Depends(get_current_user),
    repository: Repository = Depends(get_repository),
    authorization: str | None = Header(default=None, alias="Authorization"),
    app_settings: Settings = Depends(get_settings),
) -> RazorpayOrderResponse:
    _require_customer_profile(repository, current_user)
    cart = repository.get_cart(user_id=current_user.id, jwt=_bearer_token(authorization))
    if not cart["items"]:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Cart is empty.")

    response = create_razorpay_order(
        settings=app_settings,
        amount=cart["grand_total"],
        currency=cart["currency"],
        receipt=f"order-{current_user.id[:8]}-{cart['total_items']}",
        notes={
            "customer_user_id": current_user.id,
            "cart_items": str(cart["total_items"]),
        },
    )
    response["merchant_name"] = app_settings.app_name
    response["description"] = "Unified checkout order"
    response["customer_user_id"] = current_user.id
    return RazorpayOrderResponse.model_validate(response)


@app.post("/api/payments/create-intent", response_model=RazorpayOrderResponse, deprecated=True)
def create_payment_intent_compat(
    current_user: AuthenticatedUser = Depends(get_current_user),
    repository: Repository = Depends(get_repository),
    authorization: str | None = Header(default=None, alias="Authorization"),
    app_settings: Settings = Depends(get_settings),
) -> RazorpayOrderResponse:
    return create_payment_order_endpoint(current_user, repository, authorization, app_settings)


@app.post("/api/payments/webhook")
async def razorpay_webhook(
    request: Request,
    repository: Repository = Depends(get_repository),
    app_settings: Settings = Depends(get_settings),
) -> JSONResponse:
    payload = await request.body()
    signature = request.headers.get("X-Razorpay-Signature")
    event = verify_webhook_signature(settings=app_settings, payload=payload, signature=signature)

    if event.get("event") == "payment.captured":
        entity = event.get("payload", {}).get("payment", {}).get("entity", {})
        payment_id = entity.get("id")
        payment_order_id = entity.get("order_id")
        if payment_order_id:
            repository.mark_order_paid_by_payment_reference(str(payment_order_id), str(payment_id) if payment_id else None)

    return JSONResponse({"received": True})


@app.get("/api/forecast/sales", response_model=ForecastSalesResponse)
def forecast_sales(
    horizon: Annotated[int, Query(ge=7, le=180)] = 30,
    include_promotion: str = "0",
    include_holidays: str = "0",
    current_user: AuthenticatedUser = Depends(get_current_user),
    repository: Repository = Depends(get_repository),
) -> ForecastSalesResponse:
    _require_retailer_profile(repository, current_user)
    payload = _build_forecast_payload(horizon, include_promotion, include_holidays)
    return ForecastSalesResponse(
        labels=payload["dashboard"]["labels"],
        actual_sales=payload["dashboard"]["actualSales"],
        predicted_sales=payload["dashboard"]["predictedSales"],
    )


@app.get("/api/forecast/alerts", response_model=ForecastAlertsResponse)
def forecast_alerts(
    horizon: Annotated[int, Query(ge=7, le=180)] = 30,
    include_promotion: str = "0",
    include_holidays: str = "0",
    current_user: AuthenticatedUser = Depends(get_current_user),
    repository: Repository = Depends(get_repository),
) -> ForecastAlertsResponse:
    _require_retailer_profile(repository, current_user)
    payload = _build_forecast_payload(horizon, include_promotion, include_holidays)
    return ForecastAlertsResponse(alerts=payload["alerts"])


@app.get("/api/forecast/suggestions", response_model=ForecastSuggestionsResponse)
def forecast_suggestions(
    horizon: Annotated[int, Query(ge=7, le=180)] = 30,
    include_promotion: str = "0",
    include_holidays: str = "0",
    current_user: AuthenticatedUser = Depends(get_current_user),
    repository: Repository = Depends(get_repository),
) -> ForecastSuggestionsResponse:
    _require_retailer_profile(repository, current_user)
    payload = _build_forecast_payload(horizon, include_promotion, include_holidays)
    return ForecastSuggestionsResponse(
        promotion_recommendations=payload["promotionRecommendations"],
        business_insights=payload["businessInsights"],
        shap_summary=payload["shapExplanation"]["summaryPoints"],
        shap_actions=payload["shapExplanation"]["actionPoints"],
    )


@app.post("/api/forecast/upload")
async def upload_and_forecast(
    file: UploadFile = File(...),
    horizon: int = Form(30),
    include_promotion: str = Form("0"),
    include_holidays: str = Form("0"),
) -> dict[str, Any]:
    if horizon < 7 or horizon > 180:
        raise HTTPException(status_code=400, detail="Horizon must be between 7 and 180 days.")

    try:
        data_frame = await _read_uploaded_table(file)
        return generate_forecast_payload(
            source_df=data_frame,
            horizon=horizon,
            include_promotion=_parse_bool(include_promotion),
            include_holidays=_parse_bool(include_holidays),
        )
    except HTTPException:
        raise
    except ValueError as error:
        LOGGER.info("Validation error during forecasting: %s", error)
        raise HTTPException(status_code=400, detail=str(error)) from error
    except Exception as error:  # noqa: BLE001
        LOGGER.exception("Unexpected forecasting failure")
        raise HTTPException(status_code=500, detail="Forecast generation failed due to an internal server error.") from error


@app.get("/api/forecast/default")
def default_forecast(
    horizon: int = 30,
    include_promotion: str = "0",
    include_holidays: str = "0",
) -> dict[str, Any]:
    try:
        return _build_forecast_payload(horizon, include_promotion, include_holidays)
    except HTTPException:
        raise
    except ValueError as error:
        LOGGER.info("Validation error while building default forecast: %s", error)
        raise HTTPException(status_code=400, detail=str(error)) from error
    except Exception as error:  # noqa: BLE001
        LOGGER.exception("Unexpected default forecast failure")
        raise HTTPException(status_code=500, detail="Unable to generate default forecast.") from error


@app.get("/")
def serve_index() -> FileResponse:
    return FileResponse(str(INDEX_FILE))


@app.get("/{_path_name:path}")
def fallback(_path_name: str) -> FileResponse:
    return FileResponse(str(INDEX_FILE))
