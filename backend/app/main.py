from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from app.core.config import settings

from app.core.database import Base, engine
from app.models import db_models  # noqa: F401  (registers ORM tables)

Base.metadata.create_all(bind=engine)
from sqlalchemy import text

with engine.begin() as conn:
    conn.execute(text("ALTER TABLE products ADD COLUMN IF NOT EXISTS gtin VARCHAR(32)"))
    conn.execute(text("ALTER TABLE products ADD COLUMN IF NOT EXISTS sku VARCHAR(64)"))
    conn.execute(text("CREATE INDEX IF NOT EXISTS ix_products_gtin ON products (gtin)"))
    conn.execute(text("CREATE INDEX IF NOT EXISTS ix_products_sku ON products (sku)"))

app = FastAPI(title=settings.app_name, version="0.1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000", "http://localhost:5173"],
    allow_origin_regex=r"^chrome-extension://.*$",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

from app.api.analyze import router as analyze_router

app.include_router(analyze_router)

@app.get("/health")
def health_check() -> dict:
    return {
        "status": "ok",
        "service": settings.app_name,
        "environment": settings.environment,
    }