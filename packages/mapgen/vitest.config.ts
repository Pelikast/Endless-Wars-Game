import { defineConfig } from 'vitest/config';

// Vitest 5 enforces the timeouts on synchronous tests and hooks too (vitest 2 never interrupted
// them, so tests that play whole games or read a ROM ran past 5 s / 10 s without complaint). The
// limits stay far above the slowest honest run so that only a real hang fails.
export default defineConfig({ test: { testTimeout: 120_000, hookTimeout: 120_000 } });
