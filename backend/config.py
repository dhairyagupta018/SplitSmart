from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT_DIR = Path(__file__).resolve().parent.parent

class Settings(BaseSettings):
    supabase_url: str
    supabase_publishable_key: str
    supabase_secret_key: str = ""
    gemini_api_key: str = ""
    openai_api_key: str = ""
    app_secret_key: str
    frontend_url: str = "http://127.0.0.1:5500"
    backend_url: str = "http://127.0.0.1:8010"
    model_config = SettingsConfigDict(env_file=ROOT_DIR / ".env", extra="ignore")

settings = Settings()
