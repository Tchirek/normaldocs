import path from 'node:path';
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-pool-workers';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [
    cloudflareTest(async () => ({
      main: './src/index.ts',
      miniflare: {
        compatibilityDate: '2025-01-01',
        d1Databases: ['DB'],
        r2Buckets: ['R2'],
        kvNamespaces: ['KV'],
        bindings: {
          TEST_MIGRATIONS: await readD1Migrations(path.join(import.meta.dirname, 'migrations')),
          FRONTEND_ORIGIN: 'https://docs.example.com',
          FRONTEND_ORIGINS: 'https://docs.example.com',
          COMMENTS_ORIGIN: 'https://comments.example.com',
          AUTH_CENTRAL_ORIGIN: 'https://auth.example.com',
          R2_ACCOUNT_ID: 'test-account',
          R2_BUCKET_NAME: 'normaldocs-test',
          R2_ACCESS_KEY_ID: 'test-access-key',
          R2_SECRET_ACCESS_KEY: 'test-secret-key',
          JWT_SECRET: 'test-jwt-secret',
          DAEMON_SECRET: 'test-daemon-secret'
        }
      }
    }))
  ]
});
