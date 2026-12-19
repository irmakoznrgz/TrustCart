export type Platform = 'trendyol' | 'hepsiburada' | 'amazon' | 'n11';

export type Language = 'tr' | 'en';

export interface ReviewSample {
  author?: string;
  rating?: number;
  text: string;
  date?: string;
}

export interface ExtractedProduct {
  platform: Platform;
  url: string;
  title: string;
  brand?: string;
  price: number | null;
  originalPrice?: number | null;
  priceBadge?: string | null;
  currency: string;
  sellerName?: string;
  sellerScore?: number | null;
  isOfficialSeller?: boolean;
  gtin?: string | null;
sku?: string | null;
  rating?: number | null;
  reviewCount?: number | null;
  imageUrl?: string;
  reviews: ReviewSample[];
  extractedAt: string;
  lang?: Language;
}

export interface TrustBreakdown {
  bayesianRating: number;
  ratingCiLow?: number;
  ratingCiHigh?: number;
  trustMargin?: number;
  productScore: number;
  sellerScore: number;
  priceScore: number;
  sampleConfidence: 'LOW' | 'MEDIUM' | 'HIGH';
  fakeDiscountSuspected?: boolean;
  lowDataWarning?: string | null;
  signals: string[];
}

export interface ReviewInsights {
  summary: string;
  pros: string[];
  cons: string[];
  chronicIssues: string[];
  fitAdvice?: string | null;
  sentimentScore: number;
  cached: boolean;
}

export interface PricePoint {
  price: number;
  recordedAt: string;
}

export interface MatchedAlternative {
  productId: number;
  platform: Platform;
  title: string;
  url: string;
  price: number | null;
  matchReason?: 'GTIN' | 'MODEL_CODE' | 'TITLE';
  currency: string;
  sellerName?: string | null;
  rating?: number | null;
  reviewCount?: number | null;
  priceDiff?: number | null;
  similarity: number;
}

export interface AnalysisResponse {
  productId: number;
  productTitle: string;
  platform: Platform;
  verdict: 'BUY_NOW' | 'WAIT' | 'RISKY';
  trustScore: number;
  summary: string;
  priceStatus: string;
  reviewSampleSize: number;
  breakdown?: TrustBreakdown;
  reviewInsights?: ReviewInsights;
  priceHistory: PricePoint[];
  alternatives: MatchedAlternative[];
}

export interface TrackedProduct {
  id: number;
  platform: Platform;
  externalId: string;
  url: string;
  title: string;
  brand?: string | null;
  imageUrl?: string | null;
  latestPrice: number | null;
  currency: string;
  seller?: string | null;
  rating?: number | null;
  reviewCount?: number | null;
  updatedAt?: string | null;
}