import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Full-game tests generate the largest planets (frequency 28) more than once; under the test
  // runner's module transform that takes a few seconds per test.
  test: { include: ['src/**/*.test.ts'], environment: 'node', testTimeout: 30_000 },
});
