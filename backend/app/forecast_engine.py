from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any

import numpy as np
import pandas as pd
import xgboost as xgb
import shap


FEATURE_NAMES = ["promotion", "holiday", "day_of_week", "month"]

COLUMN_ALIASES: dict[str, list[str]] = {
    "date": ["date", "ds", "order_date", "timestamp", "day"],
    "sales": ["sales", "units_sold", "quantity_sold", "demand", "y", "orders", "qty"],
    "stock": ["stock", "inventory", "inventory_level", "on_hand", "available_stock"],
    "promotion": ["promotion", "promo", "is_promo", "promotion_flag", "discount_active"],
    "holiday": ["holiday", "is_holiday", "holiday_flag", "festival"],
    "product": ["product", "product_id", "sku", "item", "product_name"],
    "price": ["price", "unit_price", "selling_price", "avg_price"],
}


@dataclass
class ProductForecast:
    product: str
    history: pd.DataFrame
    in_sample_predictions: np.ndarray
    future_dates: pd.DatetimeIndex
    future_predictions: np.ndarray
    current_stock: float
    latest_price: float
    coefficient_map: dict[str, float]


def _normalize_column_name(column_name: str) -> str:
    return column_name.strip().lower().replace("-", "_").replace(" ", "_")


def _coerce_binary(series: pd.Series) -> pd.Series:
    if pd.api.types.is_numeric_dtype(series):
        return (pd.to_numeric(series, errors="coerce").fillna(0) > 0).astype(int)

    lowered = series.astype(str).str.strip().str.lower()
    true_values = {"1", "true", "yes", "y", "on", "t"}
    return lowered.isin(true_values).astype(int)


def _resolve_columns(df: pd.DataFrame) -> pd.DataFrame:
    normalized = {_normalize_column_name(col): col for col in df.columns}
    rename_map: dict[str, str] = {}
    combined_holiday_promo_col = normalized.get("holiday_promotion")

    for canonical, aliases in COLUMN_ALIASES.items():
        for alias in aliases:
            if alias in normalized:
                rename_map[normalized[alias]] = canonical
                break

    resolved = df.rename(columns=rename_map).copy()
    missing_required = [key for key in ("date", "sales") if key not in resolved.columns]
    if missing_required:
        raise ValueError(
            "Missing required column(s): "
            + ", ".join(missing_required)
            + ". Required columns include at least date and sales."
        )

    if "stock" not in resolved.columns:
        resolved["stock"] = np.nan
    if "promotion" not in resolved.columns:
        if combined_holiday_promo_col:
            resolved["promotion"] = df[combined_holiday_promo_col]
        else:
            resolved["promotion"] = 0
    if "holiday" not in resolved.columns:
        if combined_holiday_promo_col:
            resolved["holiday"] = df[combined_holiday_promo_col]
        else:
            resolved["holiday"] = 0
    if "product" not in resolved.columns:
        resolved["product"] = "Global Product"
    if "price" not in resolved.columns:
        resolved["price"] = np.nan

    return resolved[["date", "sales", "stock", "promotion", "holiday", "product", "price"]]


def _prepare_dataframe(df: pd.DataFrame) -> pd.DataFrame:
    prepared = _resolve_columns(df)
    prepared["date"] = pd.to_datetime(prepared["date"], errors="coerce")
    prepared["sales"] = pd.to_numeric(prepared["sales"], errors="coerce")
    prepared["stock"] = pd.to_numeric(prepared["stock"], errors="coerce")
    prepared["price"] = pd.to_numeric(prepared["price"], errors="coerce")
    prepared["promotion"] = _coerce_binary(prepared["promotion"])
    prepared["holiday"] = _coerce_binary(prepared["holiday"])
    prepared["product"] = prepared["product"].astype(str).str.strip().str.slice(0, 100)

    prepared = prepared.dropna(subset=["date", "sales"])
    prepared = prepared[prepared["sales"] >= 0]
    prepared = prepared[prepared["product"] != ""]

    if prepared.empty:
        raise ValueError("No valid rows found after cleaning the dataset.")

    sales_median = float(prepared["sales"].median()) if not prepared["sales"].empty else 0.0
    default_stock = max(sales_median * 1.3, 0.0)
    prepared["stock"] = prepared["stock"].fillna(default_stock)
    prepared["stock"] = prepared["stock"].clip(lower=0)

    default_price = 1000.0
    prepared["price"] = prepared["price"].fillna(default_price)
    prepared["price"] = prepared["price"].clip(lower=0)

    grouped = (
        prepared.groupby(["product", "date"], as_index=False)
        .agg(
            sales=("sales", "sum"),
            stock=("stock", "last"),
            promotion=("promotion", "max"),
            holiday=("holiday", "max"),
            price=("price", "last"),
        )
        .sort_values(["product", "date"])
        .reset_index(drop=True)
    )
    return grouped


def _build_feature_frame(df: pd.DataFrame) -> pd.DataFrame:
    return df[FEATURE_NAMES].astype(float)


def _fit_product_forecast(
    product_name: str,
    product_df: pd.DataFrame,
    horizon: int,
    include_promotion: bool,
    include_holidays: bool,
) -> ProductForecast:
    history = product_df.sort_values("date").copy()
    history["month"] = history["date"].dt.month
    history["day_of_week"] = history["date"].dt.dayofweek

    y_values = history["sales"].astype(float).to_numpy()
    x_frame = _build_feature_frame(history)
    x_values = x_frame.to_numpy(dtype=float)
    use_ml_model = len(history) >= 8 and np.unique(y_values).size > 1
    coefficient_map = {name: 0.0 for name in FEATURE_NAMES}

    if use_ml_model:
        model = xgb.XGBRegressor(
            objective="reg:squarederror",
            n_estimators=180,
            max_depth=5,
            learning_rate=0.08,
            subsample=0.9,
            colsample_bytree=0.9,
            random_state=42,
            n_jobs=1,
        )
        model.fit(x_values, y_values)
        in_sample = np.maximum(model.predict(x_values), 0)

        # Use SHAP values (mean signed effect) as directional feature influence.
        try:
            sample_size = min(240, len(x_frame))
            shap_frame = x_frame.tail(sample_size)
            explainer = shap.TreeExplainer(model)
            shap_values = explainer.shap_values(shap_frame)
            if isinstance(shap_values, list):
                shap_values = shap_values[0]
            signed_mean = np.mean(shap_values, axis=0)
            for idx, name in enumerate(FEATURE_NAMES):
                coefficient_map[name] = float(signed_mean[idx])
        except Exception:  # noqa: BLE001
            importances = model.feature_importances_
            for idx, name in enumerate(FEATURE_NAMES):
                coefficient_map[name] = float(importances[idx])

        prediction_fn = model.predict
    else:
        baseline = float(np.mean(y_values[-min(7, len(y_values)) :]))
        in_sample = np.full(len(history), max(baseline, 0.0))
        prediction_fn = None

    last_date = history["date"].iloc[-1]
    future_dates = pd.date_range(last_date + timedelta(days=1), periods=horizon, freq="D")
    promotion_fill = int(round(float(history["promotion"].mean()))) if include_promotion else 0
    holiday_fill = int(round(float(history["holiday"].mean()))) if include_holidays else 0

    future_df = pd.DataFrame(
        {
            "date": future_dates,
            "promotion": promotion_fill,
            "holiday": holiday_fill,
            "month": future_dates.month,
            "day_of_week": future_dates.dayofweek,
        }
    )
    future_x = _build_feature_frame(future_df).to_numpy(dtype=float)

    if prediction_fn is None:
        future_predictions = np.full(len(future_df), max(float(np.mean(in_sample)), 0.0))
    else:
        future_predictions = np.maximum(prediction_fn(future_x), 0)

    return ProductForecast(
        product=product_name,
        history=history,
        in_sample_predictions=in_sample,
        future_dates=future_dates,
        future_predictions=future_predictions,
        current_stock=float(history["stock"].iloc[-1]),
        latest_price=float(history["price"].iloc[-1]),
        coefficient_map=coefficient_map,
    )


def _severity_from_ratio(ratio: float, alert_type: str) -> str:
    if alert_type == "Understock":
        if ratio < 0.6:
            return "high"
        if ratio < 0.85:
            return "medium"
        return "low"

    if ratio > 2.0:
        return "high"
    if ratio > 1.6:
        return "medium"
    return "low"


def _build_alert(product_forecast: ProductForecast, horizon: int) -> dict[str, Any]:
    demand_window = max(1, min(horizon, 7))
    next_demand = float(np.sum(product_forecast.future_predictions[:demand_window]))
    next_demand = max(next_demand, 1.0)
    stock = product_forecast.current_stock
    ratio = stock / next_demand

    if stock < next_demand * 0.9:
        alert_type = "Understock"
        severity = _severity_from_ratio(ratio, alert_type)
        gap = int(round(next_demand - stock))
        message = f"Predicted shortfall of {gap} units in next {demand_window} days."
    elif stock > next_demand * 1.4:
        alert_type = "Overstock"
        severity = _severity_from_ratio(ratio, alert_type)
        gap = int(round(stock - next_demand))
        message = f"Inventory exceeds near-term demand by about {gap} units."
    else:
        alert_type = "Balanced"
        severity = "low"
        message = "Inventory level is close to near-term demand."

    return {
        "product": product_forecast.product,
        "type": alert_type,
        "severity": severity,
        "message": message,
        "stock": stock,
        "next_demand": next_demand,
    }


def _build_promotion_recommendations(
    understock_count: int,
    overstock_count: int,
    promotion_effect: float,
    holiday_effect: float,
) -> list[str]:
    recommendations: list[str] = []

    if promotion_effect > 0:
        recommendations.append("Promotion shows positive lift. Run targeted campaigns for key SKUs.")
    else:
        recommendations.append("Promotion lift is limited. Focus campaigns on proven high-conversion products.")

    if understock_count > 0:
        recommendations.append("Increase replenishment planning for SKUs flagged as understock.")

    if overstock_count > 0:
        recommendations.append("Reduce reorder quantity and consider markdowns for overstocked SKUs.")

    if holiday_effect > 0:
        recommendations.append("Holiday periods influence demand. Pre-build inventory before holiday windows.")

    return recommendations[:3]


def _build_shap_importance(coefficient_rows: list[dict[str, float]]) -> dict[str, Any]:
    labels = ["Promotion", "Holiday", "Month", "Day of Week"]
    feature_keys = ["promotion", "holiday", "month", "day_of_week"]

    if not coefficient_rows:
        return {"labels": labels, "values": [0.25, 0.25, 0.25, 0.25]}

    absolute_matrix = np.array([[abs(row.get(key, 0.0)) for key in feature_keys] for row in coefficient_rows], dtype=float)
    mean_abs = absolute_matrix.mean(axis=0)
    total = float(mean_abs.sum())

    if total <= 0:
        values = [0.25, 0.25, 0.25, 0.25]
    else:
        values = (mean_abs / total).round(4).tolist()

    return {"labels": labels, "values": values}


def _build_shap_explanation(
    shap_importance: dict[str, Any],
    coefficient_rows: list[dict[str, float]],
    understock_count: int,
    overstock_count: int,
) -> dict[str, list[str]]:
    labels = shap_importance.get("labels", [])
    values = shap_importance.get("values", [])
    if not labels or not values:
        return {
            "summaryPoints": ["Not enough data available for SHAP explanation."],
            "actionPoints": ["Upload a richer dataset with date, sales, stock, promotion, and holiday information."],
        }

    rows = list(zip(labels, values))
    rows.sort(key=lambda item: float(item[1]), reverse=True)

    coef_key_map = {
        "Promotion": "promotion",
        "Holiday": "holiday",
        "Month": "month",
        "Day of Week": "day_of_week",
    }

    avg_coef = {}
    for label, key in coef_key_map.items():
        if coefficient_rows:
            avg_coef[key] = float(np.mean([float(row.get(key, 0.0)) for row in coefficient_rows]))
        else:
            avg_coef[key] = 0.0

    summary_points: list[str] = []
    action_points: list[str] = []

    top_label, top_score = rows[0]
    summary_points.append(
        f"Most influential factor: {top_label} ({round(float(top_score) * 100, 1)}% of model influence)."
    )
    summary_points.append(
        f"Second strongest factor: {rows[1][0]} ({round(float(rows[1][1]) * 100, 1)}%), followed by {rows[2][0]}."
    )

    promo_coef = avg_coef["promotion"]
    if promo_coef > 0:
        summary_points.append("Promotion generally increases predicted sales when campaigns are active.")
        action_points.append("Run short, targeted promotions for high-margin products to capture demand lift.")
    elif promo_coef < 0:
        summary_points.append("Promotion is currently associated with weaker sales in historical data.")
        action_points.append("Recheck discount depth and campaign timing. Promotions may be running on low-demand days.")
    else:
        summary_points.append("Promotion impact is currently neutral in this dataset.")

    holiday_coef = avg_coef["holiday"]
    if holiday_coef > 0:
        summary_points.append("Holiday periods tend to increase demand compared with non-holiday days.")
        action_points.append("Increase stock coverage before holiday windows to avoid stockouts.")
    elif holiday_coef < 0:
        summary_points.append("Holiday periods tend to reduce demand for your current product mix.")
        action_points.append("Use holiday bundles or special pricing to improve conversion during holidays.")
    else:
        summary_points.append("Holiday impact is minor in the current training data.")

    summary_points.append(
        "Month and day-of-week effects confirm seasonality; demand is not uniform across the calendar."
    )

    if understock_count > 0:
        action_points.append("Prioritize replenishment for products with understock alerts this week.")
    if overstock_count > 0:
        action_points.append("Reduce reorder frequency or use markdowns for overstocked products.")

    action_points.append("Review forecast vs actual weekly and retrain with fresh sales data for better accuracy.")

    return {
        "summaryPoints": summary_points[:7],
        "actionPoints": action_points[:6],
    }


def _build_business_insights(
    total_products: int,
    predicted_demand: int,
    understock_count: int,
    overstock_count: int,
    avg_promo_effect: float,
    avg_holiday_effect: float,
) -> list[str]:
    insights = [
        f"Forecast covers {total_products} product(s) with total predicted demand of {predicted_demand} units.",
        f"Risk snapshot: {understock_count} understock alert(s), {overstock_count} overstock alert(s).",
    ]

    if avg_promo_effect > 0:
        insights.append("Promotions are generally contributing positively to demand.")
    elif avg_promo_effect < 0:
        insights.append("Promotion campaigns appear inefficient; optimize timing and targeting.")
    else:
        insights.append("Promotion impact is currently neutral.")

    if avg_holiday_effect > 0:
        insights.append("Holiday periods tend to push demand upward in your data.")
    elif avg_holiday_effect < 0:
        insights.append("Holiday periods tend to suppress demand in your current sales history.")
    else:
        insights.append("Holiday effect is currently low.")

    insights.append("Use Forecast Studio toggles to simulate promotion/holiday scenarios before inventory decisions.")
    insights.append("Check Alert Command Center daily to act early on inventory risks.")
    return insights


def _build_simulation_model(
    product_forecasts: list[ProductForecast],
    shap_importance: dict[str, Any],
) -> dict[str, Any]:
    all_future = np.concatenate([item.future_predictions[:7] for item in product_forecasts if item.future_predictions.size > 0])
    base_demand = int(round(float(all_future.mean()))) if all_future.size > 0 else 0

    promo_effect = float(np.mean([item.coefficient_map["promotion"] for item in product_forecasts])) if product_forecasts else 0.0
    promo_unit_lift = max(round(promo_effect, 2), 0.0)

    prices = [item.latest_price for item in product_forecasts if item.latest_price > 0]
    avg_price = int(round(float(np.mean(prices)))) if prices else 1000

    holiday_weight = float(shap_importance["values"][1]) if shap_importance.get("values") else 0.25
    peak_multiplier = round(1.15 + min(holiday_weight, 0.2), 2)
    low_multiplier = round(max(0.75, 1 - min(holiday_weight, 0.2)), 2)

    return {
        "baseDemand": base_demand,
        "promoUnitLift": promo_unit_lift,
        "averageUnitPrice": avg_price,
        "seasonalityMultiplier": {
            "low": low_multiplier,
            "normal": 1.0,
            "peak": peak_multiplier,
        },
    }


def generate_forecast_payload(
    source_df: pd.DataFrame,
    horizon: int,
    include_promotion: bool,
    include_holidays: bool,
) -> dict[str, Any]:
    if source_df.empty:
        raise ValueError("Uploaded file is empty.")

    cleaned_df = _prepare_dataframe(source_df)
    horizon = max(7, min(horizon, 180))

    product_forecasts: list[ProductForecast] = []
    for product_name, product_frame in cleaned_df.groupby("product", sort=False):
        product_forecasts.append(
            _fit_product_forecast(
                product_name=product_name,
                product_df=product_frame,
                horizon=horizon,
                include_promotion=include_promotion,
                include_holidays=include_holidays,
            )
        )

    if not product_forecasts:
        raise ValueError("No products available for forecasting.")

    history_records: list[dict[str, Any]] = []
    future_records: list[dict[str, Any]] = []
    alerts: list[dict[str, Any]] = []
    coefficient_rows: list[dict[str, float]] = []

    for product_item in product_forecasts:
        history = product_item.history
        for pos, row in enumerate(history.itertuples(index=False)):
            history_records.append(
                {
                    "date": row.date,
                    "actual_sales": float(row.sales),
                    "predicted_sales": float(product_item.in_sample_predictions[pos]),
                    "weekday": int(row.date.dayofweek),
                    "month": int(row.date.month),
                }
            )

        for date_value, predicted in zip(product_item.future_dates, product_item.future_predictions):
            future_records.append(
                {
                    "product": product_item.product,
                    "date": date_value,
                    "predicted_sales": float(predicted),
                }
            )

        alerts.append(_build_alert(product_item, horizon))
        coefficient_rows.append(product_item.coefficient_map)

    history_df = pd.DataFrame(history_records)
    future_df = pd.DataFrame(future_records)

    monthly = (
        history_df.assign(period=history_df["date"].dt.to_period("M").dt.to_timestamp())
        .groupby("period", as_index=False)
        .agg(actual_sales=("actual_sales", "sum"), predicted_sales=("predicted_sales", "sum"))
        .tail(12)
    )
    dashboard_labels = monthly["period"].dt.strftime("%b %y").tolist()
    dashboard_actual = monthly["actual_sales"].round(0).astype(int).tolist()
    dashboard_predicted = monthly["predicted_sales"].round(0).astype(int).tolist()

    future_total = (
        future_df.groupby("date", as_index=False)
        .agg(predicted_sales=("predicted_sales", "sum"))
        .sort_values("date")
    )
    forecast_labels = future_total["date"].dt.strftime("%d %b").tolist()
    forecast_values = future_total["predicted_sales"].round(0).astype(int).tolist()

    weekday_order = pd.Index(range(7), name="weekday")
    weekday_names = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
    weekday_series = (
        history_df.groupby("weekday")["actual_sales"]
        .sum()
        .reindex(weekday_order, fill_value=0)
        .round(0)
        .astype(int)
        .tolist()
    )

    month_order = pd.Index(range(1, 13), name="month")
    month_names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
    month_series = (
        history_df.groupby("month")["actual_sales"]
        .sum()
        .reindex(month_order, fill_value=0)
        .round(0)
        .astype(int)
        .tolist()
    )

    understock_alerts = [item for item in alerts if item["type"] == "Understock"]
    overstock_alerts = [item for item in alerts if item["type"] == "Overstock"]
    balanced_count = max(len(alerts) - len(understock_alerts) - len(overstock_alerts), 0)

    sorted_by_gap = sorted(
        alerts,
        key=lambda row: abs(float(row["stock"]) - float(row["next_demand"])),
        reverse=True,
    )[:8]

    stock_vs_demand = {
        "labels": [str(item["product"]) for item in sorted_by_gap],
        "stock": [int(round(float(item["stock"]))) for item in sorted_by_gap],
        "demand": [int(round(float(item["next_demand"]))) for item in sorted_by_gap],
    }

    risk_summary = [str(item["message"]) for item in sorted_by_gap[:3]]
    alert_rows = [
        {
            "product": str(item["product"]),
            "type": str(item["type"]),
            "severity": str(item["severity"]),
            "message": str(item["message"]),
        }
        for item in sorted_by_gap
    ]

    shap_importance = _build_shap_importance(coefficient_rows)
    avg_promo_effect = float(np.mean([row.get("promotion", 0.0) for row in coefficient_rows])) if coefficient_rows else 0.0
    avg_holiday_effect = float(np.mean([row.get("holiday", 0.0) for row in coefficient_rows])) if coefficient_rows else 0.0
    recommendations = _build_promotion_recommendations(
        understock_count=len(understock_alerts),
        overstock_count=len(overstock_alerts),
        promotion_effect=avg_promo_effect,
        holiday_effect=avg_holiday_effect,
    )
    shap_explanation = _build_shap_explanation(
        shap_importance=shap_importance,
        coefficient_rows=coefficient_rows,
        understock_count=len(understock_alerts),
        overstock_count=len(overstock_alerts),
    )

    now = datetime.now()
    next_run = now.replace(hour=2, minute=0, second=0, microsecond=0)
    if now >= next_run:
        next_run += timedelta(days=1)

    payload = {
        "businessInsights": _build_business_insights(
            total_products=len(product_forecasts),
            predicted_demand=int(round(float(np.sum(forecast_values)))),
            understock_count=len(understock_alerts),
            overstock_count=len(overstock_alerts),
            avg_promo_effect=avg_promo_effect,
            avg_holiday_effect=avg_holiday_effect,
        ),
        "metrics": {
            "totalProducts": len(product_forecasts),
            "predictedDemand": int(round(float(np.sum(forecast_values)))),
            "understockAlerts": len(understock_alerts),
            "overstockAlerts": len(overstock_alerts),
        },
        "dashboard": {
            "labels": dashboard_labels,
            "actualSales": dashboard_actual,
            "predictedSales": dashboard_predicted,
            "riskDistribution": {
                "labels": ["Understock", "Balanced", "Overstock"],
                "values": [len(understock_alerts), balanced_count, len(overstock_alerts)],
            },
        },
        "forecastStudio": {
            "labels": forecast_labels,
            "values": forecast_values,
        },
        "inventory": {
            "stockVsDemand": stock_vs_demand,
            "riskSummary": risk_summary,
        },
        "salesPattern": {
            "weekday": {
                "labels": weekday_names,
                "values": weekday_series,
            },
            "monthly": {
                "labels": month_names,
                "values": month_series,
            },
        },
        "promotionRecommendations": recommendations,
        "shapImportance": shap_importance,
        "shapExplanation": shap_explanation,
        "alerts": alert_rows,
        "scheduler": {
            "frequency": "Daily at 02:00 AM",
            "nextRun": next_run.strftime("%Y-%m-%d %I:%M %p"),
        },
        "simulationModel": _build_simulation_model(product_forecasts, shap_importance),
    }
    return payload
