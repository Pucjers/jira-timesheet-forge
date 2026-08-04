import { defineConfig } from 'vitest/config';

// The pure modules must not depend on the machine's time zone. Run the tests in
// an unusual zone (UTC+12:45/+13:45) so any accidental use of local time shows up.
// TEST_TZ runs the whole suite in another zone, e.g. TEST_TZ=Pacific/Pago_Pago npm test.
process.env.TZ = process.env.TEST_TZ || 'Pacific/Chatham';

// Unit tests for the pure logic (src/lib), the data layer (src/data) and the
// mock backend. They run in Node: nothing here needs a DOM.
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
  },
});
