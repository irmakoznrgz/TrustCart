import pytest

from app.models.db_models import PriceSnapshot, Product
from app.services.price_history import build_price_summary, extract_external_id


@pytest.mark.parametrize(
    "platform,url,expected",
    [
        (
            "trendyol",
            "https://www.trendyol.com/elle/kahve-bot-p-1208698613?boutiqueId=61",
            "1208698613",
        ),
        (
            "hepsiburada",
            "https://www.hepsiburada.com/elle-kahve-bot-p-HBCV0000L15KZ5",
            "HBCV0000L15KZ5",
        ),
        (
            "amazon",
            "https://www.amazon.com.tr/Oral-B/dp/B0B51CWCN7/ref=zg_bs_g",
            "B0B51CWCN7",
        ),
        (
            "n11",
            "https://www.n11.com/urun/casio-ae-1200whd-1avdf-erkek-kol-saati-967425?magaza=isvicresaat",
            "967425",
        ),
    ],
)
def test_extract_external_id_per_platform(platform, url, expected):
    assert extract_external_id(platform, url) == expected


def test_build_price_summary_tracks_deal_in_tr_and_en(db_session):
    prod = Product(
        platform="trendyol",
        external_id="999",
        url="https://www.trendyol.com/x-p-999",
        title="Test Ürün",
        currency="TRY",
    )
    db_session.add(prod)
    db_session.flush()
    db_session.add_all(
        [
            PriceSnapshot(product_id=prod.id, price=1000.0),
            PriceSnapshot(product_id=prod.id, price=1000.0),
            PriceSnapshot(product_id=prod.id, price=800.0),
        ]
    )
    db_session.commit()

    summary_tr = build_price_summary(db_session, prod, 0, 5, lang="tr")
    summary_en = build_price_summary(db_session, prod, 0, 5, lang="en")

    assert summary_tr["min_price"] == 800.0
    assert summary_tr["max_price"] == 1000.0
    assert "Avantajlı" in summary_tr["price_status"]
    assert "Good deal" in summary_en["price_status"]