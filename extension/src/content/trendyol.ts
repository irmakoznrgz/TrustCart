import type { ExtractedProduct, ReviewSample } from '../shared/types';

function parsePrice(raw: unknown): number | null {
  if (typeof raw === 'number' && !Number.isNaN(raw)) return raw > 0 ? raw : null;
  if (typeof raw !== 'string') return null;

  const cleaned = raw
    .replace(/[^\d.,]/g, '')
    .replace(/\.(?=\d{3}(\D|$))/g, '')
    .replace(',', '.');

  const value = Number.parseFloat(cleaned);
  return Number.isNaN(value) || value <= 0 ? null : value;
}

function parseNumber(raw: unknown): number | null {
  if (typeof raw === 'number' && !Number.isNaN(raw)) return raw;
  if (typeof raw !== 'string') return null;
  const normalized = raw.replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.');
  const match = normalized.match(/\d+(\.\d+)?/);
  if (!match) return null;
  const val = Number.parseFloat(match[0]);
  return Number.isNaN(val) ? null : val;
}

function decodeJsonString(raw: string): string {
  try {
    return JSON.parse(`"${raw}"`);
  } catch {
    return raw;
  }
}

function getCurrentProductId(): string | null {
  const match = window.location.pathname.match(/-p-(\d+)/);
  return match ? match[1] : null;
}

function findProductNode(node: unknown): Record<string, any> | null {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findProductNode(item);
      if (found) return found;
    }
    return null;
  }
  const record = node as Record<string, any>;
  const typeField = record['@type'];
  const isProduct =
    typeField === 'Product' ||
    (Array.isArray(typeField) && typeField.includes('Product'));

  if (isProduct) return record;
  if (record['@graph']) return findProductNode(record['@graph']);
  return null;
}

function readJsonLdProduct(): Record<string, any> | null {
  const currentId = getCurrentProductId();
  const scripts = document.querySelectorAll('script[type="application/ld+json"]');
  for (const script of scripts) {
    try {
      const parsed = JSON.parse(script.textContent || '{}');
      const product = findProductNode(parsed);
      if (!product) continue;

      // Skip stale JSON-LD from SPA navigation if URL product ID doesn't match
      const jsonUrl = typeof product.url === 'string' ? product.url : '';
      if (currentId && jsonUrl && !jsonUrl.includes(`-p-${currentId}`)) {
        continue;
      }
      return product;
    } catch {
      // Ignore malformed JSON-LD blocks
    }
  }
  return null;
}

function isInsideIgnoredArea(el: Element): boolean {
  return Boolean(
    el.closest(
      'a[href*="-p-"], [class*="recommendation"], [class*="similar"], [class*="carousel"], [class*="slider"], [class*="coupon"], [class*="installment"], [class*="taksit"], [class*="other-merchant"]'
    )
  );
}

function isElementVisible(el: Element): boolean {
  if (!(el instanceof HTMLElement)) return false;
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
    return false;
  }
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

function isStrikethrough(el: Element): boolean {
  if (el.tagName === 'DEL' || el.tagName === 'S') return true;
  const style = window.getComputedStyle(el);
  return style.textDecorationLine.includes('line-through');
}

function scanStandalonePricesInRoot(root: ParentNode): {
  current: number[];
  original: number[];
} {
  const current: number[] = [];
  const original: number[] = [];
  const standaloneTlRegex = /^\d{1,3}(?:\.\d{3})*(?:,\d{1,2})?\s*TL$/i;

  const nodes = root.querySelectorAll('span, div, p, strong, del, s');
  for (const node of nodes) {
    if (node.children.length > 0) continue;
    if (isInsideIgnoredArea(node) || !isElementVisible(node)) continue;

    const text = node.textContent?.replace(/\s+/g, ' ').trim() || '';
    if (!standaloneTlRegex.test(text)) continue;

    const parentText = (node.parentElement?.textContent || '').toLowerCase();
    if (
      parentText.includes('taksit') ||
      parentText.includes('kupon') ||
      parentText.includes('alt limit') ||
      parentText.includes('kargo')
    ) {
      continue;
    }

    const val = parsePrice(text);
    if (val === null) continue;

    if (isStrikethrough(node) || (node.parentElement && isStrikethrough(node.parentElement))) {
      original.push(val);
    } else {
      current.push(val);
    }
  }

  return { current, original };
}

function extractDomPricing(): { price: number | null; originalPrice: number | null } {
  // 1. Try explicit Trendyol current/original price selectors first
  const currentSelectors = [
    '[data-testid="price-current-price"]',
    '.prc-dsc',
    '.ty-plus-price-discounted-price',
    '[class*="price-view"] [class*="discounted"]',
    '[class*="campaign-price"]',
    '[class*="new-price"]',
  ];
  const originalSelectors = [
    '.prc-org',
    '[class*="prc-org"]',
    '[class*="price-view"] [class*="original"]',
    '[class*="old-price"]',
  ];

  let price: number | null = null;
  let originalPrice: number | null = null;

  for (const selector of currentSelectors) {
    for (const node of document.querySelectorAll(selector)) {
      if (isInsideIgnoredArea(node) || !isElementVisible(node)) continue;
      const val = parsePrice(node.textContent || '');
      if (val !== null) {
        price = val;
        break;
      }
    }
    if (price !== null) break;
  }

  for (const selector of originalSelectors) {
    for (const node of document.querySelectorAll(selector)) {
      if (isInsideIgnoredArea(node) || !isElementVisible(node)) continue;
      const val = parsePrice(node.textContent || '');
      if (val !== null) {
        originalPrice = val;
        break;
      }
    }
    if (originalPrice !== null) break;
  }

  if (price !== null) {
    return {
      price,
      originalPrice: originalPrice && originalPrice > price ? originalPrice : null,
    };
  }

  // 2. Layout-resilient buy-box scan (walks up from "Sepete Ekle" / "Şimdi Al" button)
  const buyButton = Array.from(document.querySelectorAll('button')).find((btn) =>
    /sepete ekle|şimdi al/i.test(btn.textContent || '')
  );

  let container: HTMLElement | null = buyButton?.parentElement || null;
  for (let depth = 0; depth < 6 && container && container !== document.body; depth++) {
    const found = scanStandalonePricesInRoot(container);
    if (found.current.length > 0) {
      const activePrice = Math.min(...found.current);
      const origCandidate = found.original.find((v) => v > activePrice) ?? null;
      return { price: activePrice, originalPrice: origCandidate };
    }
    container = container.parentElement;
  }

  // 3. Final fallback: scan upper visible viewport excluding recommendation cards
  const fallback = scanStandalonePricesInRoot(document);
  if (fallback.current.length > 0) {
    const activePrice = fallback.current[0];
    const origCandidate = fallback.original.find((v) => v > activePrice) ?? null;
    return { price: activePrice, originalPrice: origCandidate };
  }

  return { price: null, originalPrice: null };
}

interface EmbeddedStateData {
  price: number | null;
  originalPrice: number | null;
  sellerName?: string;
  sellerScore: number | null;
  isOfficialSeller: boolean;
  rating: number | null;
  reviewCount: number | null;
  reviews: ReviewSample[];
}

function extractCommentsFromText(rawText: string): ReviewSample[] {
  const regex = /"comment"\s*:\s*"((?:[^"\\]|\\.)*)"/g;
  const seen = new Set<string>();
  const reviews: ReviewSample[] = [];
  let match: RegExpExecArray | null;

  while ((match = regex.exec(rawText)) !== null) {
    const decoded = decodeJsonString(match[1]).replace(/\s+/g, ' ').trim();
    if (decoded.length >= 15 && !seen.has(decoded)) {
      seen.add(decoded);
      reviews.push({ text: decoded });
    }
    if (reviews.length >= 30) break;
  }
  return reviews;
}

function readEmbeddedScriptData(): EmbeddedStateData {
  const result: EmbeddedStateData = {
    price: null,
    originalPrice: null,
    sellerName: undefined,
    sellerScore: null,
    isOfficialSeller: false,
    rating: null,
    reviewCount: null,
    reviews: [],
  };

  const currentId = getCurrentProductId();
  const scripts = Array.from(document.querySelectorAll('script'));

  for (const script of scripts) {
    const text = script.textContent || '';
    if (text.length < 200) continue;
    if (currentId && !text.includes(currentId)) continue;
    if (
      !text.includes('sellingPrice') &&
      !text.includes('discountedPrice') &&
      !text.includes('averageRating') &&
      !text.includes('merchant')
    ) {
      continue;
    }

    if (result.price === null) {
      const priceMatch =
        text.match(/"discountedPrice"\s*:\s*\{[^}]*"value"\s*:\s*([\d.]+)/) ||
        text.match(/"sellingPrice"\s*:\s*\{[^}]*"value"\s*:\s*([\d.]+)/);
      if (priceMatch) result.price = parsePrice(priceMatch[1]);
    }

    if (result.originalPrice === null) {
      const origMatch =
        text.match(/"originalPrice"\s*:\s*\{[^}]*"value"\s*:\s*([\d.]+)/) ||
        text.match(/"marketPrice"\s*:\s*\{[^}]*"value"\s*:\s*([\d.]+)/);
      if (origMatch) result.originalPrice = parsePrice(origMatch[1]);
    }

    if (!result.sellerName) {
      const sellerMatch =
        text.match(/"merchant"\s*:\s*\{[^}]*"name"\s*:\s*"((?:[^"\\]|\\.)+)"/) ||
        text.match(/"merchantName"\s*:\s*"((?:[^"\\]|\\.)+)"/);
      if (sellerMatch) result.sellerName = decodeJsonString(sellerMatch[1]).trim();
    }

    if (result.sellerScore === null) {
      const scoreMatch =
        text.match(/"sellerScore"\s*:\s*([\d.]+)/) ||
        text.match(/"merchantScore"\s*:\s*([\d.]+)/);
      if (scoreMatch) {
        const val = Number.parseFloat(scoreMatch[1]);
        if (!Number.isNaN(val) && val > 0 && val <= 10) {
          result.sellerScore = Number(val.toFixed(1));
        }
      }
    }

    if (!result.isOfficialSeller) {
      if (
        /"officialMerchant"\s*:\s*true/i.test(text) ||
        /"isOfficial"\s*:\s*true/i.test(text)
      ) {
        result.isOfficialSeller = true;
      }
    }

    if (result.rating === null) {
      const ratingMatch = text.match(/"averageRating"\s*:\s*([\d.]+)/);
      if (ratingMatch) {
        const val = Number.parseFloat(ratingMatch[1]);
        if (!Number.isNaN(val) && val > 0 && val <= 5) {
          result.rating = Number(val.toFixed(2));
        }
      }
    }

    if (result.reviewCount === null) {
      const countMatch =
        text.match(/"totalRatingCount"\s*:\s*(\d+)/) ||
        text.match(/"totalCommentCount"\s*:\s*(\d+)/);
      if (countMatch) result.reviewCount = Number.parseInt(countMatch[1], 10);
    }

    if (result.reviews.length < 30) {
      const found = extractCommentsFromText(text);
      if (found.length > result.reviews.length) result.reviews = found;
    }
  }

  return result;
}

function extractDomPriceBadge(): string | null {
  const bodyText = document.body.innerText || '';
  const match = bodyText.match(/Son\s+\d+\s+Günün\s+En\s+Düşük\s+Fiyatı/i);
  return match ? match[0] : null;
}

function extractDomSellerScore(): number | null {
  const node = document.querySelector('[class*="sl-pn"], [class*="seller-score"]');
  const val = parseNumber(node?.textContent);
  return val !== null && val > 0 && val <= 10 ? val : null;
}

function detectDomOfficialSeller(): boolean {
  const bodyText = document.body.innerText || '';
  return /RESMİ SATICI|YETKİLİ SATICI/i.test(bodyText);
}

function extractDomSeller(): string | undefined {
  const blockedLabels = [
    'kuponun ürünleri',
    'tüm ürünler',
    'mağazayı gör',
    'mağazaya git',
    'satıcı bilgileri',
    'takip et',
  ];
  const candidates = document.querySelectorAll<HTMLElement>(
    '[data-testid="merchant-name"], .merchant-text, a[href*="/magaza/"]'
  );
  for (const node of candidates) {
    if (isInsideIgnoredArea(node)) continue;
    const text = node.textContent?.replace(/\s+/g, ' ').trim();
    if (!text || text.length < 2 || text.length > 60) continue;
    if (blockedLabels.some((bad) => text.toLowerCase().includes(bad))) continue;
    return text;
  }
  return undefined;
}

function extractJsonLdReviews(jsonLd: Record<string, any> | null): ReviewSample[] {
  const rawReviews = jsonLd?.review;
  if (!rawReviews) return [];
  const list = Array.isArray(rawReviews) ? rawReviews : [rawReviews];
  const results: ReviewSample[] = [];
  for (const item of list) {
    const text = (item?.reviewBody || item?.description || '').trim();
    if (text.length < 10) continue;
    results.push({
      author: typeof item?.author === 'string' ? item.author : item?.author?.name,
      rating: parseNumber(item?.reviewRating?.ratingValue) ?? undefined,
      text,
      date: item?.datePublished,
    });
  }
  return results;
}

function extractDomReviews(): ReviewSample[] {
  const nodes = document.querySelectorAll(
    '[data-testid="review-comment"], [class*="comment-text"], [class*="review-text"], .comment p, .rnr-com-tx'
  );
  const seen = new Set<string>();
  const reviews: ReviewSample[] = [];
  for (const node of nodes) {
    const text = node.textContent?.replace(/\s+/g, ' ').trim() || '';
    if (text.length >= 15 && !seen.has(text)) {
      seen.add(text);
      reviews.push({ text });
    }
    if (reviews.length >= 30) break;
  }
  return reviews;
}

async function fetchTrendyolReviewsPage(): Promise<ReviewSample[]> {
  try {
    const cleanBase = window.location.href.split('?')[0].replace(/\/$/, '');
    if (!cleanBase.includes('-p-') || cleanBase.endsWith('/yorumlar')) return [];

    const response = await fetch(`${cleanBase}/yorumlar`, { credentials: 'include' });
    if (!response.ok) return [];

    const html = await response.text();
    const fromScript = extractCommentsFromText(html);
    if (fromScript.length > 0) return fromScript;

    const parser = new DOMParser();
    const doc = parser.parseFromString(html, 'text/html');
    const nodes = doc.querySelectorAll(
      '[data-testid="review-comment"], [class*="comment-text"], .comment p'
    );
    const seen = new Set<string>();
    const reviews: ReviewSample[] = [];
    for (const node of nodes) {
      const text = node.textContent?.replace(/\s+/g, ' ').trim() || '';
      if (text.length >= 15 && !seen.has(text)) {
        seen.add(text);
        reviews.push({ text });
      }
      if (reviews.length >= 30) break;
    }
    return reviews;
  } catch {
    return [];
  }
}

function extractDomTitle(): string {
  const h1 = document.querySelector('h1');
  if (h1?.textContent?.trim()) return h1.textContent.replace(/\s+/g, ' ').trim();
  return document.title.replace(/\s*-\s*Trendyol.*$/i, '').trim();
}

export async function extractTrendyolProduct(): Promise<ExtractedProduct> {
  const jsonLd = readJsonLdProduct();
  const embedded = readEmbeddedScriptData();
  const domPricing = extractDomPricing();
  const offer = Array.isArray(jsonLd?.offers) ? jsonLd.offers[0] : jsonLd?.offers;

  // Priority: 1) Visible DOM buy-box price, 2) Matching JSON-LD price, 3) Embedded script fallback
  const price =
    domPricing.price ??
    parsePrice(offer?.price) ??
    parsePrice(offer?.lowPrice) ??
    embedded.price;

  const originalPrice = domPricing.originalPrice ?? embedded.originalPrice;

  const rating =
    parseNumber(jsonLd?.aggregateRating?.ratingValue) ??
    embedded.rating ??
    parseNumber(
      document.querySelector('[class*="rating-score"], [data-testid="rating-score"]')
        ?.textContent
    );

  const reviewCount =
    parseNumber(jsonLd?.aggregateRating?.ratingCount) ??
    parseNumber(jsonLd?.aggregateRating?.reviewCount) ??
    embedded.reviewCount ??
    parseNumber(
      document.querySelector('[class*="total-review-count"], [href*="/yorumlar"]')
        ?.textContent
    );

  let collectedReviews = [
    ...extractDomReviews(),
    ...extractJsonLdReviews(jsonLd),
    ...embedded.reviews,
  ];
  if (collectedReviews.length < 3) {
    collectedReviews = [...collectedReviews, ...(await fetchTrendyolReviewsPage())];
  }

  const uniqueReviews = new Map<string, ReviewSample>();
  for (const rev of collectedReviews) {
    if (!uniqueReviews.has(rev.text)) uniqueReviews.set(rev.text, rev);
  }

  const imageUrl = Array.isArray(jsonLd?.image)
    ? jsonLd.image[0]
    : typeof jsonLd?.image === 'string'
      ? jsonLd.image
      : undefined;

  return {
    platform: 'trendyol',
    url: window.location.href,
    title: extractDomTitle() || jsonLd?.name || 'Unknown Product',
    brand: typeof jsonLd?.brand === 'string' ? jsonLd.brand : jsonLd?.brand?.name,
    price,
    originalPrice: originalPrice && price && originalPrice > price ? originalPrice : null,
    priceBadge: extractDomPriceBadge(),
    currency: offer?.priceCurrency || 'TRY',
    sellerName: extractDomSeller() || offer?.seller?.name || embedded.sellerName,
    sellerScore: extractDomSellerScore() ?? embedded.sellerScore,
    isOfficialSeller: detectDomOfficialSeller() || embedded.isOfficialSeller,
    rating,
    reviewCount: reviewCount !== null ? Math.round(reviewCount) : null,
    imageUrl,
    reviews: Array.from(uniqueReviews.values()).slice(0, 30),
    extractedAt: new Date().toISOString(),
  };
}