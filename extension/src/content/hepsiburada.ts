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
  const val = Number.parseFloat(cleaned);
  return Number.isNaN(val) || val <= 0 ? null : val;
}

function parseNumber(raw: unknown): number | null {
  if (typeof raw === 'number' && !Number.isNaN(raw)) return raw;
  if (typeof raw !== 'string') return null;
  const match = raw.replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.').match(/\d+(\.\d+)?/);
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

function isInsideIgnoredArea(el: Element): boolean {
  return Boolean(
    el.closest(
      'a[href*="-p-"], [class*="recommendation"], [class*="carousel"], [class*="slider"], [class*="other-merchant"], [class*="installment"], [class*="taksit"]'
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

function extractHepsiburadaCartPrice(): number | null {
  const ignoredPromoTerms =
    /premium|kazanc|indirim tutar|tasarruf|taksit|kupon|alt limit|2\.\s*ürün|3\.\s*ürün|kargo/i;

  // 1. Scan near visible "Sepete özel fiyat" label (layout-resilient)
  const labelCandidates = document.querySelectorAll('span, div, p, strong');
  for (const el of labelCandidates) {
    if (el.children.length > 2) continue;
    if (isInsideIgnoredArea(el) || !isElementVisible(el)) continue;

    const labelText = el.textContent?.replace(/\s+/g, ' ').trim() || '';
    if (labelText.length > 35) continue;
    if (!/sepete\s+özel\s+fiyat|sepet\s+fiyatı/i.test(labelText)) continue;

    let container: HTMLElement | null = el.parentElement;
    for (let depth = 0; depth < 4 && container && container !== document.body; depth++) {
      if ((container.textContent || '').length > 180) break;

      const priceNodes = container.querySelectorAll('span, div, p, strong, b');
      for (const node of priceNodes) {
        if (node === el || el.contains(node) || node.children.length > 1) continue;
        if (!isElementVisible(node)) continue;
        if (isStrikethrough(node) || (node.parentElement && isStrikethrough(node.parentElement))) {
          continue;
        }
        if (node.closest('button')) continue;

        const ownText = node.textContent?.replace(/\s+/g, ' ').trim() || '';
        if (!/^\d{1,3}(?:\.\d{3})*(?:,\d{1,2})?\s*TL$/i.test(ownText)) continue;

        const parent = node.parentElement;
        if (ignoredPromoTerms.test(ownText)) continue;
        if (
          parent &&
          parent !== container &&
          (parent.textContent || '').length < 60 &&
          ignoredPromoTerms.test(parent.textContent || '')
        ) {
          continue;
        }

        const val = parsePrice(ownText);
        if (val !== null) return val;
      }

      container = container.parentElement;
    }
  }

  // 2. Fallback to explicit checkout/basket price attributes
  const selectors = [
    '[data-test-id="checkout-price"]',
    '[data-test-id="price-checkout-price"]',
    '[data-test-id="basket-price"]',
    '[data-test-id="final-price"]',
    '[class*="checkoutPrice"]',
    '[class*="checkout-price"]',
  ];

  for (const selector of selectors) {
    for (const node of document.querySelectorAll(selector)) {
      if (isInsideIgnoredArea(node) || !isElementVisible(node)) continue;
      if (isStrikethrough(node)) continue;
      const text = node.textContent?.replace(/\s+/g, ' ').trim() || '';
      if (ignoredPromoTerms.test(text)) continue;

      const val = parsePrice(text);
      if (val !== null) return val;
    }
  }

  return null;
}

function readJsonLdProduct(): Record<string, any> | null {
  const scripts = document.querySelectorAll('script[type="application/ld+json"]');
  for (const script of scripts) {
    try {
      const parsed = JSON.parse(script.textContent || '{}');
      const items = Array.isArray(parsed) ? parsed : parsed['@graph'] || [parsed];
      for (const item of items) {
        if (item?.['@type'] === 'Product') return item;
      }
    } catch {
      // Ignore malformed JSON-LD
    }
  }
  return null;
}

function extractReviewsFromDoc(doc: Document): ReviewSample[] {
  const seen = new Set<string>();
  const reviews: ReviewSample[] = [];

  const add = (text: string) => {
    const clean = text.replace(/\s+/g, ' ').trim();
    if (clean.length < 15 || clean.length > 2000 || seen.has(clean)) return;
    if (/^https?:\/\//i.test(clean) || /cookie|çerez|gizlilik|bu değerlendirme faydalı/i.test(clean)) {
      return;
    }
    seen.add(clean);
    reviews.push({ text: clean });
  };

  const nodes = doc.querySelectorAll(
    '[class*="hermes-ReviewCard-module-"] span[style*="text-align"], [class*="hermes-ReviewCard"] span[itemprop="description"], [data-test-id="review-card-text"]'
  );
  for (const node of nodes) {
    if (node.children.length > 0) continue;
    add(node.textContent || '');
    if (reviews.length >= 25) break;
  }

  return reviews;
}

function extractReviewsFromHtml(html: string): ReviewSample[] {
  const seen = new Set<string>();
  const reviews: ReviewSample[] = [];

  const add = (text: string) => {
    const clean = text.replace(/\s+/g, ' ').trim();
    if (clean.length < 15 || clean.length > 2000 || seen.has(clean)) return;
    if (/^https?:\/\//i.test(clean) || /cookie|çerez|gizlilik/i.test(clean)) return;
    seen.add(clean);
    reviews.push({ text: clean });
  };

  const jsonRegex = /"review"\s*:\s*\{[^}]*"content"\s*:\s*"((?:[^"\\]|\\.)+)"/g;
  let match: RegExpExecArray | null;
  while ((match = jsonRegex.exec(html)) !== null) {
    add(decodeJsonString(match[1]));
    if (reviews.length >= 25) return reviews;
  }

  const doc = new DOMParser().parseFromString(html, 'text/html');
  for (const r of extractReviewsFromDoc(doc)) {
    add(r.text);
    if (reviews.length >= 25) break;
  }

  return reviews;
}

async function collectHepsiburadaReviews(jsonLd: Record<string, any> | null): Promise<ReviewSample[]> {
  const seen = new Set<string>();
  const reviews: ReviewSample[] = [];

  const addReview = (text: string, rating?: number, author?: string, date?: string) => {
    const clean = text.replace(/\s+/g, ' ').trim();
    if (clean.length < 15 || seen.has(clean)) return;
    seen.add(clean);
    reviews.push({ text: clean, rating, author, date });
  };

  for (const r of extractReviewsFromDoc(document)) addReview(r.text);

  if (jsonLd?.review) {
    const list = Array.isArray(jsonLd.review) ? jsonLd.review : [jsonLd.review];
    for (const r of list) {
      addReview(
        r?.reviewBody || r?.description || '',
        parseNumber(r?.reviewRating?.ratingValue) ?? undefined,
        typeof r?.author === 'string' ? r.author : r?.author?.name,
        r?.datePublished
      );
    }
  }

  if (reviews.length < 3) {
    for (const script of document.querySelectorAll('script')) {
      const txt = script.textContent || '';
      if (txt.includes('"review"') && txt.includes('"content"')) {
        for (const r of extractReviewsFromHtml(txt)) addReview(r.text);
      }
    }
  }

  if (reviews.length < 3) {
    try {
      const cleanBase = window.location.href
        .split('?')[0]
        .replace(/\/$/, '')
        .replace(/-yorumlari$/, '');
      const res = await fetch(`${cleanBase}-yorumlari`, { credentials: 'include' });
      if (res.ok) {
        const html = await res.text();
        for (const r of extractReviewsFromHtml(html)) addReview(r.text);
      }
    } catch {
      // Ignore fetch errors
    }
  }

  return reviews.slice(0, 25);
}

export async function extractHepsiburadaProduct(): Promise<ExtractedProduct> {
  const jsonLd = readJsonLdProduct();
  const offer = Array.isArray(jsonLd?.offers) ? jsonLd.offers[0] : jsonLd?.offers;

  let domPrice: number | null = null;
  for (const node of document.querySelectorAll(
    '[data-test-id="price-current-price"], [data-test-id="default-price"] span, #offering-price'
  )) {
    if (isInsideIgnoredArea(node)) continue;
    const val = parsePrice(node.textContent);
    if (val !== null) {
      domPrice = val;
      break;
    }
  }

  let domOriginal: number | null = null;
  for (const node of document.querySelectorAll(
    '[data-test-id="prev-price"], [data-test-id="price-prev-price"], del'
  )) {
    if (isInsideIgnoredArea(node)) continue;
    const val = parsePrice(node.textContent);
    if (val !== null) {
      domOriginal = val;
      break;
    }
  }

  const regularPrice = domPrice ?? parsePrice(offer?.price) ?? parsePrice(offer?.lowPrice);
  const cartPrice = extractHepsiburadaCartPrice();

  let price = regularPrice;
  let originalPrice = domOriginal && price && domOriginal > price ? domOriginal : null;

  if (
    cartPrice !== null &&
    (regularPrice === null || (cartPrice < regularPrice && cartPrice >= regularPrice * 0.2))
  ) {
    price = cartPrice;
    const candidateOriginal = Math.max(regularPrice ?? 0, domOriginal ?? 0);
    originalPrice = candidateOriginal > cartPrice ? candidateOriginal : null;
  }

  const title =
    document.querySelector('h1[data-test-id="title"], h1#product-name, h1')?.textContent?.trim() ||
    jsonLd?.name ||
    document.title.replace(/\s*-\s*Hepsiburada.*$/i, '').trim();

  const identifiers = extractProductIdentifiers(jsonLd, title);

  const sellerName =
    document
      .querySelector('[data-test-id="merchant-name"], a[href*="/magaza/"] span, span.seller a')
      ?.textContent?.trim() || offer?.seller?.name;

  const sellerScore = parseNumber(
    document.querySelector('[data-test-id="merchant-rating"], [class*="merchantRating"]')?.textContent
  );

  const rating =
    parseNumber(jsonLd?.aggregateRating?.ratingValue) ??
    parseNumber(document.querySelector('[data-test-id="rating-score"], .rating-star')?.textContent);

  const reviewCount =
    parseNumber(jsonLd?.aggregateRating?.ratingCount) ??
    parseNumber(jsonLd?.aggregateRating?.reviewCount) ??
    parseNumber(document.querySelector('#comments-container, [data-test-id="review-count"]')?.textContent);

  const bodyText = document.body.innerText || '';
  const badgeMatch = bodyText.match(/Son\s+\d+\s+günün\s+en\s+düşük\s+fiyatı/i);
  const isOfficialSeller =
    /hepsiburada/i.test(sellerName || '') || /yetkili satıcı|resmi satıcı/i.test(bodyText);

  const imageUrl = Array.isArray(jsonLd?.image) ? jsonLd.image[0] : jsonLd?.image;
  const reviews = await collectHepsiburadaReviews(jsonLd);

  return {
    platform: 'hepsiburada',
    url: window.location.href,
    title,
    brand: typeof jsonLd?.brand === 'string' ? jsonLd.brand : jsonLd?.brand?.name,
    gtin: identifiers.gtin,
    sku: identifiers.sku,
    price,
    originalPrice,
    priceBadge: badgeMatch ? badgeMatch[0] : null,
    currency: offer?.priceCurrency || 'TRY',
    sellerName,
    sellerScore: sellerScore && sellerScore <= 10 ? sellerScore : null,
    isOfficialSeller,
    rating: rating && rating <= 5 ? rating : null,
    reviewCount: reviewCount !== null ? Math.round(reviewCount) : null,
    imageUrl,
    reviews,
    extractedAt: new Date().toISOString(),
  };
}