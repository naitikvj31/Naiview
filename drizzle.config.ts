import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  dialect: 'postgresql',
  schema: ['./src/platform/db/tables.ts', './src/modules/*/tables.ts'],
  out: './migrations',
  schemaFilter: ['identity', 'catalog', 'vendors', 'reviews', 'trust', 'discovery', 'commerce', 'platform', 'staff', 'privacy', 'invites', 'shortlists', 'safety', 'help', 'support', 'status', 'notices', 'community', 'news', 'automations', 'api', 'sales', 'billing'],
  strict: true,
});
