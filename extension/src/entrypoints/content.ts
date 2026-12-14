import { extractAmazonProduct } from '../content/amazon';
import { extractHepsiburadaProduct } from '../content/hepsiburada';
import { extractN11Product } from '../content/n11';
import { extractTrendyolProduct } from '../content/trendyol';

export default defineContentScript({
  matches: [
    'https://www.trendyol.com/*',
    'https://www.hepsiburada.com/*',
    'https://www.amazon.com.tr/*',
    'https://www.n11.com/*',
  ],
  main() {
    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (message?.type !== 'EXTRACT_PRODUCT') return;

      (async () => {
        try {
          const host = window.location.hostname;
          let data;

          if (host.includes('trendyol.com')) {
            data = await extractTrendyolProduct();
          } else if (host.includes('hepsiburada.com')) {
            data = await extractHepsiburadaProduct();
          } else if (host.includes('amazon.com.tr')) {
            data = await extractAmazonProduct();
          } else if (host.includes('n11.com')) {
            data = await extractN11Product();
          } else {
            sendResponse({
              ok: false,
              error: 'Unsupported site. Open Trendyol, Hepsiburada, Amazon TR, or N11.',
            });
            return;
          }

          sendResponse({ ok: true, data });
        } catch (error) {
          sendResponse({
            ok: false,
            error: error instanceof Error ? error.message : 'Extraction failed',
          });
        }
      })();

      return true;
    });
  },
});