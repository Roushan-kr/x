import { defineManifest } from '@crxjs/vite-plugin';

export default defineManifest({
  manifest_version: 3,
  name: 'Automatic Group RT (Improved)',
  version: '0.1.0',
  description:
    'Collects X group post links, manages a sequential repost queue, and blocks media during execution to save data.',
  minimum_chrome_version: '114',
  permissions: ['storage', 'tabs', 'scripting', 'declarativeNetRequest', 'alarms'],
  host_permissions: [
    'https://x.com/*',
    'https://*.x.com/*',
    'https://twitter.com/*',
    'https://*.twitter.com/*',
    'https://t.co/*',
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
