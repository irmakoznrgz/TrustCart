from app.models.db_models import Product
from app.services.product_matcher import find_matching_alternatives


def _add_db_product(db_session, **kwargs) -> Product:
    defaults = {
        "platform": "hepsiburada",
        "external_id": "EXT1",
        "url": "https://example.com/p1",
        "title": "Örnek Ürün",
        "brand": "Casio",
        "gtin": None,
        "sku": None,
        "latest_price": 3000.0,
        "currency": "TRY",
        "latest_seller": "Mağaza",
        "latest_rating": 4.8,
        "latest_review_count": 100,
    }
    defaults.update(kwargs)
    product = Product(**defaults)
    db_session.add(product)
    db_session.commit()
    db_session.refresh(product)
    return product


def test_exact_gtin_match_has_top_priority(db_session):
    curr = _add_db_product(
        db_session,
        platform="trendyol",
        external_id="T1",
        title="Casio Erkek Kol Saati Gümüş",
        brand="Casio",
        gtin="4971850968733",
        latest_price=3000.0,
    )
    _add_db_product(
        db_session,
        platform="n11",
        external_id="N1",
        title="AE-1200WHD Çelik Kordon Dijital Saat",
        brand="Casio",
        gtin="4971850968733",
        latest_price=2750.0,
    )

    matches = find_matching_alternatives(db_session, curr)
    assert len(matches) == 1
    assert matches[0]["matchReason"] == "GTIN"
    assert matches[0]["similarity"] == 1.0
    assert matches[0]["priceDiff"] == -250.0


def test_model_code_match_works_across_different_titles(db_session):
    curr = _add_db_product(
        db_session,
        platform="n11",
        external_id="N10",
        title="Casio AE-1200WHD-1AVDF Erkek Kol Saati",
        brand="Casio",
        latest_price=2950.0,
    )
    _add_db_product(
        db_session,
        platform="amazon",
        external_id="A10",
        title="CASIO AE-1200WHD-1AVDF Çelik Kordon Retro Saat",
        brand="Casio",
        latest_price=2800.0,
    )

    matches = find_matching_alternatives(db_session, curr)
    assert len(matches) == 1
    assert matches[0]["matchReason"] == "MODEL_CODE"
    assert matches[0]["platform"] == "amazon"


def test_loose_brand_only_products_are_rejected(db_session):
    curr = _add_db_product(
        db_session,
        platform="trendyol",
        external_id="T20",
        title="Elle Kahve Deri Kadın Bot",
        brand="Elle",
        latest_price=4283.94,
    )
    _add_db_product(
        db_session,
        platform="hepsiburada",
        external_id="HB20",
        title="Elle Siyah Deri Kadın Topuklu Fermuarlı Çizme",
        brand="Elle",
        latest_price=6839.94,
    )

    matches = find_matching_alternatives(db_session, curr)
    assert matches == []


def test_different_brands_and_unit_tokens_do_not_false_match(db_session):
    curr = _add_db_product(
        db_session,
        platform="amazon",
        external_id="A30",
        title="Ocean Methyl B12 100ml Dilaltı Sprey",
        brand="Ocean",
        latest_price=297.0,
    )
    _add_db_product(
        db_session,
        platform="trendyol",
        external_id="T30",
        title="Venatura Methyl B12 100ml Dilaltı Sprey",
        brand="Venatura",
        latest_price=310.0,
    )
    _add_db_product(
        db_session,
        platform="n11",
        external_id="N30",
        title="Ocean D3 Vitamini 100ml Sprey",
        brand="Ocean",
        latest_price=240.0,
    )

    matches = find_matching_alternatives(db_session, curr)
    assert matches == []