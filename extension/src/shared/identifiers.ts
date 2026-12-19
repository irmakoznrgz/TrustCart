function cleanGtin(raw: unknown): string | null {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  const digits = String(raw).replace(/\D/g, '');
  if (digits.length >= 8 && digits.length <= 14) {
    return digits;
  }
  return null;
}

function cleanSku(raw: unknown): string | null {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  const cleaned = String(raw).trim();
  if (cleaned.length < 3 || cleaned.length > 48) return null;
  return cleaned;
}

export function extractProductIdentifiers(
  jsonLd: Record<string, any> | null,
  title: string
): { gtin: string | null; sku: string | null } {
  const offer = Array.isArray(jsonLd?.offers) ? jsonLd.offers[0] : jsonLd?.offers;

  const gtin =
    cleanGtin(jsonLd?.gtin13) ??
    cleanGtin(jsonLd?.gtin14) ??
    cleanGtin(jsonLd?.gtin12) ??
    cleanGtin(jsonLd?.gtin8) ??
    cleanGtin(jsonLd?.gtin) ??
    cleanGtin(offer?.gtin13) ??
    cleanGtin(offer?.gtin) ??
    null;

  let sku =
    cleanSku(jsonLd?.mpn) ??
    cleanSku(jsonLd?.sku) ??
    cleanSku(jsonLd?.model) ??
    cleanSku(offer?.sku) ??
    null;

  // Fallback: extract alphanumeric model code from title (e.g., AE-1200WHD-1AVDF, KCM7551, HD9285/96)
  if (!sku) {
    const codeMatch = title.match(/\b(?=[A-Z0-9/-]*[A-Z])(?=[A-Z0-9/-]*\d)[A-Z0-9][A-Z0-9/-]{3,20}\b/i);
    if (codeMatch && !/^\d+(?:ml|lt|l|gr|g|kg|cm|mm|gb|tb|w|mah)$/i.test(codeMatch[0])) {
      sku = codeMatch[0].toUpperCase();
    }
  }

  return { gtin, sku };
}

export function buildSmartSearchQuery(
  title: string,
  brand?: string | null,
  sku?: string | null
): string {
  const cleanTitle = title.replace(/[|/()[\],]+/g, ' ').replace(/\s+/g, ' ').trim();
  const cleanBrand = (brand || '').trim();

  // If we have a clear brand + model code, searching those two avoids unrelated brand clutter
  if (cleanBrand && sku && sku.length >= 4 && !/^\d+$/.test(sku)) {
    return `${cleanBrand} ${sku}`;
  }

  return cleanTitle.split(' ').slice(0, 6).join(' ');
}