from app.models.schemas import ExtractedProduct, TrustBreakdown

# Empirical Bayes priors (5-star scale)
PRIOR_MEAN_RATING = 3.85
PRIOR_REVIEW_WEIGHT = 30


def _clamp(value: float, low: float = 0.0, high: float = 100.0) -> int:
    return int(round(max(low, min(high, value))))


def compute_bayesian_rating(rating: float | None, review_count: int | None) -> float:
    if rating is None or rating <= 0:
        return PRIOR_MEAN_RATING
    v = max(0, review_count or 0)
    adjusted = (v * rating + PRIOR_REVIEW_WEIGHT * PRIOR_MEAN_RATING) / (
        v + PRIOR_REVIEW_WEIGHT
    )
    return round(adjusted, 2)


def evaluate_product_trust(payload: ExtractedProduct, db_stats: dict) -> dict:
    signals: list[str] = []
    review_count = payload.reviewCount or 0

    # 1. Product Statistical Score (Empirical Bayes + Sample Size Confidence)
    bayesian_rating = compute_bayesian_rating(payload.rating, review_count)
    product_score = _clamp(((bayesian_rating - 1.0) / 4.0) * 100)

    if review_count >= 100:
        sample_confidence = "HIGH"
        signals.append(f"High statistical confidence ({review_count} reviews).")
    elif review_count >= 25:
        sample_confidence = "MEDIUM"
        signals.append(f"Moderate sample size ({review_count} reviews).")
    else:
        sample_confidence = "LOW"
        signals.append(
            f"Low review count ({review_count}); Bayesian shrinkage applied to rating."
        )

    # 2. Seller Reliability Score
    if payload.sellerScore is not None:
        seller_base = (payload.sellerScore / 10.0) * 100
        signals.append(f"Seller score: {payload.sellerScore}/10.")
    else:
        seller_base = 65.0  # Conservative prior when seller rating is unavailable
        signals.append("Seller score unavailable; conservative baseline used.")

    if payload.isOfficialSeller:
        seller_base += 10.0
        signals.append("Verified official/authorized seller badge detected.")

    seller_score = _clamp(seller_base)

    # 3. Price Fairness & Discount Integrity Score
    price_score = 70.0
    if payload.priceBadge:
        price_score += 15.0
        signals.append(f"Platform badge detected: {payload.priceBadge}.")

    if payload.price and payload.originalPrice and payload.originalPrice > payload.price:
        discount_pct = ((payload.originalPrice - payload.price) / payload.originalPrice) * 100
        if discount_pct > 65:
            price_score -= 12.0
            signals.append(
                f"Suspiciously steep stated discount ({discount_pct:.0f}%); possible anchor pricing."
            )
        elif discount_pct >= 10:
            price_score += 10.0
            signals.append(f"Active discount of {discount_pct:.0f}% vs. listed original price.")

    # Cross-check against our independent PostgreSQL price history when available
    avg_price = db_stats.get("avg_price")
    if payload.price and avg_price and db_stats.get("snapshot_count", 0) >= 2:
        diff_pct = ((payload.price - avg_price) / avg_price) * 100
        if diff_pct <= -5:
            price_score += 15.0
            signals.append(f"Price is {abs(diff_pct):.1f}% below our tracked average.")
        elif diff_pct >= 8:
            price_score -= 20.0
            signals.append(f"Price is {diff_pct:.1f}% above our tracked average (inflated).")

    price_score_int = _clamp(price_score)

    # 4. Weighted Composite Trust Score
    composite = _clamp(
        0.45 * product_score + 0.30 * seller_score + 0.25 * price_score_int
    )

    if composite >= 75 and sample_confidence != "LOW":
        verdict = "BUY_NOW"
    elif composite >= 55:
        verdict = "WAIT"
    else:
        verdict = "RISKY"

    breakdown = TrustBreakdown(
        bayesianRating=bayesian_rating,
        productScore=product_score,
        sellerScore=seller_score,
        priceScore=price_score_int,
        sampleConfidence=sample_confidence,
        signals=signals,
    )

    return {
        "trust_score": composite,
        "verdict": verdict,
        "breakdown": breakdown,
    }