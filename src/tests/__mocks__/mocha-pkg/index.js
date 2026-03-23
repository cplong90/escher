// Shim: redirects require('mocha') to Vitest equivalents.
// Vitest is ESM-only so we can't require() it directly. Instead we proxy
// globalThis, which Vitest populates before each test file loads (globals: true).
module.exports = {
  describe: (...args) => globalThis.describe(...args),
  it: (...args) => globalThis.it(...args),
  beforeEach: (...args) => globalThis.beforeEach(...args),
  afterEach: (...args) => globalThis.afterEach(...args),
  before: (...args) => globalThis.beforeAll(...args),
  after: (...args) => globalThis.afterAll(...args),
}
