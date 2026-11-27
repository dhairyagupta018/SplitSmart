from functools import lru_cache
from supabase import create_client, Client
from backend.config import settings

@lru_cache(maxsize=1)
def get_public_client() -> Client:
    return create_client(settings.supabase_url, settings.supabase_publishable_key)

def get_user_client(access_token: str) -> Client:
    """Create a Supabase client whose PostgREST requests run as the signed-in user."""
    client = create_client(settings.supabase_url, settings.supabase_publishable_key)
    client.postgrest.auth(access_token)
    return client
