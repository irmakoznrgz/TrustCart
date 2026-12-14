import type { ExtractedProduct, ReviewSample } from '../shared/types';

function parsePrice(raw: unknown): number | null {
  if (typeof raw === 'number' && !Number.isNaN(raw)) return raw > 0 ? raw : null;
  if (typeof raw !== 'string') return null;
  const cleaned = raw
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

  // Current Hepsiburada Hermes ReviewCard span[style*="text-align"]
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

  // 1. Embedded JSON review content in Hepsiburada SSR state
  const jsonRegex = /"review"\s*:\s*\{[^}]*"content"\s*:\s*"((?:[^"\\]|\\.)+)"/g;
  let match: RegExpExecArray | null;
  while ((match = jsonRegex.exec(html)) !== null) {
    add(decodeJsonString(match[1]));
    if (reviews.length >= 25) return reviews;
  }

  // 2. Parsed DOM Hermes ReviewCard nodes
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

  // Fetch same-origin "-yorumlari" page silently so user stays on product tab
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

  const domPrice = parsePrice(
    document.querySelector(
      '[data-test-id="price-current-price"], [data-test-id="default-price"] span, #offering-price'
    )?.textContent
  );
  const domOriginal = parsePrice(
    document.querySelector(
      '[data-test-id="prev-price"], [data-test-id="price-prev-price"], del'
    )?.textContent
  );

  const price = domPrice ?? parsePrice(offer?.price) ?? parsePrice(offer?.lowPrice);
  const title =
    document.querySelector('h1[data-test-id="title"], h1#product-name, h1')?.textContent?.trim() ||
    jsonLd?.name ||
    document.title.replace(/\s*-\s*Hepsiburada.*$/i, '').trim();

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
    price,
    originalPrice: domOriginal && price && domOriginal > price ? domOriginal : null,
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