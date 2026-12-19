import re
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.db_models import Product

STOP_WORDS = {
    "ve", "ile", "icin", "için", "kadin", "kadın", "erkek", "unisex",
    "siyah", "beyaz", "mavi", "kirmizi", "kırmızı", "gri", "kahverengi",
    "lacivert", "yesil", "yeşil", "mor", "pembe", "bej", "haki",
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


def _extract_model_codes(text: str, explicit_sku: str | None = None) -> set[str]:
    codes = set()
    combined = f"{explicit_sku or ''} {text}"
    for token in _normalize_text(combined).split():
        if len(token) < 5 or UNIT_PATTERN.match(token):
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
        .limit(300)
    ).scalars().all()

    curr_gtin = (current.gtin or "").strip()
    curr_tokens = _tokenize(current.title)
    curr_codes = _extract_model_codes(current.title, current.sku)
    curr_brand = _normalize_text(current.brand or "").strip()

    matches: list[tuple[float, str, Product]] = []

    for cand in candidates:
        cand_gtin = (cand.gtin or "").strip()
        cand_brand = _normalize_text(cand.brand or "").strip()

        # Tier 1: Exact GTIN / Barcode match (highest certainty)
        if curr_gtin and cand_gtin and curr_gtin == cand_gtin:
            matches.append((1.0, "GTIN", cand))
            continue

        # Reject if both brands are known and clearly different
        if curr_brand and cand_brand and curr_brand != cand_brand:
            continue

        # Tier 2: Exact alphanumeric model code / SKU match
        cand_codes = _extract_model_codes(cand.title, cand.sku)
        shared_codes = curr_codes & cand_codes
        if shared_codes:
            sim = min(0.96, 0.88 + 0.04 * len(shared_codes))
            matches.append((sim, "MODEL_CODE", cand))
            continue

        # Tier 3: Strict title token overlap (never show loose brand-only matches)
        cand_tokens = _tokenize(cand.title)
        if not curr_tokens or not cand_tokens:
            continue

        shared_tokens = curr_tokens & cand_tokens
        union = curr_tokens | cand_tokens
        jaccard = len(shared_tokens) / len(union) if union else 0.0

        if jaccard >= 0.62 and len(shared_tokens) >= 4:
            matches.append((jaccard, "TITLE", cand))

    matches.sort(key=lambda item: (-item[0], item[2].latest_price or float("inf")))

    results = []
    for sim, reason, prod in matches[:limit]:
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
                "matchReason": reason,
            }
        )

    return results