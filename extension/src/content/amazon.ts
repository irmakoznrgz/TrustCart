import { extractProductIdentifiers } from '../shared/identifiers';
import type { ExtractedProduct, ReviewSample } from '../shared/types';

function parsePrice(raw: unknown): number | null {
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
  if (typeof raw !== 'string') return null;
  const match = raw.replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.').match(/\d+(\.\d+)?/);
  if (!match) return null;
  const val = Number.parseFloat(match[0]);
  return Number.isNaN(val) ? null : val;
}

function isElementVisible(el: Element | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
    return false;
  }
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

function isUnitPriceContext(el: Element): boolean {
  const txt = (el.parentElement?.textContent || '').replace(/\s+/g, ' ').trim();
  return txt.length < 90 && /\/\s*(?:100\s*)?(?:ml|l|lt|g|gr|kg|adet|parça)/i.test(txt);
}

function isIgnoredPriceArea(el: Element): boolean {
  return Boolean(
    el.closest(
      '#sp_detail, [id*="sims-"], .a-carousel, .a-carousel-card, [data-hook="review"], [id*="coupon"], [id*="installment"], [id*="taksit"], [data-a-strike="true"], .basisPrice, .a-text-price'
    )
  );
}

function readAmazonPriceNode(el: Element): number | null {
  // 1. Screen-reader text inside .a-offscreen (if populated)
  const offscreen = el.classList.contains('a-offscreen') ? el : el.querySelector('.a-offscreen');
  if (offscreen?.textContent?.trim()) {
    const val = parsePrice(offscreen.textContent);
    if (val !== null) return val;
  }

  // 2. Whole + fraction split DOM (handles empty .a-offscreen spans)
  const wholeEl = el.querySelector('.a-price-whole');
  if (wholeEl) {
    const wholeDigits = (wholeEl.textContent || '').replace(/\D/g, '');
    if (wholeDigits) {
      const fracDigits = (el.querySelector('.a-price-fraction')?.textContent || '')
        .replace(/\D/g, '')
        .slice(0, 2);
      const combined = fracDigits ? `${wholeDigits}.${fracDigits}` : wholeDigits;
      const val = Number.parseFloat(combined);
      if (!Number.isNaN(val) && val > 0) return val;
    }
    return null;
  }

  // 3. Direct plain text fallback for non-.a-price nodes
  const text = el.textContent?.replace(/\s+/g, ' ').trim() || '';
  if (text.length <= 30) {
    return parsePrice(text);
  }
  return null;
}

function extractAmazonPrice(): number | null {
  const selectors = [
    '#corePriceDisplay_desktop_feature_div .priceToPay',
    '#apex_desktop .priceToPay',
    '#corePrice_desktop .priceToPay',
    '#corePrice_feature_div .priceToPay',
    '#desktop_qualifiedBuyBox .a-price',
    '#buybox .a-price',
    '#corePriceDisplay_desktop_feature_div .a-price',
    '#corePrice_feature_div .a-price',
    '#apex_offerDisplay_desktop .a-price',
    '.apexPriceToPay',
    '#priceblock_ourprice, #priceblock_dealprice, #price_inside_buybox',
  ];

  for (const selector of selectors) {
    for (const node of document.querySelectorAll(selector)) {
      if (isIgnoredPriceArea(node) || isUnitPriceContext(node)) continue;
      if (node.matches('.a-text-price, [data-a-strike="true"]')) continue;
      if (!isElementVisible(node)) continue;

      const val = readAmazonPriceNode(node);
      if (val !== null) return val;
    }
  }

  // Final fallback: hidden buybox price input (always dot-decimal when populated)
  for (const input of document.querySelectorAll<HTMLInputElement>(
    '#twister-plus-price-data-price, #attach-base-product-price'
  )) {
    const val = Number.parseFloat((input.value || '').replace(',', '.'));
    if (!Number.isNaN(val) && val > 0) return val;
  }

  return null;
}

function extractAmazonOriginalPrice(currentPrice: number | null): number | null {
  const strikeSelectors = [
    '#corePriceDisplay_desktop_feature_div .basisPrice .a-price',
    '#corePrice_feature_div .basisPrice .a-price',
    '#apex_desktop .basisPrice .a-price',
    '#corePriceDisplay_desktop_feature_div [data-a-strike="true"]',
  ];

  for (const selector of strikeSelectors) {
    for (const node of document.querySelectorAll(selector)) {
      if (isUnitPriceContext(node)) continue;
      const val = readAmazonPriceNode(node);
      if (val !== null && (currentPrice === null || val > currentPrice)) {
        return val;
      }
    }
  }

  // Text fallback for "Önceki Fiyat: 6.799,92TL"
  const priceRoot = document.querySelector('#corePriceDisplay_desktop_feature_div, #apex_desktop');
  const prevMatch = (priceRoot?.textContent || '').match(
    /Önceki\s+Fiyat\s*:?\s*(\d+(?:\.\d{3})*(?:,\d{1,2})?\s*TL)/i
  );
  if (prevMatch?.[1]) {
    const val = parsePrice(prevMatch[1]);
    if (val !== null && (currentPrice === null || val > currentPrice)) {
      return val;
    }
  }

  return null;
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

  const richContainers = doc.querySelectorAll('[data-hook="reviewRichContentContainer"]');
  for (const container of richContainers) {
    const card = container.closest(
      '[data-hook="review"], li[id^="customer_review-"], div[id^="R"].a-section, .review'
    );
    addReview(container.textContent || '', card);
    if (reviews.length >= 25) return reviews;
  }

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
    document.querySelector('#merchantInfoFeature_feature_div .offer-display-feature-text-message')
      ?.textContent,
    document.querySelector(
      '[offer-display-feature-name="desktop-merchant-info"] .offer-display-feature-text-message'
    )?.textContent,
    document.querySelector(
      '[data-csa-c-slot-id="odf-feature-text-desktop-merchant-info"] .offer-display-feature-text-message'
    )?.textContent,
  ];

  for (const raw of candidates) {
    const text = raw?.replace(/\s+/g, ' ').trim();
    if (!text || text.length < 2) continue;
    if (/daha fazla bilgi|satıcı hakkında|learn more|şuradan gönderilir/i.test(text)) continue;
    return text;
  }

  // Fallback for new compact buybox lines ("Satıcı: Korayspor")
  const buybox = document.querySelector('#desktop_qualifiedBuyBox, #buybox, #rightCol');
  if (buybox) {
    for (const el of buybox.querySelectorAll('div, span, p')) {
      if (el.children.length > 2) continue;
      const line = el.textContent?.replace(/\s+/g, ' ').trim() || '';
      const match = line.match(/^Satıcı\s*:\s*([^:\n]{2,50})$/i);
      if (match?.[1] && !/daha fazla bilgi|satıcı hakkında/i.test(match[1])) {
        return match[1].trim();
      }
    }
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

  const identifiers = extractProductIdentifiers(null, title);

  const brandRaw = document.querySelector('#bylineInfo')?.textContent?.trim() || '';
  const brand =
    brandRaw
      .replace(/^(Marka:\s*|Visit the\s*)/gi, '')
      .replace(/\s*(Mağazasını|Store'u)\s*ziyaret edin$/i, '')
      .trim() || undefined;

  const price = extractAmazonPrice();
  const originalPrice = extractAmazonOriginalPrice(price);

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
    gtin: identifiers.gtin,
    sku: identifiers.sku,
    price,
    originalPrice,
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