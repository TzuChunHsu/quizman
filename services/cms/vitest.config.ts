import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// The Worker imports `cloudflare:workers`, which only exists in workerd; tests run the Durable Object class with a
// small stand-in for its base class and a fake container.
export default defineConfig({
  resolve: {
    alias: {
      'cloudflare:workers': fileURLToPath(new URL('./test/stubs/cloudflare-workers.ts', import.meta.url)),
      'cloudflare:sockets': fileURLToPath(new URL('./test/stubs/cloudflare-sockets.ts', import.meta.url)),
    },
  },
  // container/boot.test.cjs runs under node --test, in the real Node of a child process, not in vitest
  test: { include: ['test/**/*.test.ts'] },
});
