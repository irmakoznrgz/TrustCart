import re
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.db_models import Product

STOP_WORDS = {
    "ve", "ile", "icin", "için", "kadin", "kadın", "erkek", "unisex",
    "siyah", "beyaz", "mavi", "kirmizi", "kırmızı", "gri", "kahverengi",
    "yeni", "sezon", "ozel", "özel", "orijinal", "urun", "ürün", "adet",
}

UNIT_PATTERN = re.compile(r"^\d+(?:[.,]\d+)?(?:ml|lt|l|gr|g|kg|cm|mm|gb|tb|w|mah|tl)$")


def _normalize_text(text: str) -> str:
    tr_map = str.maketrans("çğıöşüÇĞİÖŞÜ", "cgiosuCGIOSU")
    cleaned = text.translate(tr_map).lower()
    return re.sub(r"[^a-z0-9\s]", " ", cleaned)


def _tokenize(text: str) -> set[str]:
    tokens = set()
    for word in _normalize_text(text).split():
        if len(word) >= 2 and word not in STOP_WORDS:
            tokens.add(word)
    return tokens


def _extract_model_codes(text: str) -> set[str]:
    codes = set()
    for token in _normalize_text(text).split():
        if len(token) < 4 or UNIT_PATTERN.match(token):
            continue
        has_letter = any(c.isalpha() for c in token)
        has_digit = any(c.isdigit() for c in token)
        if has_letter and has_digit:
            codes.add(token)
    return codes


def find_matching_alternatives(
    db: Session, current: Product, limit: int = 5
) -> list[dict]:
    candidates = db.execute(
        select(Product)
        .where(Product.id != current.id, Product.latest_price.is_not(None))
        .order_by(Product.updated_at.desc())
        .limit(200)
    ).scalars().all()

    curr_tokens = _tokenize(current.title)
    curr_codes = _extract_model_codes(current.title)
    curr_brand = _normalize_text(current.brand or "").strip()

    matches: list[tuple[float, Product]] = []

    for cand in candidates:
        cand_tokens = _tokenize(cand.title)
        if not curr_tokens or not cand_tokens:
            continue

        cand_codes = _extract_model_codes(cand.title)
        cand_brand = _normalize_text(cand.brand or "").strip()

        # Skip clearly different brands if both are known
        if curr_brand and cand_brand and curr_brand != cand_brand:
            continue

        shared_codes = curr_codes & cand_codes
        union = curr_tokens | cand_tokens
        jaccard = len(curr_tokens & cand_tokens) / len(union) if union else 0.0

        score = jaccard
        if shared_codes:
            score = max(score, 0.78 + min(0.2, 0.1 * len(shared_codes)))

        if score >= 0.42:
            matches.append((score, cand))

    matches.sort(key=lambda item: (-item[0], item[1].latest_price or float("inf")))

    results = []
    for sim, prod in matches[:limit]:
        price_diff = (
            round(prod.latest_price - current.latest_price, 2)
            if prod.latest_price is not None and current.latest_price is not None
            else None
        )
        results.append(
            {
                "productId": prod.id,
                "platform": prod.platform,
                "title": prod.title,
                "url": prod.url,
                "price": prod.latest_price,
                "currency": prod.currency,
                "sellerName": prod.latest_seller,
                "rating": prod.latest_rating,
                "reviewCount": prod.latest_review_count,
                "priceDiff": price_diff,
                "similarity": round(sim, 2),
            }
        )

    return results