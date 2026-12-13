import { defineManifest } from '@crxjs/vite-plugin';

export default defineManifest({
  manifest_version: 3,
  name: 'Automatic Group RT (Improved)',
  version: '0.1.0',
  description:
    'Collects X group post links, manages a sequential repost queue, and blocks media during execution to save data.',
  minimum_chrome_version: '114',
  permissions: ['storage', 'tabs', 'declarativeNetRequest'],
  host_permissions: [
    'https://x.com/*',
    'https://twitter.com/*',
    'https://t.co/*',
    'https://*.workers.dev/*',
  ],
  action: {
    default_title: 'Automatic Group RT (Improved)',
    default_popup: 'src/popup/index.html',
  },
  background: {
    service_worker: 'src/background/index.ts',
    type: 'module',
  },
  content_scripts: [
    {
      matches: ['https://x.com/*', 'https://twitter.com/*'],
      js: ['src/content/index.ts'],
      run_at: 'document_idle',
    },
  ],
});
