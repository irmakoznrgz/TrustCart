from app.services.seller_trust import _detect_price_spike_and_drop, evaluate_product_trust


def test_low_review_perfect_rating_never_gets_buy_now(make_product):
    product = make_product(
        rating=5.0,
        reviewCount=3,
        sellerScore=10.0,
        isOfficialSeller=True,
        priceBadge="Son 14 Günün En Düşük Fiyatı",
    )
    result = evaluate_product_trust(product, {"snapshot_count": 1, "prices": [1000.0]})
    breakdown = result["breakdown"]

    assert breakdown.sampleConfidence == "LOW"
    assert breakdown.bayesianRating < 4.2
    assert breakdown.lowDataWarning is not None
    assert result["verdict"] == "WAIT"


def test_confidence_interval_narrows_with_more_reviews(make_product):
    few = make_product(rating=4.5, reviewCount=5)
    many = make_product(rating=4.5, reviewCount=500)

    b_few = evaluate_product_trust(few, {"snapshot_count": 1})["breakdown"]
    b_many = evaluate_product_trust(many, {"snapshot_count": 1})["breakdown"]

    width_few = b_few.ratingCiHigh - b_few.ratingCiLow
    width_many = b_many.ratingCiHigh - b_many.ratingCiLow

    assert width_few > width_many
    assert b_few.trustMargin > b_many.trustMargin


def test_high_confidence_good_product_gets_buy_now(make_product):
    product = make_product(
        rating=4.7,
        reviewCount=500,
        sellerScore=9.5,
        isOfficialSeller=True,
        price=900.0,
        originalPrice=1100.0,
    )
    stats = {
        "snapshot_count": 3,
        "prices": [1050.0, 1000.0, 900.0],
        "avg_price": 983.33,
    }
    result = evaluate_product_trust(product, stats)

    assert result["verdict"] == "BUY_NOW"
    assert result["trust_score"] >= 75
    assert result["breakdown"].fakeDiscountSuspected is False


def test_suspicious_anchor_discount_flags_fake_and_caps_verdict(make_product):
    product = make_product(
        rating=4.6,
        reviewCount=714,
        sellerScore=9.8,
        isOfficialSeller=True,
        price=297.0,
        originalPrice=2970.0,
        lang="en",
    )
    result = evaluate_product_trust(product, {"snapshot_count": 1, "prices": [297.0]})
    breakdown = result["breakdown"]

    assert breakdown.fakeDiscountSuspected is True
    assert result["verdict"] == "WAIT"
    assert any("anchor discount" in s.lower() for s in breakdown.signals)


def test_spike_and_drop_price_pattern_detection():
    # Pre-campaign inflation then drop back near baseline
    assert _detect_price_spike_and_drop([1000.0, 1300.0, 1020.0]) is True
    # Too few points
    assert _detect_price_spike_and_drop([1000.0, 1200.0]) is False
    # Normal steady decline from initial price
    assert _detect_price_spike_and_drop([1500.0, 1200.0, 1000.0]) is False
    # Genuine discount without prior spike
    assert _detect_price_spike_and_drop([1000.0, 1000.0, 800.0]) is False


def test_spike_and_drop_marks_fake_discount_in_trust_result(make_product):
    product = make_product(rating=4.6, reviewCount=200, sellerScore=9.0, price=1020.0)
    stats = {
        "snapshot_count": 3,
        "prices": [1000.0, 1300.0, 1020.0],
        "avg_price": 1106.67,
    }
    result = evaluate_product_trust(product, stats)

    assert result["breakdown"].fakeDiscountSuspected is True
    assert result["verdict"] != "BUY_NOW"


def test_poor_product_and_seller_returns_risky(make_product):
    product = make_product(
        rating=2.0,
        reviewCount=200,
        sellerScore=4.0,
        isOfficialSeller=False,
        price=1200.0,
    )
    stats = {
        "snapshot_count": 3,
        "prices": [1000.0, 1000.0, 1200.0],
        "avg_price": 1066.67,
    }
    result = evaluate_product_trust(product, stats)

    assert result["verdict"] == "RISKY"
    assert result["trust_score"] < 55