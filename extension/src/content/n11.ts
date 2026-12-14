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

function isMetadataLine(text: string): boolean {
  if (text.length < 6) return true;
  if (/mağazasından satın alındı/i.test(text)) return true;
  if (/^\d{2}[./]\d{2}[./]\d{4}$/.test(text)) return true; // 13.12.2026 or 01/10/2026
  if (/\*{2,}/.test(text)) return true; // h*** p***
  if (/^\d+$/.test(text)) return true; // thumbs-up counter
  if (/^(faydalı|şikayet et|devamını oku|daha fazla|tüm yorumları gör|satıcı cevabı)/i.test(text)) {
    return true;
  }
  return false;
}

function extractReviewsByAnchor(doc: Document): ReviewSample[] {
  const seen = new Set<string>();
  const reviews: ReviewSample[] = [];
  const processedCards = new Set<Element>();

  // Locate every "mağazasından satın alındı" footer inside review cards
  const allEls = doc.querySelectorAll('p, div, span');
  const anchors: Element[] = [];
  for (const el of allEls) {
    const txt = el.textContent?.replace(/\s+/g, ' ').trim() || '';
    if (txt.length > 15 && txt.length < 90 && /mağazasından satın alındı/i.test(txt)) {
      const hasChildMatch = Array.from(el.children).some((child) =>
        /mağazasından satın alındı/i.test(child.textContent || '')
      );
      if (!hasChildMatch) anchors.push(el);
    }
  }

  for (const anchor of anchors) {
    // Walk up until parent wraps multiple cards; the element just before is one review card
    let card: Element = anchor;
    for (let depth = 0; depth < 6; depth++) {
      const parent = card.parentElement;
      if (!parent || parent === doc.body) break;
      const parentMatches = (parent.textContent || '').match(/mağazasından satın alındı/gi);
      if (parentMatches && parentMatches.length > 1) break;
      card = parent;
    }

    if (processedCards.has(card)) continue;
    processedCards.add(card);

    // Collect candidate text lines from leaf elements inside this single card
    const candidates: string[] = [];
    const textNodes = card.querySelectorAll('p, span, div');
    for (const node of textNodes) {
      if (node.children.length > 0) continue;
      const clean = node.textContent?.replace(/\s+/g, ' ').trim() || '';
      if (!isMetadataLine(clean)) {
        candidates.push(clean);
      }
    }

    // Pick the longest genuine comment text in the card
    candidates.sort((a, b) => b.length - a.length);
    const bestText = candidates[0];
    if (bestText && !seen.has(bestText)) {
      seen.add(bestText);
      reviews.push({ text: bestText });
      if (reviews.length >= 25) break;
    }
  }

  return reviews;
}

function extractN11ReviewsFromDoc(doc: Document): ReviewSample[] {
  const seen = new Set<string>();
  const reviews: ReviewSample[] = [];

  const add = (text: string, author?: string, date?: string) => {
    const clean = text.replace(/\s+/g, ' ').trim();
    if (clean.length < 6 || seen.has(clean)) return;
    seen.add(clean);
    reviews.push({ text: clean, author, date });
  };

  // 1. Dedicated N11 "-yorumlari" Vue card selector
  const cards = doc.querySelectorAll('.review-card, .card-wrapper.review-card');
  for (const card of cards) {
    const content = card.querySelector('.card-detail__contents')?.textContent || '';
    const author = card.querySelector('.card-detail__name')?.textContent?.trim();
    const date = card.querySelector('.star-date__date')?.textContent?.trim();
    add(content, author, date);
  }

  // 2. Class-independent structural extractor (works on product page carousel & modal)
  if (reviews.length < 25) {
    for (const r of extractReviewsByAnchor(doc)) {
      add(r.text, r.author, r.date);
    }
  }

  return reviews.slice(0, 25);
}

async function triggerLazyReviewsAndExtract(): Promise<ReviewSample[]> {
  const prevScrollY = window.scrollY;

  // Try clicking "Ürün Değerlendirmeleri" tab or scrolling down to mount the carousel
  const tabCandidates = document.querySelectorAll<HTMLElement>('button, li, div, span, a');
  for (const el of tabCandidates) {
    if (el.children.length > 2) continue;
    const text = el.textContent?.replace(/\s+/g, ' ').trim() || '';
    if (/^Ürün Değerlendirmeleri(?:\s*\(\d+\))?$/i.test(text)) {
      const anchor = el.tagName === 'A' ? el : el.closest('a');
      const href = anchor?.getAttribute('href') || '';
      if (!anchor || !href || href === '#' || href.startsWith('javascript:')) {
        el.click();
        break;
      }
    }
  }

  // Also nudge scroll position so IntersectionObserver mounts lazy review cards
  const targetY = Math.min(document.body.scrollHeight * 0.55, 1800);
  window.scrollTo(0, targetY);

  let reviews: ReviewSample[] = [];
  for (let attempt = 0; attempt < 10; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 200));
    reviews = extractN11ReviewsFromDoc(document);
    if (reviews.length > 0) break;
  }

  window.scrollTo(0, prevScrollY);
  return reviews;
}

async function collectN11Reviews(
  jsonLd: Record<string, any> | null,
  expectedCount: number | null
): Promise<ReviewSample[]> {
  const seen = new Set<string>();
  const reviews: ReviewSample[] = [];

  const add = (text: string, rating?: number, author?: string, date?: string) => {
    const clean = text.replace(/\s+/g, ' ').trim();
    if (clean.length < 6 || seen.has(clean)) return;
    seen.add(clean);
    reviews.push({ text: clean, rating, author, date });
  };

  // 1. Read immediately if already visible in DOM
  for (const r of extractN11ReviewsFromDoc(document)) {
    add(r.text, r.rating, r.author, r.date);
  }

  // 2. JSON-LD fallback
  if (jsonLd?.review) {
    const list = Array.isArray(jsonLd.review) ? jsonLd.review : [jsonLd.review];
    for (const r of list) {
      add(
        r?.reviewBody || r?.description || '',
        parseNumber(r?.reviewRating?.ratingValue) ?? undefined,
        typeof r?.author === 'string' ? r.author : r?.author?.name,
        r?.datePublished
      );
    }
  }

  // 3. Trigger lazy-load scroll/tab if reviews exist on the product
  if (reviews.length < 3 && (expectedCount === null || expectedCount > 0)) {
    const lazyReviews = await triggerLazyReviewsAndExtract();
    for (const r of lazyReviews) {
      add(r.text, r.rating, r.author, r.date);
    }
  }

  return reviews.slice(0, 25);
}

function extractN11SellerScore(): number | null {
  const candidates = document.querySelectorAll(
    '.shopPoint, .seller-point, [class*="sellerPoint"], [class*="shop-point"], [class*="store-score"], [class*="seller-score"]'
  );
  for (const node of candidates) {
    const parentText = (node.parentElement?.textContent || '').toLowerCase();
    if (/uçuş|uçuç|puan kazan|taksit|kupon/.test(parentText)) continue;

    const val = parseNumber(node.textContent);
    if (val === null || val <= 0) continue;
    if (val <= 10) return val;
    if (val <= 100) return Number((val / 10).toFixed(1));
  }
  return null;
}

export async function extractN11Product(): Promise<ExtractedProduct> {
  const jsonLd = readJsonLdProduct();
  const offer = Array.isArray(jsonLd?.offers) ? jsonLd.offers[0] : jsonLd?.offers;

  const title =
    document.querySelector('h1.proName, h1')?.textContent?.replace(/\s+/g, ' ').trim() ||
    jsonLd?.name ||
    document.title.replace(/\s*-\s*n11.*$/i, '').trim();

  const domPrice = parsePrice(
    document.querySelector('.newPrice ins, .priceContainer ins, [itemprop="price"]')?.textContent
  );
  const domOriginal = parsePrice(document.querySelector('.oldPrice del, del')?.textContent);

  const price = domPrice ?? parsePrice(offer?.price);
  const sellerName =
    document.querySelector('.sallerName, .seller-name, a[href*="/magaza/"]')?.textContent?.trim() ||
    offer?.seller?.name;

  const isOfficialSeller =
    /^n11$/i.test((sellerName || '').trim()) ||
    /yetkili satıcı|resmi|distribütör garantili/i.test(document.body.innerText || '');

  const sellerScore =
    extractN11SellerScore() ?? (/^n11$/i.test((sellerName || '').trim()) ? 9.8 : null);

  const rating =
    parseNumber(jsonLd?.aggregateRating?.ratingValue) ??
    parseNumber(document.querySelector('.ratingScore, .proRating')?.textContent);

  const reviewCount =
    parseNumber(document.querySelector('.reviewNum, .ratingCont')?.textContent) ??
    parseNumber(jsonLd?.aggregateRating?.reviewCount) ??
    parseNumber(jsonLd?.aggregateRating?.ratingCount);

  const roundedReviewCount = reviewCount !== null ? Math.round(reviewCount) : null;
  const imageUrl = Array.isArray(jsonLd?.image) ? jsonLd.image[0] : jsonLd?.image;
  const reviews = await collectN11Reviews(jsonLd, roundedReviewCount);

  return {
    platform: 'n11',
    url: window.location.href,
    title,
    brand: typeof jsonLd?.brand === 'string' ? jsonLd.brand : jsonLd?.brand?.name,
    price,
    originalPrice: domOriginal && price && domOriginal > price ? domOriginal : null,
    priceBadge: null,
    currency: offer?.priceCurrency || 'TRY',
    sellerName,
    sellerScore,
    isOfficialSeller,
    rating: rating && rating <= 5 ? rating : null,
    reviewCount: roundedReviewCount,
    imageUrl,
    reviews,
    extractedAt: new Date().toISOString(),
  };
}