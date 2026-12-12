import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    include: ['tests/{unit,integration}/**/*.test.ts'],
    coverage: {
      include: ['src/**/*.ts'],
      exclude: ['src/types.ts', 'src/cli.ts'],
      thresholds: { lines: 85, functions: 85, statements: 85, branches: 80 },
    },
  },
});
