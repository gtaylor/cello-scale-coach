import { defineConfig } from 'vitest/config';

export default defineConfig({
  build: {
    target: 'es2022',
    // VexFlow with its embedded Bravura font is a single large chunk.
    chunkSizeWarningLimit: 1500,
  },
  test: {
    environment: 'node',
  },
});
