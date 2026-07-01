import { defineConfig } from 'vitest/config';

// Root (backend) unit tests only. The Custom UI in static/timetracker has its own setup.
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
  },
});
