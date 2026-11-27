from fastapi import Depends, Header, HTTPException
from supabase import Client
from backend.database import get_user_client

class AuthContext:
    def __init__(self, user_id: str, client: Client, access_token: str):
        self.user_id = user_id
        self.client = client
        self.access_token = access_token

async def require_user(authorization: str | None = Header(default=None)) -> AuthContext:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(status_code=401, detail="Sign in to continue.")
    token = authorization.split(" ", 1)[1].strip()
    if not token:
        raise HTTPException(status_code=401, detail="Missing access token.")
    try:
        client = get_user_client(token)
        result = client.auth.get_user(token)
        user = result.user
        if not user:
            raise ValueError("No authenticated user")
        return AuthContext(str(user.id), client, token)
    except Exception:
        raise HTTPException(status_code=401, detail="Your session is invalid or expired. Please sign in again.")
