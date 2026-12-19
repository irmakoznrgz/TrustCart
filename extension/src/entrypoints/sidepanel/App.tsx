import { useEffect, useState } from 'react';
import { TRANSLATIONS, type TranslationSet } from '../../shared/i18n';
import { buildSmartSearchQuery } from '../../shared/identifiers';
import type {
  AnalysisResponse,
  ExtractedProduct,
  Language,
  Platform,
  PricePoint,
  TrackedProduct,
} from '../../shared/types';

const API_BASE_URL = 'http://127.0.0.1:8000';
const ALL_PLATFORMS: Platform[] = ['trendyol', 'hepsiburada', 'amazon', 'n11'];

const PLATFORM_META: Record<Platform, { label: string; bg: string; color: string }> = {
  trendyol: { label: 'Trendyol', bg: '#fff3eb', color: '#ea580c' },
  hepsiburada: { label: 'Hepsiburada', bg: '#ffedd5', color: '#c2410c' },
  amazon: { label: 'Amazon TR', bg: '#fef3c7', color: '#b45309' },
  n11: { label: 'N11', bg: '#f3e8ff', color: '#7e22ce' },
};

function getOrCreateUserId(): string {
  const key = 'trustcart_user_id';
  let id = localStorage.getItem(key);
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem(key, id);
  }
  return id;
}

function getInitialLang(): Language {
  const saved = localStorage.getItem('trustcart_lang');
  return saved === 'en' ? 'en' : 'tr';
}

function formatPrice(
  price: number | null | undefined,
  currency: string,
  lang: Language,
  noPriceLabel: string
): string {
  if (price === null || price === undefined) return noPriceLabel;
  const formatted = new Intl.NumberFormat(lang === 'en' ? 'en-US' : 'tr-TR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(price);
  return currency === 'TRY' ? `${formatted} TL` : `${formatted} ${currency}`;
}

function formatMatchReason(
  reason: 'GTIN' | 'MODEL_CODE' | 'TITLE' | undefined,
  lang: Language
): string | null {
  if (!reason) return null;
  if (lang === 'en') {
    if (reason === 'GTIN') return 'Barcode Match';
    if (reason === 'MODEL_CODE') return 'Model Code Match';
    return 'Title Match';
  }
  if (reason === 'GTIN') return 'Barkod Eşleşmesi';
  if (reason === 'MODEL_CODE') return 'Model Kodu Eşleşmesi';
  return 'Başlık Eşleşmesi';
}

function buildMarketplaceSearchUrl(
  platform: Platform,
  title: string,
  brand?: string | null,
  sku?: string | null
): string {
  const q = encodeURIComponent(buildSmartSearchQuery(title, brand, sku));

  switch (platform) {
    case 'trendyol':
      return `https://www.trendyol.com/sr?q=${q}`;
    case 'hepsiburada':
      return `https://www.hepsiburada.com/ara?q=${q}`;
    case 'amazon':
      return `https://www.amazon.com.tr/s?k=${q}`;
    case 'n11':
      return `https://www.n11.com/arama?q=${q}`;
  }
}

function ScoreBar({ label, value }: { label: string; value: number }) {
  const color = value >= 75 ? '#16a34a' : value >= 55 ? '#d97706' : '#dc2626';
  return (
    <div style={{ marginBottom: 8 }}>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          fontSize: 12,
          marginBottom: 3,
          color: '#374151',
        }}
      >
        <span>{label}</span>
        <strong>{value}/100</strong>
      </div>
      <div style={{ height: 7, borderRadius: 999, background: '#e5e7eb', overflow: 'hidden' }}>
        <div
          style={{
            width: `${Math.max(4, Math.min(100, value))}%`,
            height: '100%',
            background: color,
            borderRadius: 999,
          }}
        />
      </div>
    </div>
  );
}

function PriceChart({
  points,
  currency,
  lang,
  t,
}: {
  points: PricePoint[];
  currency: string;
  lang: Language;
  t: TranslationSet;
}) {
  if (points.length === 0) return null;

  const prices = points.map((p) => p.price);
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  const width = 280;
  const height = 74;
  const padX = 10;
  const padY = 10;

  const coords = points.map((pt, idx) => {
    const x =
      points.length === 1
        ? width / 2
        : padX + (idx / (points.length - 1)) * (width - padX * 2);
    const ratio = max === min ? 0.5 : (pt.price - min) / (max - min);
    const y = height - padY - ratio * (height - padY * 2);
    return { x, y };
  });

  const polyline = coords.map((c) => `${c.x},${c.y}`).join(' ');
  const firstPrice = points[0]?.price;
  const lastPrice = points[points.length - 1]?.price;

  return (
    <div
      style={{
        marginTop: 10,
        padding: 10,
        borderRadius: 10,
        background: '#f9fafb',
        border: '1px solid #e5e7eb',
      }}
    >
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          fontSize: 11,
          color: '#6b7280',
          marginBottom: 4,
        }}
      >
        <span>
          {t.priceHistory} ({points.length} {t.records})
        </span>
        <span>
          {t.lowest}: <strong>{formatPrice(min, currency, lang, t.noPrice)}</strong>
        </span>
      </div>
      <svg viewBox={`0 0 ${width} ${height}`} style={{ width: '100%', height: 74, display: 'block' }}>
        {coords.length > 1 && (
          <polyline
            fill="none"
            stroke="#2563eb"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            points={polyline}
          />
        )}
        {coords.map((c, i) => (
          <circle key={i} cx={c.x} cy={c.y} r="3.5" fill="#1d4ed8" />
        ))}
      </svg>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          fontSize: 11,
          color: '#6b7280',
        }}
      >
        <span>
          {t.first}: {formatPrice(firstPrice, currency, lang, t.noPrice)}
        </span>
        <span>
          {t.last}: {formatPrice(lastPrice, currency, lang, t.noPrice)}
        </span>
      </div>
    </div>
  );
}

export default function App() {
  const [lang, setLang] = useState<Language>(getInitialLang);
  const [activeTab, setActiveTab] = useState<'analyze' | 'compare'>('analyze');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [product, setProduct] = useState<ExtractedProduct | null>(null);
  const [analysis, setAnalysis] = useState<AnalysisResponse | null>(null);
  const [showDetails, setShowDetails] = useState(false);

  const [selectedPlatforms, setSelectedPlatforms] = useState<Platform[]>(ALL_PLATFORMS);
  const [searchTerm, setSearchTerm] = useState('');
  const [sortBy, setSortBy] = useState<'updated' | 'price_asc' | 'rating_desc'>('updated');
  const [trackedProducts, setTrackedProducts] = useState<TrackedProduct[]>([]);
  const [compareLoading, setCompareLoading] = useState(false);
  const [pinnedIds, setPinnedIds] = useState<number[]>([]);

  const t = TRANSLATIONS[lang];

  const verdictStyles = {
    BUY_NOW: { label: t.verdictBuy, bg: '#dcfce7', color: '#166534' },
    WAIT: { label: t.verdictWait, bg: '#fef3c7', color: '#92400e' },
    RISKY: { label: t.verdictRisky, bg: '#fee2e2', color: '#991b1b' },
  } as const;

  async function requestAnalysis(extracted: ExtractedProduct, targetLang: Language) {
    const apiRes = await fetch(`${API_BASE_URL}/api/v1/analyze`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-User-Id': getOrCreateUserId(),
      },
      body: JSON.stringify({ ...extracted, lang: targetLang }),
    });

    if (!apiRes.ok) {
      throw new Error(`${TRANSLATIONS[targetLang].errServer}: ${apiRes.status}`);
    }

    const result: AnalysisResponse = await apiRes.json();
    setAnalysis(result);
  }

  async function handleLanguageChange(nextLang: Language) {
    if (nextLang === lang) return;
    setLang(nextLang);
    localStorage.setItem('trustcart_lang', nextLang);

    if (product && analysis) {
      setLoading(true);
      setError(null);
      try {
        await requestAnalysis(product, nextLang);
      } catch (err) {
        setError(err instanceof Error ? err.message : TRANSLATIONS[nextLang].errUnknown);
      } finally {
        setLoading(false);
      }
    }
  }

  async function handleAnalyzeCurrentTab() {
    setLoading(true);
    setError(null);
    setAnalysis(null);
    setShowDetails(false);

    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab?.id) throw new Error(t.errNoTab);

      const extractRes = await chrome.tabs.sendMessage(tab.id, {
        type: 'EXTRACT_PRODUCT',
      });

      if (!extractRes?.ok) {
        throw new Error(extractRes?.error || t.errExtract);
      }

      const extracted: ExtractedProduct = extractRes.data;
      setProduct(extracted);
      await requestAnalysis(extracted, lang);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.errUnknown);
    } finally {
      setLoading(false);
    }
  }

  async function fetchTrackedProducts() {
    setCompareLoading(true);
    try {
      const params = new URLSearchParams();
      if (selectedPlatforms.length > 0) {
        params.set('platforms', selectedPlatforms.join(','));
      }
      if (searchTerm.trim()) {
        params.set('search', searchTerm.trim());
      }
      params.set('sort', sortBy);

      const res = await fetch(`${API_BASE_URL}/api/v1/products?${params.toString()}`, {
        headers: { 'X-User-Id': getOrCreateUserId() },
      });
      if (!res.ok) throw new Error('Failed to fetch products');
      const data: TrackedProduct[] = await res.json();
      setTrackedProducts(data);
    } catch {
      setTrackedProducts([]);
    } finally {
      setCompareLoading(false);
    }
  }

  useEffect(() => {
    if (activeTab === 'compare') {
      fetchTrackedProducts();
    }
  }, [activeTab, selectedPlatforms, sortBy]);

  function togglePlatform(p: Platform) {
    setSelectedPlatforms((prev) => {
      if (prev.includes(p)) {
        return prev.length === 1 ? prev : prev.filter((item) => item !== p);
      }
      return [...prev, p];
    });
  }

  function togglePin(id: number) {
    setPinnedIds((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= 3) return [...prev.slice(1), id];
      return [...prev, id];
    });
  }

  async function handleRemoveHistory(productId: number) {
    await fetch(`${API_BASE_URL}/api/v1/products/${productId}/history`, {
      method: 'DELETE',
      headers: { 'X-User-Id': getOrCreateUserId() },
    });
    setTrackedProducts((prev) => prev.filter((item) => item.id !== productId));
    setPinnedIds((prev) => prev.filter((id) => id !== productId));
  }

  const pinnedProducts = trackedProducts.filter((p) => pinnedIds.includes(p.id));
  const verdictMeta = analysis ? verdictStyles[analysis.verdict] : null;
  const platformMeta = product ? PLATFORM_META[product.platform] : null;

  const matchedPlatforms = new Set((analysis?.alternatives || []).map((a) => a.platform));
  const otherSitesToSearch = product
    ? ALL_PLATFORMS.filter((p) => p !== product.platform && !matchedPlatforms.has(p))
    : [];

  return (
    <div
      style={{
        fontFamily: 'system-ui, -apple-system, sans-serif',
        padding: 14,
        color: '#111827',
        background: '#ffffff',
        minHeight: '100vh',
        boxSizing: 'border-box',
      }}
    >
      {/* Header + Language Toggle */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 18, fontWeight: 800 }}>TrustCart</h2>
          <div style={{ fontSize: 11, color: '#6b7280' }}>{t.subtitle}</div>
        </div>
        <div
          style={{
            display: 'flex',
            border: '1px solid #d1d5db',
            borderRadius: 8,
            overflow: 'hidden',
          }}
        >
          {(['tr', 'en'] as Language[]).map((code) => (
            <button
              key={code}
              onClick={() => handleLanguageChange(code)}
              style={{
                padding: '4px 8px',
                border: 'none',
                fontSize: 11,
                fontWeight: 700,
                cursor: 'pointer',
                background: lang === code ? '#111827' : '#ffffff',
                color: lang === code ? '#ffffff' : '#374151',
              }}
            >
              {code.toUpperCase()}
            </button>
          ))}
        </div>
      </div>

      {/* Navigation Tabs */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: '1fr 1fr',
          gap: 6,
          marginTop: 12,
          marginBottom: 14,
          padding: 4,
          borderRadius: 10,
          background: '#f3f4f6',
        }}
      >
        <button
          onClick={() => setActiveTab('analyze')}
          style={{
            padding: '8px 10px',
            border: 'none',
            borderRadius: 8,
            fontSize: 13,
            fontWeight: 600,
            cursor: 'pointer',
            background: activeTab === 'analyze' ? '#111827' : 'transparent',
            color: activeTab === 'analyze' ? '#ffffff' : '#374151',
          }}
        >
          {t.tabAnalyze}
        </button>
        <button
          onClick={() => setActiveTab('compare')}
          style={{
            padding: '8px 10px',
            border: 'none',
            borderRadius: 8,
            fontSize: 13,
            fontWeight: 600,
            cursor: 'pointer',
            background: activeTab === 'compare' ? '#111827' : 'transparent',
            color: activeTab === 'compare' ? '#ffffff' : '#374151',
          }}
        >
          {t.tabCompare}
        </button>
      </div>

      {/* TAB 1: ANALYZE (Simple first, Details on click) */}
      {activeTab === 'analyze' && (
        <div>
          <button
            onClick={handleAnalyzeCurrentTab}
            disabled={loading}
            style={{
              width: '100%',
              padding: '11px 14px',
              borderRadius: 10,
              border: 'none',
              background: loading ? '#4b5563' : '#111827',
              color: '#ffffff',
              fontSize: 14,
              fontWeight: 700,
              cursor: loading ? 'wait' : 'pointer',
            }}
          >
            {loading ? t.analyzingBtn : t.analyzeBtn}
          </button>

          {error && (
            <div
              style={{
                marginTop: 12,
                padding: 10,
                borderRadius: 8,
                background: '#fee2e2',
                color: '#991b1b',
                fontSize: 12,
              }}
            >
              {error}
            </div>
          )}

          {product && (
            <div
              style={{
                marginTop: 12,
                padding: 12,
                borderRadius: 12,
                border: '1px solid #e5e7eb',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                {platformMeta && (
                  <span
                    style={{
                      fontSize: 11,
                      fontWeight: 700,
                      padding: '2px 8px',
                      borderRadius: 999,
                      background: platformMeta.bg,
                      color: platformMeta.color,
                    }}
                  >
                    {platformMeta.label}
                  </span>
                )}
                {product.isOfficialSeller && (
                  <span
                    style={{
                      fontSize: 11,
                      fontWeight: 700,
                      padding: '2px 8px',
                      borderRadius: 999,
                      background: '#dbeafe',
                      color: '#1d4ed8',
                    }}
                  >
                    {t.officialSeller}
                  </span>
                )}
              </div>

              <div style={{ fontWeight: 700, fontSize: 13.5, marginTop: 8, lineHeight: 1.35 }}>
                {product.title}
              </div>

              <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, marginTop: 6 }}>
                <span style={{ fontSize: 19, fontWeight: 800, color: '#111827' }}>
                  {formatPrice(product.price, product.currency, lang, t.noPrice)}
                </span>
                {product.originalPrice && (
                  <span style={{ fontSize: 12, color: '#9ca3af', textDecoration: 'line-through' }}>
                    {formatPrice(product.originalPrice, product.currency, lang, t.noPrice)}
                  </span>
                )}
              </div>

              <div style={{ marginTop: 6, fontSize: 12, color: '#4b5563' }}>
                <strong>{product.sellerName || t.unknownSeller}</strong>
                {product.sellerScore ? ` (${product.sellerScore}/10)` : ''} • ★{' '}
                <strong>{product.rating ?? '-'}</strong> ({product.reviewCount ?? 0})
              </div>
            </div>
          )}

          {analysis && verdictMeta && product && (
            <div style={{ marginTop: 12, display: 'grid', gap: 10 }}>
              {/* Simple Verdict + Summary Card */}
              <div
                style={{
                  padding: 12,
                  borderRadius: 12,
                  border: '1px solid #e5e7eb',
                  background: '#ffffff',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span
                    style={{
                      padding: '5px 12px',
                      borderRadius: 999,
                      fontSize: 12,
                      fontWeight: 800,
                      background: verdictMeta.bg,
                      color: verdictMeta.color,
                    }}
                  >
                    {verdictMeta.label}
                  </span>
                  <div style={{ textAlign: 'right' }}>
                    <span style={{ fontSize: 22, fontWeight: 800 }}>{analysis.trustScore}</span>
                    <span style={{ fontSize: 12, color: '#6b7280' }}>/100</span>
                  </div>
                </div>

                {analysis.breakdown?.fakeDiscountSuspected && (
                  <div
                    style={{
                      marginTop: 10,
                      padding: '6px 8px',
                      borderRadius: 8,
                      background: '#fef2f2',
                      border: '1px solid #fecaca',
                      color: '#991b1b',
                      fontSize: 11.5,
                      fontWeight: 600,
                    }}
                  >
                    ⚠ {t.fakeDiscountAlert}
                  </div>
                )}

                <p style={{ margin: '10px 0 8px', fontSize: 13, lineHeight: 1.5, color: '#1f2937' }}>
                  {analysis.summary}
                </p>

                {analysis.reviewInsights?.fitAdvice && (
                  <div
                    style={{
                      padding: '6px 8px',
                      borderRadius: 8,
                      background: '#eff6ff',
                      color: '#1e40af',
                      fontSize: 12,
                      marginBottom: 8,
                    }}
                  >
                    <strong>{t.fitLabel}:</strong> {analysis.reviewInsights.fitAdvice}
                  </div>
                )}

                {analysis.reviewInsights && analysis.reviewInsights.pros.length > 0 && (
                  <div style={{ marginBottom: 6 }}>
                    <div style={{ fontSize: 12, fontWeight: 700, color: '#15803d' }}>
                      {t.prosTitle}
                    </div>
                    <ul style={{ margin: '3px 0 0', paddingLeft: 18, fontSize: 12 }}>
                      {analysis.reviewInsights.pros.map((item, idx) => (
                        <li key={idx}>{item}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {analysis.reviewInsights && analysis.reviewInsights.cons.length > 0 && (
                  <div style={{ marginBottom: 6 }}>
                    <div style={{ fontSize: 12, fontWeight: 700, color: '#b91c1c' }}>
                      {t.consTitle}
                    </div>
                    <ul style={{ margin: '3px 0 0', paddingLeft: 18, fontSize: 12 }}>
                      {analysis.reviewInsights.cons.map((item, idx) => (
                        <li key={idx}>{item}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Progressive Disclosure Toggle Button */}
                <button
                  onClick={() => setShowDetails((prev) => !prev)}
                  style={{
                    width: '100%',
                    marginTop: 8,
                    padding: '8px 10px',
                    borderRadius: 8,
                    border: '1px solid #d1d5db',
                    background: '#f9fafb',
                    color: '#374151',
                    fontSize: 12,
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  {showDetails ? t.hideDetails : t.showDetails}
                </button>

                {/* Detailed Statistical & Chart Section (Collapsed by Default) */}
                {showDetails && (
                  <div
                    style={{
                      marginTop: 10,
                      paddingTop: 10,
                      borderTop: '1px solid #e5e7eb',
                    }}
                  >
                    {analysis.breakdown && (
                      <>
                        <div
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            fontSize: 11,
                            marginBottom: 8,
                            color: '#4b5563',
                          }}
                        >
                          <span>
                            {t.confidenceLabel}:{' '}
                            <strong
                              style={{
                                color:
                                  analysis.breakdown.sampleConfidence === 'HIGH'
                                    ? '#15803d'
                                    : analysis.breakdown.sampleConfidence === 'MEDIUM'
                                      ? '#b45309'
                                      : '#b91c1c',
                              }}
                            >
                              {analysis.breakdown.sampleConfidence === 'HIGH'
                                ? t.confHigh
                                : analysis.breakdown.sampleConfidence === 'MEDIUM'
                                  ? t.confMedium
                                  : t.confLow}
                            </strong>
                            {analysis.breakdown.trustMargin !== undefined
                              ? ` (±${analysis.breakdown.trustMargin})`
                              : ''}
                          </span>
                          {analysis.breakdown.ratingCiLow !== undefined &&
                            analysis.breakdown.ratingCiHigh !== undefined && (
                              <span>
                                95% CI: {analysis.breakdown.ratingCiLow}–
                                {analysis.breakdown.ratingCiHigh}
                              </span>
                            )}
                        </div>

                        {analysis.breakdown.lowDataWarning && (
                          <div
                            style={{
                              padding: '6px 8px',
                              borderRadius: 8,
                              background: '#fffbeb',
                              border: '1px solid #fde68a',
                              color: '#92400e',
                              fontSize: 11,
                              marginBottom: 8,
                            }}
                          >
                            {analysis.breakdown.lowDataWarning}
                          </div>
                        )}

                        <ScoreBar
                          label={`${t.scoreProduct} (Bayesian ${analysis.breakdown.bayesianRating}/5)`}
                          value={analysis.breakdown.productScore}
                        />
                        <ScoreBar label={t.scoreSeller} value={analysis.breakdown.sellerScore} />
                        <ScoreBar label={t.scorePrice} value={analysis.breakdown.priceScore} />
                      </>
                    )}

                    {analysis.reviewInsights && (
                      <div style={{ fontSize: 11.5, color: '#475569', marginTop: 4 }}>
                        {t.satisfaction}:{' '}
                        <strong>
                          {lang === 'en'
                            ? `${analysis.reviewInsights.sentimentScore}%`
                            : `%${analysis.reviewInsights.sentimentScore}`}
                        </strong>{' '}
                        ({product.reviews.length} {t.reviewsAnalyzed})
                      </div>
                    )}

                    {analysis.reviewInsights && analysis.reviewInsights.chronicIssues.length > 0 && (
                      <div
                        style={{
                          marginTop: 8,
                          padding: '6px 8px',
                          borderRadius: 8,
                          background: '#fef2f2',
                          color: '#991b1b',
                          fontSize: 12,
                        }}
                      >
                        <strong>{t.chronicWarning}:</strong>{' '}
                        {analysis.reviewInsights.chronicIssues.join(' • ')}
                      </div>
                    )}

                    <div style={{ fontSize: 11.5, color: '#4b5563', marginTop: 8 }}>
                      {analysis.priceStatus}
                    </div>

                    <PriceChart
                      points={analysis.priceHistory || []}
                      currency={product.currency || 'TRY'}
                      lang={lang}
                      t={t}
                    />
                  </div>
                )}
              </div>

              {/* Active Product Cross-Marketplace Comparison Card */}
              <div
                style={{
                  padding: 12,
                  borderRadius: 12,
                  border: '1px solid #bfdbfe',
                  background: '#eff6ff',
                }}
              >
                <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 8 }}>
                  {t.compareOtherSitesTitle}
                </div>

                {analysis.alternatives && analysis.alternatives.length > 0 && (
                  <div style={{ display: 'grid', gap: 8, marginBottom: 8 }}>
                    {analysis.alternatives.map((alt) => {
                      const pMeta = PLATFORM_META[alt.platform];
                      const reasonLabel = formatMatchReason(alt.matchReason, lang);
                      const isCheaper =
                        alt.priceDiff !== null && alt.priceDiff !== undefined && alt.priceDiff < 0;
                      return (
                        <a
                          key={alt.productId}
                          href={alt.url}
                          target="_blank"
                          rel="noreferrer"
                          style={{
                            display: 'block',
                            textDecoration: 'none',
                            color: '#111827',
                            background: '#ffffff',
                            padding: 8,
                            borderRadius: 8,
                            border: '1px solid #dbeafe',
                            fontSize: 12,
                          }}
                        >
                          <div
                            style={{
                              display: 'flex',
                              justifyContent: 'space-between',
                              alignItems: 'center',
                              gap: 4,
                            }}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                              <span
                                style={{
                                  fontSize: 10,
                                  fontWeight: 700,
                                  padding: '1px 6px',
                                  borderRadius: 999,
                                  background: pMeta.bg,
                                  color: pMeta.color,
                                }}
                              >
                                {pMeta.label}
                              </span>
                              {reasonLabel && (
                                <span
                                  style={{
                                    fontSize: 9.5,
                                    fontWeight: 600,
                                    padding: '1px 5px',
                                    borderRadius: 999,
                                    background: '#f1f5f9',
                                    color: '#475569',
                                  }}
                                >
                                  {reasonLabel}
                                </span>
                              )}
                            </div>
                            <strong>{formatPrice(alt.price, alt.currency, lang, t.noPrice)}</strong>
                          </div>
                          <div style={{ marginTop: 4, fontWeight: 600 }}>{alt.title}</div>
                          {alt.priceDiff !== null && alt.priceDiff !== undefined && (
                            <div
                              style={{
                                marginTop: 2,
                                fontSize: 11,
                                color: isCheaper ? '#15803d' : '#b45309',
                              }}
                            >
                              {formatPrice(Math.abs(alt.priceDiff), alt.currency, lang, t.noPrice)}{' '}
                              {isCheaper ? t.cheaper : t.moreExpensive}
                            </div>
                          )}
                        </a>
                      );
                    })}
                  </div>
                )}

                {otherSitesToSearch.length > 0 && (
                  <div>
                    <div style={{ fontSize: 11, color: '#475569', marginBottom: 6 }}>
                      {t.compareOtherSitesHint}
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                      {otherSitesToSearch.map((p) => {
                        const meta = PLATFORM_META[p];
                        return (
                          <a
                            key={p}
                            href={buildMarketplaceSearchUrl(
                              p,
                              product.title,
                              product.brand,
                              product.sku
                            )}
                            target="_blank"
                            rel="noreferrer"
                            style={{
                              padding: '5px 9px',
                              borderRadius: 8,
                              background: '#ffffff',
                              border: `1px solid ${meta.color}`,
                              color: meta.color,
                              textDecoration: 'none',
                              fontSize: 11.5,
                              fontWeight: 700,
                            }}
                          >
                            {meta.label} {t.checkOnSite}
                          </a>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: MY HISTORY */}
      {activeTab === 'compare' && (
        <div>
          <div style={{ fontSize: 11, color: '#6b7280', marginBottom: 6 }}>{t.filterHint}</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
            {ALL_PLATFORMS.map((p) => {
              const active = selectedPlatforms.includes(p);
              const meta = PLATFORM_META[p];
              return (
                <button
                  key={p}
                  onClick={() => togglePlatform(p)}
                  style={{
                    padding: '5px 10px',
                    borderRadius: 999,
                    border: active ? `1.5px solid ${meta.color}` : '1px solid #d1d5db',
                    background: active ? meta.bg : '#ffffff',
                    color: active ? meta.color : '#6b7280',
                    fontSize: 12,
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  {active ? '✓ ' : ''}
                  {meta.label}
                </button>
              );
            })}
          </div>

          <div style={{ display: 'flex', gap: 6, marginBottom: 10 }}>
            <input
              type="text"
              placeholder={t.searchPlaceholder}
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && fetchTrackedProducts()}
              style={{
                flex: 1,
                padding: '7px 10px',
                borderRadius: 8,
                border: '1px solid #d1d5db',
                fontSize: 12,
              }}
            />
            <button
              onClick={fetchTrackedProducts}
              style={{
                padding: '7px 10px',
                borderRadius: 8,
                border: 'none',
                background: '#111827',
                color: '#ffffff',
                fontSize: 12,
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              {t.searchBtn}
            </button>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 10 }}>
            <span style={{ fontSize: 12, color: '#4b5563' }}>
              {trackedProducts.length} {t.listedProducts}
            </span>
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as 'updated' | 'price_asc' | 'rating_desc')}
              style={{
                fontSize: 12,
                padding: '3px 6px',
                borderRadius: 6,
                border: '1px solid #d1d5db',
              }}
            >
              <option value="updated">{t.sortUpdated}</option>
              <option value="price_asc">{t.sortPriceAsc}</option>
              <option value="rating_desc">{t.sortRatingDesc}</option>
            </select>
          </div>

          {pinnedProducts.length >= 2 && (
            <div
              style={{
                marginBottom: 12,
                padding: 10,
                borderRadius: 10,
                background: '#f8fafc',
                border: '1px solid #cbd5e1',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  fontSize: 12,
                  fontWeight: 700,
                  marginBottom: 8,
                }}
              >
                <span>
                  {t.sideBySide} ({pinnedProducts.length})
                </span>
                <button
                  onClick={() => setPinnedIds([])}
                  style={{
                    border: 'none',
                    background: 'transparent',
                    color: '#dc2626',
                    fontSize: 11,
                    cursor: 'pointer',
                  }}
                >
                  {t.clear}
                </button>
              </div>
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11 }}>
                  <thead>
                    <tr style={{ borderBottom: '1px solid #e2e8f0' }}>
                      <th style={{ textAlign: 'left', padding: 4 }}>{t.colSite}</th>
                      <th style={{ textAlign: 'left', padding: 4 }}>{t.colPrice}</th>
                      <th style={{ textAlign: 'left', padding: 4 }}>{t.colRating}</th>
                      <th style={{ textAlign: 'left', padding: 4 }}>{t.colSeller}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pinnedProducts.map((p) => (
                      <tr key={p.id} style={{ borderBottom: '1px solid #f1f5f9' }}>
                        <td style={{ padding: 4, fontWeight: 700 }}>
                          {PLATFORM_META[p.platform].label}
                        </td>
                        <td style={{ padding: 4, fontWeight: 700 }}>
                          {formatPrice(p.latestPrice, p.currency, lang, t.noPrice)}
                        </td>
                        <td style={{ padding: 4 }}>
                          {p.rating ?? '-'} ({p.reviewCount ?? 0})
                        </td>
                        <td style={{ padding: 4 }}>{p.seller || '-'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {compareLoading ? (
            <div style={{ fontSize: 12, color: '#6b7280', padding: 12 }}>{t.loading}</div>
          ) : trackedProducts.length === 0 ? (
            <div style={{ fontSize: 12, color: '#6b7280', padding: 12 }}>{t.emptyHistory}</div>
          ) : (
            <div style={{ display: 'grid', gap: 8 }}>
              {trackedProducts.map((item) => {
                const meta = PLATFORM_META[item.platform];
                const pinned = pinnedIds.includes(item.id);
                return (
                  <div
                    key={item.id}
                    style={{
                      padding: 10,
                      borderRadius: 10,
                      border: pinned ? '1.5px solid #2563eb' : '1px solid #e5e7eb',
                      background: '#ffffff',
                      fontSize: 12,
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                      }}
                    >
                      <span
                        style={{
                          fontSize: 10,
                          fontWeight: 700,
                          padding: '2px 7px',
                          borderRadius: 999,
                          background: meta.bg,
                          color: meta.color,
                        }}
                      >
                        {meta.label}
                      </span>
                      <strong>{formatPrice(item.latestPrice, item.currency, lang, t.noPrice)}</strong>
                    </div>

                    <div style={{ fontWeight: 600, marginTop: 6, lineHeight: 1.35 }}>
                      {item.title}
                    </div>

                    <div style={{ fontSize: 11, color: '#6b7280', marginTop: 4 }}>
                      {item.seller || t.noSeller} • {t.ratingLabel}: {item.rating ?? '-'} (
                      {item.reviewCount ?? 0})
                    </div>

                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        marginTop: 8,
                        gap: 6,
                      }}
                    >
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button
                          onClick={() => togglePin(item.id)}
                          style={{
                            padding: '4px 8px',
                            borderRadius: 6,
                            border: '1px solid #d1d5db',
                            background: pinned ? '#dbeafe' : '#f9fafb',
                            color: pinned ? '#1d4ed8' : '#374151',
                            fontSize: 11,
                            fontWeight: 600,
                            cursor: 'pointer',
                          }}
                        >
                          {pinned ? t.pinned : t.pin}
                        </button>
                        <button
                          onClick={() => handleRemoveHistory(item.id)}
                          style={{
                            padding: '4px 8px',
                            borderRadius: 6,
                            border: '1px solid #fecaca',
                            background: '#fef2f2',
                            color: '#b91c1c',
                            fontSize: 11,
                            fontWeight: 600,
                            cursor: 'pointer',
                          }}
                        >
                          {t.remove}
                        </button>
                      </div>
                      <a
                        href={item.url}
                        target="_blank"
                        rel="noreferrer"
                        style={{
                          padding: '4px 8px',
                          borderRadius: 6,
                          background: '#111827',
                          color: '#ffffff',
                          textDecoration: 'none',
                          fontSize: 11,
                          fontWeight: 600,
                        }}
                      >
                        {t.goToSite}
                      </a>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}