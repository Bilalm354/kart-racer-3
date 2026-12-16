import { defineConfig } from 'vitest/config';

export default defineConfig({
  // `npx tsx scripts/dev-api.ts` serves challenges and the creator API locally (in memory)
  server: { proxy: { '/api/scores': 'http://localhost:8787', '/api/challenges': 'http://localhost:8787', '/api/creator': 'http://localhost:8787', '/api/push': 'http://localhost:8787' } },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 2500,
    // the source is public; maps only download when devtools are open
    sourcemap: true,
  },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
});
