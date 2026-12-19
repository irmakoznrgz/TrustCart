from datetime import datetime, timedelta, timezone
from fastapi import APIRouter, Depends, Header, Query
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.models.db_models import (
    AnalysisHistory,
    ExtractorHealthLog,
    PriceSnapshot,
    Product,
    Review,
    UserProductHistory,
)
from app.models.schemas import (
    AnalysisResponse,
    ExtractedProduct,
    MatchedAlternative,
    PricePoint,
)
from app.services.price_history import record_product_observation
from app.services.product_matcher import find_matching_alternatives
from app.services.review_analyzer import analyze_reviews_with_cache
from app.services.seller_trust import evaluate_product_trust

router = APIRouter(prefix="/api/v1", tags=["analysis"])


def _record_user_history(db: Session, user_id: str | None, product_id: int) -> None:
    if not user_id:
        return
    clean_uid = user_id.strip()[:64]
    if not clean_uid:
        return

    entry = db.execute(
        select(UserProductHistory).where(
            UserProductHistory.user_id == clean_uid,
            UserProductHistory.product_id == product_id,
        )
    ).scalar_one_or_none()

    now = datetime.now(timezone.utc)
    if entry is None:
        db.add(
            UserProductHistory(
                user_id=clean_uid,
                product_id=product_id,
                last_viewed_at=now,
            )
        )
    else:
        entry.last_viewed_at = now
    db.commit()


@router.post("/analyze", response_model=AnalysisResponse)
def analyze_product(
    product: ExtractedProduct,
    x_user_id: str | None = Header(default=None, alias="X-User-Id"),
    db: Session = Depends(get_db),
) -> AnalysisResponse:
    db_stats = record_product_observation(db, product)
    product_id = db_stats["product_id"]
    _record_user_history(db, x_user_id, product_id)

    trust_result = evaluate_product_trust(product, db_stats)
    breakdown = trust_result["breakdown"]

    # Log extractor field health to detect broken site selectors early
    db.add(
        ExtractorHealthLog(
            platform=product.platform,
            has_price=product.price is not None,
            has_seller=bool(product.sellerName),
            has_rating=product.rating is not None,
            reviews_captured=len(product.reviews),
            expected_review_count=product.reviewCount or 0,
        )
    )

    # Record backtesting snapshot (at most once every 6 hours per product)
    recent_history = db.execute(
        select(AnalysisHistory)
        .where(AnalysisHistory.product_id == product_id)
        .order_by(AnalysisHistory.created_at.desc())
        .limit(1)
    ).scalar_one_or_none()

    now_utc = datetime.now(timezone.utc)
    if recent_history is None or (now_utc - recent_history.created_at) >= timedelta(hours=6):
        db.add(
            AnalysisHistory(
                product_id=product_id,
                price=product.price,
                trust_score=trust_result["trust_score"],
                verdict=trust_result["verdict"],
                sample_confidence=breakdown.sampleConfidence,
                fake_discount_suspected=breakdown.fakeDiscountSuspected,
            )
        )
    db.commit()

    stored_review_texts = db.execute(
        select(Review.text)
        .where(Review.product_id == product_id)
        .order_by(Review.created_at.desc())
        .limit(25)
    ).scalars().all()

    insights = analyze_reviews_with_cache(
    db=db,
    product_id=product_id,
    product=product,
    breakdown=breakdown,
    review_texts=list(stored_review_texts),
    lang=product.lang,
)

    snapshots = db.execute(
        select(PriceSnapshot)
        .where(PriceSnapshot.product_id == product_id)
        .order_by(PriceSnapshot.recorded_at.asc())
        .limit(30)
    ).scalars().all()

    price_history = [
        PricePoint(price=s.price, recordedAt=s.recorded_at.isoformat())
        for s in snapshots
    ]

    db_product = db.get(Product, product_id)
    alternatives = (
        [
            MatchedAlternative(**item)
            for item in find_matching_alternatives(db, db_product)
        ]
        if db_product
        else []
    )

    return AnalysisResponse(
        productId=product_id,
        productTitle=product.title,
        platform=product.platform,
        verdict=trust_result["verdict"],
        trustScore=trust_result["trust_score"],
        summary=insights.summary,
        priceStatus=db_stats["price_status"],
        reviewSampleSize=len(stored_review_texts),
        breakdown=breakdown,
        reviewInsights=insights,
        priceHistory=price_history,
        alternatives=alternatives,
    )


@router.get("/products")
def list_tracked_products(
    platforms: str | None = Query(
        default=None, description="Comma-separated platforms: trendyol,hepsiburada,amazon,n11"
    ),
    search: str | None = Query(default=None),
    sort: str = Query(default="updated"),
    scope: str = Query(default="mine", description="'mine' for user history, 'all' for catalog"),
    x_user_id: str | None = Header(default=None, alias="X-User-Id"),
    db: Session = Depends(get_db),
) -> list[dict]:
    if scope == "mine":
        if not x_user_id or not x_user_id.strip():
            return []
        stmt = (
            select(Product)
            .join(UserProductHistory, UserProductHistory.product_id == Product.id)
            .where(UserProductHistory.user_id == x_user_id.strip()[:64])
        )
    else:
        stmt = select(Product)

    if platforms:
        allowed = [p.strip().lower() for p in platforms.split(",") if p.strip()]
        if allowed:
            stmt = stmt.where(Product.platform.in_(allowed))

    if search and search.strip():
        pattern = f"%{search.strip()}%"
        stmt = stmt.where(Product.title.ilike(pattern))

    if sort == "price_asc":
        stmt = stmt.order_by(Product.latest_price.asc().nullslast())
    elif sort == "price_desc":
        stmt = stmt.order_by(Product.latest_price.desc().nullslast())
    elif sort == "rating_desc":
        stmt = stmt.order_by(Product.latest_rating.desc().nullslast())
    elif scope == "mine":
        stmt = stmt.order_by(UserProductHistory.last_viewed_at.desc())
    else:
        stmt = stmt.order_by(Product.updated_at.desc())

    products = db.execute(stmt.limit(60)).scalars().all()

    return [
        {
            "id": p.id,
            "platform": p.platform,
            "externalId": p.external_id,
            "url": p.url,
            "title": p.title,
            "brand": p.brand,
            "imageUrl": p.image_url,
            "latestPrice": p.latest_price,
            "currency": p.currency,
            "seller": p.latest_seller,
            "rating": p.latest_rating,
            "reviewCount": p.latest_review_count,
            "updatedAt": p.updated_at.isoformat() if p.updated_at else None,
        }
        for p in products
    ]


@router.delete("/products/{product_id}/history")
def remove_from_user_history(
    product_id: int,
    x_user_id: str | None = Header(default=None, alias="X-User-Id"),
    db: Session = Depends(get_db),
) -> dict:
    if not x_user_id or not x_user_id.strip():
        return {"deleted": False}

    result = db.execute(
        delete(UserProductHistory).where(
            UserProductHistory.user_id == x_user_id.strip()[:64],
            UserProductHistory.product_id == product_id,
        )
    )
    db.commit()
    return {"deleted": result.rowcount > 0}

@router.get("/health/extractors")
def get_extractor_health(db: Session = Depends(get_db)) -> list[dict]:
    logs = db.execute(
        select(ExtractorHealthLog)
        .order_by(ExtractorHealthLog.created_at.desc())
        .limit(500)
    ).scalars().all()

    by_platform: dict[str, list[ExtractorHealthLog]] = {}
    for log in logs:
        by_platform.setdefault(log.platform, []).append(log)

    summary = []
    for platform, items in sorted(by_platform.items()):
        total = len(items)
        with_expected_reviews = [i for i in items if i.expected_review_count > 0]
        review_ok = sum(1 for i in with_expected_reviews if i.reviews_captured > 0)
        summary.append(
            {
                "platform": platform,
                "totalExtractions": total,
                "priceSuccessPct": round(sum(1 for i in items if i.has_price) / total * 100, 1),
                "sellerSuccessPct": round(sum(1 for i in items if i.has_seller) / total * 100, 1),
                "ratingSuccessPct": round(sum(1 for i in items if i.has_rating) / total * 100, 1),
                "reviewCapturePct": (
                    round(review_ok / len(with_expected_reviews) * 100, 1)
                    if with_expected_reviews
                    else None
                ),
            }
        )
    return summary