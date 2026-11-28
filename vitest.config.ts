import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // embedded PostgreSQL initdb can take well over the 10s default on Windows
    hookTimeout: 120_000,
    testTimeout: 60_000,
    include: ['tests/**/*.test.ts'],
    // Each file starts its own PostgreSQL; in parallel two starts can collide
    // on a port or fail to clean up (seen as a flaky "Unknown Error" in Task 11).
    fileParallelism: false,
  },
});
