import { defineConfig } from 'vitest/config';
// pure logic only (src/lib/*.logic.ts); UI is verified on devices (see docs/TEST_PLAN.md)
export default defineConfig({ test: { include: ['src/**/*.test.ts'] } });
