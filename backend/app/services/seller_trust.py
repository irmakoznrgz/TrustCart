import math

from app.models.schemas import ExtractedProduct, TrustBreakdown

PRIOR_RATING = 3.85
PRIOR_WEIGHT = 30


def _detect_price_spike_and_drop(prices: list[float]) -> bool:
    """Detects pre-campaign inflation: price spikes >= 20% then drops back near baseline."""
    if len(prices) < 3:
        return False

    current = prices[-1]
    peak = max(prices[:-1])
    peak_idx = prices[:-1].index(peak)
    if peak_idx == 0:
        return False

    earlier_min = min(prices[:peak_idx])
    if earlier_min <= 0:
        return False

    spiked = peak >= earlier_min * 1.20
    dropped_back = current <= peak * 0.85 and current >= earlier_min * 0.92
    return spiked and dropped_back


def evaluate_product_trust(product: ExtractedProduct, db_stats: dict) -> dict:
    is_en = product.lang == "en"
    signals: list[str] = []

    raw_rating = product.rating
    review_count = product.reviewCount or 0

    # 1. Empirical Bayes rating + approximate 95% confidence band
    if raw_rating is not None and review_count > 0:
        bayes_rating = (review_count * raw_rating + PRIOR_WEIGHT * PRIOR_RATING) / (
            review_count + PRIOR_WEIGHT
        )
    else:
        bayes_rating = PRIOR_RATING

    se = 1.15 / math.sqrt(review_count + 4)
    ci_low = max(1.0, round(bayes_rating - 1.96 * se, 2))
    ci_high = min(5.0, round(bayes_rating + 1.96 * se, 2))
    bayes_rating = round(bayes_rating, 2)

    if review_count >= 100:
        confidence = "HIGH"
        base_margin = 3
    elif review_count >= 25:
        confidence = "MEDIUM"
        base_margin = 7
    else:
        confidence = "LOW"
        base_margin = 14

    product_score = int(round((bayes_rating / 5.0) * 100))
    if review_count == 0:
        product_score = min(product_score, 60)

    # 2. Seller reliability score
    missing_seller_score = product.sellerScore is None
    if product.sellerScore is not None:
        seller_score = int(round((product.sellerScore / 10.0) * 100))
    else:
        seller_score = 65
        signals.append(
            "Seller score unavailable; conservative baseline applied."
            if is_en
            else "Satıcı puanı okunamadı; ihtiyatlı taban puan uygulandı."
        )

    if product.isOfficialSeller:
        seller_score = min(100, seller_score + 10)
        signals.append(
            "Official / authorized seller verified."
            if is_en
            else "Yetkili / resmi satıcı doğrulandı."
        )

    # 3. Price fairness & fake-discount detection
    price_score = 70
    fake_discount_suspected = False
    prices: list[float] = db_stats.get("prices") or []
    snapshot_count = db_stats.get("snapshot_count", 0)

    if product.priceBadge:
        price_score += 15
        signals.append(
            f"Lowest-price badge detected ({product.priceBadge})."
            if is_en
            else f"Düşük fiyat rozeti tespit edildi ({product.priceBadge})."
        )

    if product.price and product.originalPrice and product.originalPrice > product.price:
        disc_pct = ((product.originalPrice - product.price) / product.originalPrice) * 100
        avg_price = db_stats.get("avg_price")

        if disc_pct > 65:
            fake_discount_suspected = True
            price_score -= 15
            signals.append(
                f"Suspiciously high anchor discount ({disc_pct:.0f}%)."
                if is_en
                else f"Şüpheli derecede yüksek liste indirimi (%{disc_pct:.0f})."
            )
        elif snapshot_count >= 3 and avg_price and product.originalPrice > avg_price * 1.35:
            fake_discount_suspected = True
            price_score -= 12
            signals.append(
                "Strikethrough price is significantly above tracked average."
                if is_en
                else "Üstü çizili fiyat, takip edilen ortalamanın belirgin şekilde üzerinde."
            )
        elif disc_pct >= 10:
            price_score += 10

    if _detect_price_spike_and_drop(prices):
        fake_discount_suspected = True
        price_score -= 15
        signals.append(
            "Price spiked before dropping back (possible artificial discount)."
            if is_en
            else "Fiyat önce şişirilip sonra düşürülmüş görünüyor (yapay indirim şüphesi)."
        )

    if snapshot_count >= 2 and product.price and db_stats.get("avg_price"):
        avg_price = db_stats["avg_price"]
        diff_pct = ((product.price - avg_price) / avg_price) * 100
        if diff_pct <= -5 and not fake_discount_suspected:
            price_score += 15
        elif diff_pct >= 8:
            price_score -= 15

    price_score = max(10, min(100, price_score))

    # 4. Composite score & uncertainty margin
    trust_score = int(
        round(product_score * 0.45 + seller_score * 0.30 + price_score * 0.25)
    )
    trust_score = max(0, min(100, trust_score))

    trust_margin = base_margin
    if missing_seller_score:
        trust_margin += 4
    if snapshot_count < 2:
        trust_margin += 3
    trust_margin = min(22, trust_margin)

    # 5. Verdict & explicit low-data warning
    low_data_warning = None
    if review_count < 25:
        low_data_warning = (
            f"Limited review data ({review_count} ratings). Score carries a ±{trust_margin} uncertainty margin."
            if is_en
            else f"Sınırlı veri ({review_count} değerlendirme). Skor ±{trust_margin} puan belirsizlik payı içerir."
        )
    elif snapshot_count < 2:
        low_data_warning = (
            "First price observation — historical price trend is not yet available."
            if is_en
            else "İlk fiyat kaydı — geçmiş fiyat trendi henüz oluşmadı."
        )

    if fake_discount_suspected and trust_score >= 75:
        verdict = "WAIT"
    elif trust_score >= 75 and confidence != "LOW":
        verdict = "BUY_NOW"
    elif trust_score >= 55:
        verdict = "WAIT"
    else:
        verdict = "RISKY"

    breakdown = TrustBreakdown(
        bayesianRating=bayes_rating,
        ratingCiLow=ci_low,
        ratingCiHigh=ci_high,
        trustMargin=trust_margin,
        productScore=product_score,
        sellerScore=seller_score,
        priceScore=price_score,
        sampleConfidence=confidence,
        fakeDiscountSuspected=fake_discount_suspected,
        lowDataWarning=low_data_warning,
        signals=signals,
    )

    return {
        "verdict": verdict,
        "trust_score": trust_score,
        "breakdown": breakdown,
    }