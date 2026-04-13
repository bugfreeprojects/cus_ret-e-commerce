# Dual-Portal AI Commerce

The project now includes:
- Retailer portal frontend with forecasting dashboards
- Customer portal frontend with unified seller comparison
- FastAPI backend for products, sellers, cart, orders, forecasts, session, and Razorpay order creation
- Supabase-ready schema and Row Level Security policies
- Local demo repository fallback so the app still runs without Supabase during development

## Folder Structure

```text
.
|-- frontend
|   |-- index.html
|   |-- assets
|   |   |-- css
|   |   |   `-- styles.css
|   |   |-- i18n
|   |   `-- js
|   `-- static
|       `-- images
`-- backend
    |-- .env.example
    |-- requirements.txt
    |-- data
    |   `-- sample_data.csv
    |-- ml_models
    |-- supabase
    |   `-- schema.sql
    `-- app
        |-- auth.py
        |-- catalog_seed.py
        |-- config.py
        |-- forecast_engine.py
        |-- main.py
        |-- payments.py
        |-- repositories.py
        `-- schemas.py
```

## Backend APIs

### Catalog
- `GET /api/products`
- `GET /api/products/{id}`
- `GET /api/sellers/{product_id}`

### Session / Auth-aware UI support
- `GET /api/session`

### Cart and Orders
- `POST /api/cart/add`
- `GET /api/cart`
- `POST /api/orders/create`

### Payments
- `POST /api/payments/create-order`
- `POST /api/payments/create-intent` (compatibility alias)
- `POST /api/payments/webhook`

### Forecast
- `GET /api/forecast/sales`
- `GET /api/forecast/alerts`
- `GET /api/forecast/suggestions`
- `GET /api/forecast/default`
- `POST /api/forecast/upload`

## Security Model

### Confidentiality
- Supabase Auth bearer token support on protected endpoints
- Razorpay key secret and webhook secret stay server-side only
- Environment-driven configuration via `backend/.env`
- Demo auth can be disabled in production with `DEMO_AUTH_ENABLED=false`

### Integrity
- Pydantic request validation on cart and order writes
- Server-side stock checks before cart and order creation
- Order creation verifies Razorpay checkout signatures before accepting payment-linked orders
- Supabase schema uses foreign keys, unique constraints, and numeric checks
- Row Level Security policies restrict customer cart/order access to the owner

### Availability
- FastAPI error handling with clear HTTP status codes
- Local in-memory fallback repository for development when Supabase is not configured
- Forecast APIs preserve the current CSV/XLS/XLSX flow so retailer demos continue to work

## Supabase Setup

1. Create a Supabase project.
2. Open the SQL editor.
3. Run [schema.sql](backend/supabase/schema.sql).
4. Copy `backend/.env.example` to `backend/.env`.
5. Fill in:
   - `SUPABASE_URL`
   - `SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY`
6. Create users through Supabase Auth. The trigger in `schema.sql` inserts matching rows into `public.users` automatically.
7. Set `role` in `auth.users.raw_user_meta_data` at signup or update `public.users.role` after account creation.

## Razorpay Setup

1. Add these values to `backend/.env`:
   - `RAZORPAY_KEY_ID`
   - `RAZORPAY_KEY_SECRET`
   - `RAZORPAY_WEBHOOK_SECRET`
2. Create a Razorpay order from `POST /api/payments/create-order`.
3. Pass the returned `razorpay_order_id` into Razorpay Checkout on the frontend.
4. After checkout, send `razorpay_order_id`, `razorpay_payment_id`, and `razorpay_signature` to `POST /api/orders/create`.
5. Point your Razorpay webhook to `/api/payments/webhook`.
6. The backend verifies both checkout signatures and webhook signatures before marking orders as paid.

## Local Development Mode

If Supabase keys are missing, the backend automatically uses realistic in-memory seed data.

Demo users:
- Customer: `11111111-1111-1111-1111-111111111111`
- Retailer Alpha: `22222222-2222-2222-2222-222222222222`
- Retailer Beta: `33333333-3333-3333-3333-333333333333`

You can emulate an authenticated demo user with request headers:
- `X-Demo-User-Id: 11111111-1111-1111-1111-111111111111`
- or a retailer id for retailer-only forecast endpoints

## Run Instructions

1. Install Python 3.10+.
2. Install dependencies:

```bash
pip install -r backend/requirements.txt
```

3. Optional: copy env file.

```bash
copy backend\.env.example backend\.env
```

4. Start the backend:

```bash
cd backend
uvicorn app.main:app --reload --port 8000
```

5. Open:

```text
http://127.0.0.1:8000
```

## Notes

- Frontend and backend are served together by FastAPI.
- Public catalog APIs work without Supabase.
- Protected APIs are ready for Supabase Auth tokens and RLS-backed data access.
- The frontend portal selector still exists, and `GET /api/session` now provides the backend role signal needed for login-based portal routing.
- Razorpay integration is backend-ready; the checkout frontend still needs the Razorpay Checkout script wiring.
