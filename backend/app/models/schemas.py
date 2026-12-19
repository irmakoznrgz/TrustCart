from typing import Literal, Optional
from pydantic import BaseModel, Field

PlatformType = Literal["trendyol", "hepsiburada", "amazon", "n11"]
LanguageType = Literal["tr", "en"]


class ReviewSample(BaseModel):
    author: Optional[str] = None
    rating: Optional[float] = None
    text: str
    date: Optional[str] = None


class ExtractedProduct(BaseModel):
    platform: PlatformType
    url: str
    title: str
    brand: Optional[str] = None
    price: Optional[float] = None
    originalPrice: Optional[float] = None
    priceBadge: Optional[str] = None
    currency: str = "TRY"
    sellerName: Optional[str] = None
    gtin: Optional[str] = None
    sku: Optional[str] = None
    sellerScore: Optional[float] = None
    isOfficialSeller: bool = False
    rating: Optional[float] = None
    reviewCount: Optional[int] = None
    imageUrl: Optional[str] = None
    reviews: list[ReviewSample] = Field(default_factory=list)
    extractedAt: str
    lang: LanguageType = "tr"


class TrustBreakdown(BaseModel):
    bayesianRating: float
    ratingCiLow: float = 1.0
    ratingCiHigh: float = 5.0
    trustMargin: int = 10
    productScore: int
    sellerScore: int
    priceScore: int
    sampleConfidence: Literal["LOW", "MEDIUM", "HIGH"]
    fakeDiscountSuspected: bool = False
    lowDataWarning: Optional[str] = None
    signals: list[str] = Field(default_factory=list)


class ReviewInsights(BaseModel):
    summary: str
    pros: list[str] = Field(default_factory=list)
    cons: list[str] = Field(default_factory=list)
    chronicIssues: list[str] = Field(default_factory=list)
    fitAdvice: Optional[str] = None
    sentimentScore: int = 50
    cached: bool = False


class PricePoint(BaseModel):
    price: float
    recordedAt: str


class MatchedAlternative(BaseModel):
    productId: int
    platform: PlatformType
    title: str
    url: str
    price: Optional[float] = None
    currency: str = "TRY"
    sellerName: Optional[str] = None
    rating: Optional[float] = None
    reviewCount: Optional[int] = None
    priceDiff: Optional[float] = None
    similarity: float


class AnalysisResponse(BaseModel):
    productId: int
    productTitle: str
    platform: PlatformType
    verdict: Literal["BUY_NOW", "WAIT", "RISKY"]
    trustScore: int
    summary: str
    priceStatus: str
    reviewSampleSize: int
    breakdown: Optional[TrustBreakdown] = None
    reviewInsights: Optional[ReviewInsights] = None
    priceHistory: list[PricePoint] = Field(default_factory=list)
    alternatives: list[MatchedAlternative] = Field(default_factory=list)