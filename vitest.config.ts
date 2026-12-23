import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      { test: { name: 'unit', include: ['tests/unit/**/*.test.ts'] } },
      {
        test: {
          name: 'integration',
          include: ['tests/integration/**/*.test.ts'],
          testTimeout: 20_000,
          hookTimeout: 60_000,
        },
      },
      // Only when asked for: `npx vitest run --project speed` (docs/summaries.md).
      { test: { name: 'speed', include: ['tests/speed/**/*.test.ts'] } },
    ],
  },
});
