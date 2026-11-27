from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from backend.config import settings
from backend.routes.core import router as core_router
from backend.routes.ai import router as ai_router
from backend.routes.extended import router as extended_router

app = FastAPI(
    title="SplitSmart API",
    description="Authenticated expense sharing and group management API",
    version="2.1.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        settings.frontend_url,
        "http://localhost:5500",
        "http://127.0.0.1:5500",
    ],
    allow_credentials=True,
    allow_methods=["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)

app.include_router(core_router)
app.include_router(ai_router)
app.include_router(extended_router)


@app.get("/")
def home():
    return {"app": "SplitSmart", "status": "running", "api_version": "2.1.0"}


@app.get("/health")
def health():
    return {"status": "healthy"}


@app.get("/config-check")
def config_check():
    return {
        "supabase_url_configured": bool(settings.supabase_url),
        "supabase_publishable_key_configured": bool(settings.supabase_publishable_key),
        "ai_provider_configured": bool(settings.gemini_api_key or settings.openai_api_key),
    }
