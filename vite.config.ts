import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    target: ['esnext'],
  },
  test: {
    include: ['tests/unit/**/*.test.ts'],
    environment: 'jsdom',
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov'],
      include: ['src/core/registry.ts', 'src/core/ShaderCompileError.ts', 'src/lib/**', 'src/inputs/**'],
      thresholds: { statements: 80, branches: 80, functions: 80, lines: 80 },
    },
  },
});
