import { extractProductIdentifiers } from '../shared/identifiers';
import type { ExtractedProduct, ReviewSample } from '../shared/types';

function parsePrice(raw: unknown): number | null {
  if (typeof raw === 'number' && !Number.isNaN(raw)) return raw > 0 ? raw : null;
  if (typeof raw !== 'string') return null;

  const tlMatches = raw.match(/\d+(?:\.\d{3})*(?:,\d{1,2})?(?=\s*TL\b)/gi);
  const target = tlMatches ? tlMatches[tlMatches.length - 1] : raw;

  const cleaned = target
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
  return match?.[1] ?? null;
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

function extractDomCartPrice(): number | null {
  const ignoredPromoTerms = /2\.\s*ürün|3\.\s*ürün|kupon|alt limit|taksit|kargo/i;

  // 1. Scan buy-box area for unconditional "Sepette 4.283,94 TL" text
  const buyButton = Array.from(document.querySelectorAll('button')).find((btn) =>
    /sepete ekle|şimdi al|tükeniyor/i.test(btn.textContent || '')
  );
  let root: HTMLElement | null = buyButton?.parentElement || null;
  for (let i = 0; i < 7 && root && root.parentElement && root.parentElement !== document.body; i++) {
    root = root.parentElement;
  }

  const searchRoot: ParentNode = root || document;
  const nodes = searchRoot.querySelectorAll('div, span, p, strong');
  for (const node of nodes) {
    if (node.children.length > 3) continue;
    if (isInsideIgnoredArea(node) || !isElementVisible(node)) continue;

    const text = node.textContent?.replace(/\s+/g, ' ').trim() || '';
    if (text.length > 45) continue;

    const match = text.match(/sepette\s*:?\s*(\d+(?:\.\d{3})*(?:,\d{1,2})?\s*TL)/i);
    if (!match?.[1]) continue;

    if (ignoredPromoTerms.test(text)) continue;
    const parentText = (node.parentElement?.textContent || '').replace(/\s+/g, ' ').trim();
    if (parentText.length < 70 && ignoredPromoTerms.test(parentText)) continue;

    const val = parsePrice(match[1]);
    if (val !== null) return val;
  }

  // 2. Fallback to explicit Trendyol campaign/cart price selectors
  const cartSelectors = [
    '[data-testid="ty-plus-price"]',
    '.ty-plus-price-discounted-price',
    '[class*="ty-plus-price"]',
    '[class*="campaign-price"]',
    '[class*="basket-price"]',
  ];

  for (const selector of cartSelectors) {
    for (const node of document.querySelectorAll(selector)) {
      if (isInsideIgnoredArea(node) || !isElementVisible(node)) continue;
      const text = node.textContent?.replace(/\s+/g, ' ').trim() || '';
      if (ignoredPromoTerms.test(text)) continue;

      const parentText = (node.parentElement?.textContent || '').replace(/\s+/g, ' ').trim();
      if (parentText.length < 70 && ignoredPromoTerms.test(parentText)) continue;

      const val = parsePrice(text);
      if (val !== null) return val;
    }
  }

  return null;
}

function extractDomPricing(): { price: number | null; originalPrice: number | null } {
  const currentSelectors = [
    '[data-testid="price-current-price"]',
    '.prc-dsc',
    '[class*="price-view"] [class*="discounted"]',
    '[class*="new-price"]',
  ];
  const originalSelectors = [
    '.prc-org',
    '[class*="prc-org"]',
    '[class*="price-view"] [class*="original"]',
    '[class*="old-price"]',
  ];

  let regularPrice: number | null = null;
  let originalPrice: number | null = null;

  for (const selector of currentSelectors) {
    for (const node of document.querySelectorAll(selector)) {
      if (isInsideIgnoredArea(node) || !isElementVisible(node)) continue;
      const val = parsePrice(node.textContent || '');
      if (val !== null) {
        regularPrice = val;
        break;
      }
    }
    if (regularPrice !== null) break;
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

  if (regularPrice === null) {
    const buyButton = Array.from(document.querySelectorAll('button')).find((btn) =>
      /sepete ekle|şimdi al|tükeniyor/i.test(btn.textContent || '')
    );
    let container: HTMLElement | null = buyButton?.parentElement || null;
    for (let depth = 0; depth < 6 && container && container !== document.body; depth++) {
      const found = scanStandalonePricesInRoot(container);
      if (found.current.length > 0) {
        const activeRegular = Math.min(...found.current);
        regularPrice = activeRegular;
        originalPrice = found.original.find((v) => v > activeRegular) ?? originalPrice;
        break;
      }
      container = container.parentElement;
    }
  }

  if (regularPrice === null) {
    const fallback = scanStandalonePricesInRoot(document);
    if (fallback.current.length > 0) {
      const activeRegular = fallback.current[0];
      regularPrice = activeRegular;
      originalPrice = fallback.original.find((v) => v > activeRegular) ?? originalPrice;
    }
  }

  // Prefer unconditional "Sepette ... TL" cart price when present and lower than regular price
  const cartPrice = extractDomCartPrice();
  if (
    cartPrice !== null &&
    (regularPrice === null || (cartPrice < regularPrice && cartPrice >= regularPrice * 0.2))
  ) {
    const listPrice =
      regularPrice && regularPrice > cartPrice
        ? Math.max(regularPrice, originalPrice ?? 0)
        : originalPrice && originalPrice > cartPrice
          ? originalPrice
          : null;
    return { price: cartPrice, originalPrice: listPrice };
  }

  return {
    price: regularPrice,
    originalPrice:
      originalPrice && regularPrice && originalPrice > regularPrice ? originalPrice : null,
  };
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
  const directSelectors = [
    '[data-testid="merchant-score"]',
    '[class*="sl-pn"]',
    '[class*="seller-score"]',
    '[class*="merchant-score"]',
  ];
  for (const sel of directSelectors) {
    const node = document.querySelector(sel);
    if (node && isInsideIgnoredArea(node)) continue;
    const val = parseNumber(node?.textContent);
    if (val !== null && val > 0 && val <= 10) return val;
  }

  // Scan inside merchant link container for numeric score badge (e.g., 8.3)
  const merchantLink = Array.from(document.querySelectorAll('a[href*="/magaza/"]')).find(
    (el) => !isInsideIgnoredArea(el) && isElementVisible(el)
  );
  let box: HTMLElement | null = merchantLink?.parentElement || null;
  for (let depth = 0; depth < 3 && box && box !== document.body; depth++) {
    if ((box.textContent || '').length > 180) break;
    for (const el of box.querySelectorAll('span, div')) {
      if (el.children.length > 0) continue;
      const txt = el.textContent?.trim() || '';
      if (/^\d{1,2}[.,]\d$/.test(txt)) {
        const val = parseNumber(txt);
        if (val !== null && val > 0 && val <= 10) return val;
      }
    }
    box = box.parentElement;
  }

  return null;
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

  const resolvedTitle = extractDomTitle() || jsonLd?.name || 'Unknown Product';
  const identifiers = extractProductIdentifiers(jsonLd, resolvedTitle);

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
    title: resolvedTitle,
    brand: typeof jsonLd?.brand === 'string' ? jsonLd.brand : jsonLd?.brand?.name,
    gtin: identifiers.gtin,
    sku: identifiers.sku,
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