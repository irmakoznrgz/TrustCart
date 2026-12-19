import re
from datetime import datetime, timedelta, timezone
from pathlib import Path

from google import genai
from google.genai import types
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.models.db_models import LocalizedAnalysisCache
from app.models.schemas import ExtractedProduct, ReviewInsights, TrustBreakdown

try:
    import joblib
except ImportError:
    joblib = None

CACHE_TTL_HOURS = 72

_ML_MODEL_PATH = (
    Path(__file__).resolve().parents[3] / "ml" / "artifacts" / "turkish_sentiment_v1.joblib"
)
_CACHED_ML_MODEL = None
_ML_LOAD_ATTEMPTED = False

ASPECT_RULES = {
    "kargo": {
        "pos": ["hızlı kargo", "özenli paket", "sağlam geldi", "paketleme güzel", "sorunsuz ulaştı"],
        "neg": ["geç geldi", "kargo kötü", "hasarlı", "ezilmiş", "yırtık", "özensiz paket"],
        "pro_tr": "Hızlı kargo ve özenli paketleme",
        "con_tr": "Kargo gecikmesi veya paketleme şikayetleri",
        "pro_en": "Fast shipping and careful packaging",
        "con_en": "Shipping delays or packaging complaints",
    },
    "kalite": {
        "pos": ["orijinal", "kaliteli", "harika", "bayıldım", "çok güzel", "sağlam", "memnun"],
        "neg": ["kalitesiz", "defolu", "sahte", "bozuk", "iade ettim", "kötü", "pişman", "yırtıldı"],
        "pro_tr": "Malzeme ve ürün kalitesinden memnuniyet yüksek",
        "con_tr": "Kalite, defo veya beklentiyi karşılamama şikayetleri",
        "pro_en": "High satisfaction with material and build quality",
        "con_en": "Complaints about quality, defects, or unmet expectations",
    },
    "fiyat": {
        "pos": ["fiyat performans", "fiyatına göre", "değer", "uygun fiyat", "indirimde"],
        "neg": ["pahalı", "fiyatını hak etmiyor", "değmez"],
        "pro_tr": "Fiyat/performans açısından olumlu değerlendirmeler",
        "con_tr": "Fiyatının yüksek bulunduğuna dair yorumlar",
        "pro_en": "Positive feedback on price-to-performance ratio",
        "con_en": "Users find the price relatively high",
    },
}


class _GeminiInsightsPayload(BaseModel):
    summary: str = Field(description="Concise 2-sentence objective buying summary.")
    pros: list[str] = Field(description="Up to 3 most frequently praised pros.")
    cons: list[str] = Field(description="Up to 3 most frequently mentioned cons.")
    chronicIssues: list[str] = Field(
        description="Recurring chronic issues (shipping, defect, odor, sizing, etc.)."
    )
    fitAdvice: str | None = Field(
        default=None,
        description="Sizing/fit advice for apparel/footwear if mentioned, otherwise null.",
    )
    sentimentScore: int = Field(
        ge=0, le=100, description="Overall customer satisfaction score from 0 to 100."
    )


def _predict_ml_sentiment_score(review_texts: list[str]) -> int | None:
    global _CACHED_ML_MODEL, _ML_LOAD_ATTEMPTED
    if joblib is None:
        return None

    if not _ML_LOAD_ATTEMPTED:
        _ML_LOAD_ATTEMPTED = True
        if _ML_MODEL_PATH.exists():
            try:
                _CACHED_ML_MODEL = joblib.load(_ML_MODEL_PATH)
            except Exception as exc:
                print(f"[ML Model Load Skipped] {exc}")

    if _CACHED_ML_MODEL is None or not review_texts:
        return None

    try:
        latin_reviews = [
            t
            for t in review_texts
            if len(re.findall(r"[a-zA-ZçğıöşüÇĞİÖŞÜ]", t)) >= max(5, len(t) * 0.4)
        ]
        if not latin_reviews:
            return None

        cleaned = [
            re.sub(r"\s+", " ", t.replace("İ", "i").replace("I", "ı").lower()).strip()
            for t in latin_reviews
        ]
        probs = _CACHED_ML_MODEL.predict_proba(cleaned)[:, 1]
        avg_prob = float(sum(probs) / len(probs))
        return max(5, min(98, int(round(avg_prob * 100))))
    except Exception:
        return None


def _metadata_only_evaluation(
    product: ExtractedProduct, breakdown: TrustBreakdown, lang: str
) -> ReviewInsights:
    is_en = lang == "en"
    review_count = product.reviewCount or 0
    pros: list[str] = []
    cons: list[str] = []
    parts: list[str] = []

    if review_count == 0 and not product.rating:
        parts.append(
            "There are no ratings or reviews for this product yet."
            if is_en
            else "Bu ürün için henüz hiç değerlendirme veya yorum yok."
        )
        cons.append(
            "No customer ratings available yet"
            if is_en
            else "Henüz kullanıcı değerlendirmesi bulunmuyor"
        )
        sentiment_score = 50
    else:
        rating_str = f"{product.rating}/5" if product.rating else ("N/A" if is_en else "belirsiz")
        parts.append(
            f"Written reviews could not be read, but the product holds {rating_str} across {review_count} ratings."
            if is_en
            else f"Yazılı yorum okunamadı; ancak {review_count} değerlendirmede {rating_str} puana sahip."
        )
        sentiment_score = breakdown.productScore
        if product.rating and product.rating >= 4.3 and review_count >= 20:
            pros.append(
                f"Strong customer rating ({product.rating}/5, {review_count} ratings)"
                if is_en
                else f"Yüksek kullanıcı puanı ({product.rating}/5, {review_count} değerlendirme)"
            )
        elif product.rating and product.rating < 3.8:
            cons.append(
                f"Below-average rating ({product.rating}/5)"
                if is_en
                else f"Ortalama puan düşük ({product.rating}/5)"
            )

    if product.isOfficialSeller:
        pros.append(
            "Authorized / official seller badge"
            if is_en
            else "Yetkili / resmi satıcı güvencesi"
        )
        parts.append(
            f"Seller ({product.sellerName or 'Official store'}) carries an official seller badge."
            if is_en
            else f"Satıcı ({product.sellerName or 'Resmi mağaza'}) yetkili satıcı rozetine sahip."
        )
    elif product.sellerScore is not None:
        if product.sellerScore >= 9.0:
            pros.append(
                f"High seller rating ({product.sellerScore}/10)"
                if is_en
                else f"Yüksek satıcı puanı ({product.sellerScore}/10)"
            )
            parts.append(
                f"Seller score ({product.sellerScore}/10) indicates strong reliability."
                if is_en
                else f"Satıcı puanı ({product.sellerScore}/10) güven veriyor."
            )
        elif product.sellerScore < 8.0:
            cons.append(
                f"Low seller rating ({product.sellerScore}/10)"
                if is_en
                else f"Düşük satıcı puanı ({product.sellerScore}/10)"
            )
            parts.append(
                f"Seller score ({product.sellerScore}/10) is below average."
                if is_en
                else f"Satıcı puanı ({product.sellerScore}/10) ortalamanın altında."
            )
    elif product.sellerName:
        parts.append(
            f"Seller: {product.sellerName}."
            if is_en
            else f"Satıcı bilgisi: {product.sellerName}."
        )

    if product.price and product.originalPrice and product.originalPrice > product.price:
        disc = round(((product.originalPrice - product.price) / product.originalPrice) * 100)
        if 10 <= disc <= 65:
            pros.append(
                f"{disc}% discount vs. listed price"
                if is_en
                else f"Liste fiyatına göre %{disc} indirim"
            )
            parts.append(
                f"Currently {disc}% off its listed original price."
                if is_en
                else f"Liste fiyatına göre %{disc} indirimli görünüyor."
            )

    return ReviewInsights(
        summary=" ".join(parts),
        pros=pros[:3],
        cons=cons[:3],
        chronicIssues=[],
        fitAdvice=None,
        sentimentScore=max(15, min(95, sentiment_score)),
        cached=False,
    )


def _local_rule_fallback(
    product: ExtractedProduct,
    breakdown: TrustBreakdown,
    review_texts: list[str],
    lang: str,
) -> ReviewInsights:
    is_en = lang == "en"
    lower_reviews = [r.lower() for r in review_texts]
    pros: list[str] = []
    cons: list[str] = []
    chronic: list[str] = []
    pos_hits = 0
    neg_hits = 0
    min_hits = 1 if len(review_texts) <= 3 else 2

    pro_key = "pro_en" if is_en else "pro_tr"
    con_key = "con_en" if is_en else "con_tr"

    for rule in ASPECT_RULES.values():
        p_count = sum(1 for r in lower_reviews if any(k in r for k in rule["pos"]))
        n_count = sum(1 for r in lower_reviews if any(k in r for k in rule["neg"]))
        pos_hits += p_count
        neg_hits += n_count

        if p_count >= min_hits:
            pros.append(rule[pro_key])
        if n_count >= min_hits:
            cons.append(rule[con_key])
            if n_count >= max(2, min_hits + 1):
                chronic.append(rule[con_key])

    fit_advice = None
    if (
        sum(
            1
            for r in lower_reviews
            if "bir beden büyük" in r or "1 beden büyük" in r or "dar kalıp" in r
        )
        >= min_hits
    ):
        fit_advice = (
            "Reviewers recommend sizing up by 1 size."
            if is_en
            else "Yorumlarda 1 beden büyük alınması öneriliyor."
        )
    elif (
        sum(
            1
            for r in lower_reviews
            if "bir beden küçük" in r or "1 beden küçük" in r or "bol kalıp" in r
        )
        >= min_hits
    ):
        fit_advice = (
            "Reviewers recommend sizing down by 1 size."
            if is_en
            else "Yorumlarda 1 beden küçük alınması öneriliyor."
        )
    elif sum(1 for r in lower_reviews if "tam beden" in r or "kendi bedeniniz" in r) >= min_hits:
        fit_advice = (
            "True to size based on customer feedback."
            if is_en
            else "Kendi bedeninizi alabilirsiniz (tam kalıp)."
        )

    ml_score = _predict_ml_sentiment_score(review_texts)
    if ml_score is not None:
        sentiment_score = ml_score
    else:
        total_signals = pos_hits + neg_hits
        sentiment_score = (
            int(round((pos_hits / total_signals) * 100))
            if total_signals > 0
            else breakdown.productScore
        )
        sentiment_score = max(15, min(95, sentiment_score))

    if is_en:
        tone = (
            "largely positive"
            if sentiment_score >= 70
            else "mixed"
            if sentiment_score >= 45
            else "mostly negative"
        )
        highlight = f" Key strength: {pros[0].lower()}." if pros else ""
        warning = f" Main concern: {cons[0].lower()}." if cons else ""
        summary = (
            f"Across {len(review_texts)} analyzed reviews, customer sentiment looks {tone}."
            f"{highlight}{warning}"
        )
    else:
        tone = (
            "ağırlıklı olarak olumlu"
            if sentiment_score >= 70
            else "karışık"
            if sentiment_score >= 45
            else "olumsuz eğilimli"
        )
        highlight = f" Öne çıkan nokta: {pros[0].lower()}." if pros else ""
        warning = f" Dikkat çeken şikayet: {cons[0].lower()}." if cons else ""
        summary = (
            f"İncelenen {len(review_texts)} müşteri yorumu {tone} bir tablo çiziyor."
            f"{highlight}{warning}"
        )

    return ReviewInsights(
        summary=summary,
        pros=pros[:3],
        cons=cons[:3],
        chronicIssues=chronic[:3],
        fitAdvice=fit_advice,
        sentimentScore=sentiment_score,
        cached=False,
    )


def analyze_reviews_with_cache(
    db: Session,
    product_id: int,
    product: ExtractedProduct,
    breakdown: TrustBreakdown,
    review_texts: list[str],
    lang: str = "tr",
) -> ReviewInsights:
    now = datetime.now(timezone.utc)
    target_lang = "en" if lang == "en" else "tr"

    if len(review_texts) == 0:
        return _metadata_only_evaluation(product, breakdown, target_lang)

    cache_row = db.execute(
        select(LocalizedAnalysisCache).where(
            LocalizedAnalysisCache.product_id == product_id,
            LocalizedAnalysisCache.lang == target_lang,
        )
    ).scalar_one_or_none()

    if cache_row and cache_row.expires_at > now:
        cached_data = ReviewInsights.model_validate_json(cache_row.insights_json)
        cached_data.cached = True
        return cached_data

    if not settings.gemini_api_key:
        return _local_rule_fallback(product, breakdown, review_texts, target_lang)

    joined_reviews = "\n".join(f"- {text[:350]}" for text in review_texts[:25])
    if target_lang == "en":
        prompt = (
            f"Product: '{product.title}'\n"
            f"Rating: {product.rating or 'N/A'} ({product.reviewCount or 0} ratings) | "
            f"Seller: {product.sellerName or 'Unknown'} (Score: {product.sellerScore or 'N/A'})\n\n"
            "Write ALL output fields strictly in natural English (even though the customer reviews below are in Turkish). "
            "Produce a concise, objective buying summary grounded ONLY in the reviews and product data below. "
            "Do not invent any facts not present in the reviews.\n\n"
            f"Reviews ({len(review_texts)} samples):\n{joined_reviews}"
        )
    else:
        prompt = (
            f"Ürün: '{product.title}'\n"
            f"Puan: {product.rating or 'Yok'} ({product.reviewCount or 0} değerlendirme) | "
            f"Satıcı: {product.sellerName or 'Bilinmiyor'} (Puan: {product.sellerScore or 'Yok'})\n\n"
            "TÜM çıktı alanlarını doğal ve akıcı Türkçe yaz. "
            "Sadece aşağıdaki müşteri yorumlarına ve eldeki ürün verilerine dayanarak net, kısa ve objektif "
            "bir satın alma özeti çıkar. Yorumlarda geçmeyen hiçbir bilgi uydurma.\n\n"
            f"Yorumlar ({len(review_texts)} adet):\n{joined_reviews}"
        )

    try:
        client = genai.Client(api_key=settings.gemini_api_key)
        response = client.models.generate_content(
            model="gemini-3.5-flash-lite",
            contents=prompt,
            config=types.GenerateContentConfig(
                response_mime_type="application/json",
                response_schema=_GeminiInsightsPayload,
                temperature=0.2,
            ),
        )
        parsed = _GeminiInsightsPayload.model_validate_json(response.text)
        insights = ReviewInsights(**parsed.model_dump(), cached=False)
    except Exception as exc:
        print(f"[Gemini Fallback Activated] {type(exc).__name__}: {exc}")
        return _local_rule_fallback(product, breakdown, review_texts, target_lang)

    expires_at = now + timedelta(hours=CACHE_TTL_HOURS)
    serialized = insights.model_dump_json()

    if cache_row is None:
        db.add(
            LocalizedAnalysisCache(
                product_id=product_id,
                lang=target_lang,
                insights_json=serialized,
                expires_at=expires_at,
            )
        )
    else:
        cache_row.insights_json = serialized
        cache_row.expires_at = expires_at

    db.commit()
    return insights