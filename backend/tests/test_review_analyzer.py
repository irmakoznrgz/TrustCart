from app.services.review_analyzer import (
    _local_rule_fallback,
    _metadata_only_evaluation,
    _predict_ml_sentiment_score,
)
from app.services.seller_trust import evaluate_product_trust


def test_ml_filter_skips_non_latin_reviews():
    arabic_only = [
        "حلوة لكن عيبها ان مفيش ضوء للشحن",
        "ماشاء الله عليها ربنا يبارك حلوة و زي الفل",
    ]
    assert _predict_ml_sentiment_score(arabic_only) is None
    assert _predict_ml_sentiment_score([]) is None


def test_metadata_only_evaluation_when_zero_reviews(make_product):
    product = make_product(rating=None, reviewCount=0, sellerName=None, sellerScore=None, lang="en")
    breakdown = evaluate_product_trust(product, {"snapshot_count": 0})["breakdown"]

    insights = _metadata_only_evaluation(product, breakdown, lang="en")
    assert "no ratings or reviews" in insights.summary.lower()
    assert insights.sentimentScore == 50


def test_local_rule_fallback_extracts_aspects_and_fit_advice(make_product):
    reviews = [
        "Çok hızlı kargo ve özenli paket, harika kaliteli ürün.",
        "Bir beden büyük almanızı öneririm, kalıbı dar.",
    ]
    product = make_product(rating=4.5, reviewCount=50, lang="tr")
    breakdown = evaluate_product_trust(product, {"snapshot_count": 1})["breakdown"]

    insights_tr = _local_rule_fallback(product, breakdown, reviews, lang="tr")
    insights_en = _local_rule_fallback(product, breakdown, reviews, lang="en")

    assert insights_tr.fitAdvice is not None
    assert "1 beden büyük" in insights_tr.fitAdvice
    assert any("kargo" in p.lower() for p in insights_tr.pros)
    assert "sizing up" in insights_en.fitAdvice.lower()
    assert 0 <= insights_tr.sentimentScore <= 100