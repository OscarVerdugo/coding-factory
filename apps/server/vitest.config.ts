import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    // Tests use real git repos and worktrees: several seconds each on a busy Windows machine.
    testTimeout: 20_000,
    hookTimeout: 20_000,
  },
});
