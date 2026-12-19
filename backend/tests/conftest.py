import sys
from pathlib import Path

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.models.db_models import Base  # noqa: E402
from app.models.schemas import ExtractedProduct  # noqa: E402


@pytest.fixture()
def db_session():
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(bind=engine)
    TestingSession = sessionmaker(bind=engine)
    session = TestingSession()
    try:
        yield session
    finally:
        session.close()
        engine.dispose()


@pytest.fixture()
def make_product():
    def _factory(**overrides) -> ExtractedProduct:
        defaults = {
            "platform": "trendyol",
            "url": "https://www.trendyol.com/marka/ornek-urun-p-123456",
            "title": "Örnek Ürün Başlığı",
            "brand": "ÖrnekMarka",
            "price": 1000.0,
            "originalPrice": None,
            "priceBadge": None,
            "currency": "TRY",
            "sellerName": "Örnek Satıcı",
            "sellerScore": 9.0,
            "isOfficialSeller": False,
            "rating": 4.5,
            "reviewCount": 120,
            "reviews": [],
            "extractedAt": "2026-12-19T12:00:00Z",
            "lang": "tr",
            "gtin": None,
            "sku": None,
        }
        defaults.update(overrides)
        return ExtractedProduct(**defaults)

    return _factory