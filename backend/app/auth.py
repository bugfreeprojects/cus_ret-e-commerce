from __future__ import annotations

import logging
from functools import lru_cache

from fastapi import Depends, Header, HTTPException, status
from supabase import Client, create_client

from .catalog_seed import DEMO_USERS
from .config import Settings, get_settings
from .schemas import AuthenticatedUser


LOGGER = logging.getLogger("dual_portal.auth")


@lru_cache(maxsize=1)
def _get_supabase_auth_client(url: str, anon_key: str) -> Client:
    return create_client(url, anon_key)


async def get_current_user(
    authorization: str | None = Header(default=None, alias="Authorization"),
    x_demo_user_id: str | None = Header(default=None, alias="X-Demo-User-Id"),
    settings: Settings = Depends(get_settings),
) -> AuthenticatedUser:
    token = None
    if authorization and authorization.lower().startswith("bearer "):
        token = authorization.split(" ", 1)[1].strip()

    if token and settings.supabase_enabled and settings.supabase_url and settings.supabase_anon_key:
        try:
            client = _get_supabase_auth_client(settings.supabase_url, settings.supabase_anon_key)
            response = client.auth.get_user(token)
            user = getattr(response, "user", None) or response
            user_id = getattr(user, "id", None)
            email = getattr(user, "email", None)
            if not user_id or not email:
                raise ValueError("Supabase user payload missing id or email.")
            return AuthenticatedUser(id=str(user_id), email=str(email), source="supabase")
        except Exception as error:  # noqa: BLE001
            LOGGER.warning("Supabase token verification failed: %s", error)
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid or expired access token.",
            ) from error

    if settings.demo_auth_enabled and x_demo_user_id:
        selected = next((user for user in DEMO_USERS if user["id"] == x_demo_user_id), None)
        if selected is None:
            selected = DEMO_USERS[0]
        return AuthenticatedUser(id=selected["id"], email=selected["email"], source="demo")

    raise HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Authentication is required.",
    )
