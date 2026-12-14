import { defineConfig } from 'wxt';

export default defineConfig({
  srcDir: 'src',
  modules: ['@wxt-dev/module-react'],
  manifest: {
    name: 'TrustCart',
    description: 'AI-powered e-commerce product, seller & review decision engine.',
    permissions: ['sidePanel', 'activeTab', 'storage'],
    host_permissions: [
  'https://www.trendyol.com/*',
  'https://www.hepsiburada.com/*',
  'https://www.amazon.com.tr/*',
  'https://www.n11.com/*',
  'http://127.0.0.1:8000/*',
  'http://localhost:8000/*',
],
  },
});