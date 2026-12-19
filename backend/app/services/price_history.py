import hashlib
import re
from datetime import datetime, timedelta, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.db_models import PriceSnapshot, Product, Review
from app.models.schemas import ExtractedProduct


def extract_external_id(platform: str, url: str) -> str:
    clean_url = url.split("?")[0].rstrip("/")

    if platform == "trendyol":
        match = re.search(r"-p-(\d+)", clean_url)
        if match:
            return match.group(1)
    elif platform == "hepsiburada":
        match = re.search(r"-p-([A-Za-z0-9]+)", clean_url)
        if match:
            return match.group(1)
    elif platform == "amazon":
        match = re.search(r"/(?:dp|gp/product)/([A-Za-z0-9]{10})", clean_url)
        if match:
            return match.group(1)
    elif platform == "n11":
        match = re.search(r"-(\d+)$", clean_url)
        if match:
            return match.group(1)

    return hashlib.sha256(clean_url.encode("utf-8")).hexdigest()[:24]


def record_product_observation(db: Session, payload: ExtractedProduct) -> dict:
    external_id = extract_external_id(payload.platform, payload.url)
    now = datetime.now(timezone.utc)

    product = db.execute(
        select(Product).where(
            Product.platform == payload.platform,
            Product.external_id == external_id,
        )
    ).scalar_one_or_none()

    if product is None:
        product = Product(
            platform=payload.platform,
            external_id=external_id,
            url=payload.url,
            title=payload.title,
            brand=payload.brand,
            gtin=payload.gtin,
            sku=payload.sku,
            image_url=payload.imageUrl,
            latest_price=payload.price,
            currency=payload.currency,
            latest_seller=payload.sellerName,
            latest_rating=payload.rating,
            latest_review_count=payload.reviewCount,
        )
        db.add(product)
        db.flush()
    else:
        product.url = payload.url
        product.title = payload.title
        if payload.brand:
            product.brand = payload.brand
        if payload.gtin:
            product.gtin = payload.gtin
        if payload.sku:
            product.sku = payload.sku
        if payload.imageUrl:
            product.image_url = payload.imageUrl
        if payload.price is not None:
            product.latest_price = payload.price
        if payload.sellerName:
            product.latest_seller = payload.sellerName
        if payload.rating is not None:
            product.latest_rating = payload.rating
        if payload.reviewCount is not None:
            product.latest_review_count = payload.reviewCount
        product.updated_at = now

    if payload.price is not None and payload.price > 0:
        last_snap = db.execute(
            select(PriceSnapshot)
            .where(PriceSnapshot.product_id == product.id)
            .order_by(PriceSnapshot.recorded_at.desc())
            .limit(1)
        ).scalar_one_or_none()

        should_insert = (
            last_snap is None
            or abs(last_snap.price - payload.price) > 0.01
            or (now - last_snap.recorded_at) >= timedelta(hours=1)
        )
        if should_insert:
            db.add(
                PriceSnapshot(
                    product_id=product.id,
                    price=payload.price,
                    seller_name=payload.sellerName,
                    recorded_at=now,
                )
            )

    existing_hashes = set(
        db.execute(
            select(Review.content_hash).where(Review.product_id == product.id)
        ).scalars().all()
    )

    new_reviews_added = 0
    for rev in payload.reviews:
        clean_text = rev.text.strip()
        if not clean_text:
            continue
        content_hash = hashlib.sha256(clean_text.encode("utf-8")).hexdigest()
        if content_hash in existing_hashes:
            continue

        existing_hashes.add(content_hash)
        db.add(
            Review(
                product_id=product.id,
                author=rev.author,
                rating=rev.rating,
                text=clean_text,
                content_hash=content_hash,
            )
        )
        new_reviews_added += 1

    db.commit()

    return build_price_summary(
        db=db,
        product=product,
        new_reviews_added=new_reviews_added,
        total_stored_reviews=len(existing_hashes),
        lang=payload.lang,
    )


def build_price_summary(
    db: Session,
    product: Product,
    new_reviews_added: int,
    total_stored_reviews: int,
    lang: str = "tr",
) -> dict:
    snapshots = db.execute(
        select(PriceSnapshot)
        .where(PriceSnapshot.product_id == product.id)
        .order_by(PriceSnapshot.recorded_at.asc())
    ).scalars().all()

    prices = [s.price for s in snapshots]
    is_en = lang == "en"

    if not prices:
        return {
            "product_id": product.id,
            "snapshot_count": 0,
            "prices": [],
            "new_reviews_added": new_reviews_added,
            "total_stored_reviews": total_stored_reviews,
            "price_status": (
                "Price could not be read from the page."
                if is_en
                else "Fiyat bilgisi okunamadı."
            ),
        }

    current_price = prices[-1]
    min_price = min(prices)
    max_price = max(prices)
    avg_price = sum(prices) / len(prices)

    if len(prices) == 1:
        status = (
            f"Current price: {current_price:,.2f} {product.currency} (Tracking started)"
            if is_en
            else f"Güncel fiyat: {current_price:,.2f} {product.currency} (Fiyat takibi başlatıldı)"
        )
    else:
        diff_pct = ((current_price - avg_price) / avg_price) * 100
        if is_en:
            if diff_pct <= -5:
                trend = f"{abs(diff_pct):.1f}% below tracked average (Good deal)"
            elif diff_pct >= 5:
                trend = f"{diff_pct:.1f}% above tracked average (Price increased)"
            else:
                trend = "Near tracked average price"
            status = (
                f"{trend} • Min: {min_price:,.2f} / Max: {max_price:,.2f} {product.currency}"
            )
        else:
            if diff_pct <= -5:
                trend = f"Ortalamanın %{abs(diff_pct):.1f} altında (Avantajlı fiyat)"
            elif diff_pct >= 5:
                trend = f"Ortalamanın %{diff_pct:.1f} üzerinde (Fiyat yükselmiş)"
            else:
                trend = "Takip ortalamasına yakın fiyat"
            status = (
                f"{trend} • En düşük: {min_price:,.2f} / En yüksek: {max_price:,.2f} {product.currency}"
            )

    return {
        "product_id": product.id,
        "snapshot_count": len(prices),
        "prices": prices,
        "min_price": min_price,
        "max_price": max_price,
        "avg_price": round(avg_price, 2),
        "new_reviews_added": new_reviews_added,
        "total_stored_reviews": total_stored_reviews,
        "price_status": status,
    }