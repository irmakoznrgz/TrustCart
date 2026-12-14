import type { ExtractedProduct, ReviewSample } from '../shared/types';

function parsePrice(raw: unknown): number | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw
    .replace(/[^\d.,]/g, '')
    .replace(/\.(?=\d{3}(\D|$))/g, '')
    .replace(',', '.');
  const val = Number.parseFloat(cleaned);
  return Number.isNaN(val) || val <= 0 ? null : val;
}

function parseNumber(raw: unknown): number | null {
  if (typeof raw !== 'string') return null;
  const match = raw.replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.').match(/\d+(\.\d+)?/);
  if (!match) return null;
  const val = Number.parseFloat(match[0]);
  return Number.isNaN(val) ? null : val;
}

function parseAmazonRating(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const trMatch = raw.match(/üzerinden\s*(\d+(?:[.,]\d+)?)/i);
  if (trMatch) return Number.parseFloat(trMatch[1].replace(',', '.'));

  const enMatch = raw.match(/(\d+(?:[.,]\d+)?)\s*out of\s*5/i);
  if (enMatch) return Number.parseFloat(enMatch[1].replace(',', '.'));

  const direct = parseNumber(raw);
  return direct !== null && direct <= 5 ? direct : null;
}

function parseReviewsFromDoc(doc: Document): ReviewSample[] {
  const seen = new Set<string>();
  const reviews: ReviewSample[] = [];

  const addReview = (text: string, card?: Element | null) => {
    const clean = text.replace(/\s+/g, ' ').trim();
    if (clean.length < 10 || seen.has(clean)) return;
    seen.add(clean);

    const ratingText =
      card?.querySelector(
        '[data-hook="review-star-rating"] .a-icon-alt, i.review-rating .a-icon-alt, .a-icon-star .a-icon-alt'
      )?.textContent || '';
    const author = card?.querySelector('.a-profile-name')?.textContent?.trim();
    const date = card?.querySelector('[data-hook="review-date"]')?.textContent?.trim();

    reviews.push({
      text: clean,
      rating: parseAmazonRating(ratingText) ?? undefined,
      author,
      date,
    });
  };

  // 1. Current Amazon TR rich-content review blocks
  const richContainers = doc.querySelectorAll('[data-hook="reviewRichContentContainer"]');
  for (const container of richContainers) {
    const card = container.closest(
      '[data-hook="review"], li[id^="customer_review-"], div[id^="R"].a-section, .review'
    );
    addReview(container.textContent || '', card);
    if (reviews.length >= 25) return reviews;
  }

  // 2. Classic Amazon review cards fallback
  const cards = doc.querySelectorAll('[data-hook="review"], li[id^="customer_review-"], .review');
  for (const card of cards) {
    const bodyNode =
      card.querySelector('[data-hook="reviewRichContentContainer"]') ||
      card.querySelector('[data-hook="review-body"]') ||
      card.querySelector('[data-hook="review-collapsed"]') ||
      card.querySelector('.review-text-content');
    if (bodyNode) {
      addReview(bodyNode.textContent || '', card);
    }
    if (reviews.length >= 25) break;
  }

  return reviews;
}

async function collectAmazonReviews(): Promise<ReviewSample[]> {
  const reviews = parseReviewsFromDoc(document);
  if (reviews.length >= 3) return reviews;

  const asinMatch = window.location.pathname.match(/\/(?:dp|gp\/product)\/([A-Z0-9]{10})/i);
  if (!asinMatch) return reviews;

  try {
    const res = await fetch(`https://www.amazon.com.tr/product-reviews/${asinMatch[1]}`, {
      credentials: 'include',
    });
    if (res.ok) {
      const html = await res.text();
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const fetched = parseReviewsFromDoc(doc);
      const seen = new Set(reviews.map((r) => r.text));
      for (const item of fetched) {
        if (!seen.has(item.text)) {
          seen.add(item.text);
          reviews.push(item);
        }
      }
    }
  } catch {
    // Ignore fetch errors
  }

  return reviews.slice(0, 25);
}

function extractAmazonSeller(): string | undefined {
  const candidates = [
    document.querySelector('[tabular-attribute-name="Satıcı"] a')?.textContent,
    document.querySelector('[tabular-attribute-name="Satıcı"] .tabular-buybox-text-message')
      ?.textContent,
    document.querySelector('#merchantInfoFeature_feature_div a#sellerProfileTriggerId')
      ?.textContent,
    document.querySelector('#sellerProfileTriggerId')?.textContent,
  ];

  for (const raw of candidates) {
    const text = raw?.replace(/\s+/g, ' ').trim();
    if (!text || text.length < 2) continue;
    if (/daha fazla bilgi|satıcı hakkında|learn more/i.test(text)) continue;
    return text;
  }

  const merchantText =
    document.querySelector('#merchantInfoFeature_feature_div, #merchant-info')?.textContent || '';
  if (/amazon\.com\.tr/i.test(merchantText)) return 'Amazon.com.tr';
  return undefined;
}

export async function extractAmazonProduct(): Promise<ExtractedProduct> {
  const title =
    document.querySelector('#productTitle')?.textContent?.replace(/\s+/g, ' ').trim() ||
    document.title.replace(/\s*:\s*Amazon\.com\.tr.*$/i, '').trim();

  const brandRaw = document.querySelector('#bylineInfo')?.textContent?.trim() || '';
  const brand =
    brandRaw
      .replace(/^(Marka:\s*|Visit the\s*)/gi, '')
      .replace(/\s*(Mağazasını|Store'u)\s*ziyaret edin$/i, '')
      .trim() || undefined;

  const price =
    parsePrice(
      document.querySelector(
        '#corePriceDisplay_desktop_feature_div .priceToPay .a-offscreen, #corePrice_feature_div .a-offscreen, .apexPriceToPay .a-offscreen'
      )?.textContent
    ) ??
    parsePrice(document.querySelector('#priceblock_ourprice, #priceblock_dealprice')?.textContent);

  const originalPrice = parsePrice(
    document.querySelector(
      '#corePriceDisplay_desktop_feature_div .basisPrice .a-offscreen, .a-text-price .a-offscreen'
    )?.textContent
  );

  const sellerName = extractAmazonSeller();
  const isOfficialSeller = /amazon\.com\.tr/i.test(sellerName || '');

  const rating =
    parseAmazonRating(
      document.querySelector('#acrPopover span.a-size-base.a-color-base')?.textContent
    ) ??
    parseAmazonRating(
      document.querySelector('#acrPopover .a-icon-alt, span[data-hook="rating-out-of-text"]')
        ?.textContent
    );

  const reviewCount = parseNumber(
    document.querySelector('#acrCustomerReviewText, [data-hook="total-review-count"]')?.textContent
  );

  const imageUrl =
    document.querySelector<HTMLImageElement>('#landingImage, #imgBlkFront')?.src || undefined;

  const reviews = await collectAmazonReviews();

  return {
    platform: 'amazon',
    url: window.location.href,
    title,
    brand,
    price,
    originalPrice: originalPrice && price && originalPrice > price ? originalPrice : null,
    priceBadge: null,
    currency: 'TRY',
    sellerName,
    sellerScore: isOfficialSeller ? 9.8 : null,
    isOfficialSeller,
    rating,
    reviewCount: reviewCount !== null ? Math.round(reviewCount) : null,
    imageUrl,
    reviews,
    extractedAt: new Date().toISOString(),
  };
}