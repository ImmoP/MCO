'use strict';

/**
 * `@mco/adapter-pi` — CommonJS entry.
 *
 * The implementation lives in `index.js` (ESM). Node's `require(esm)` support
 * (available since Node 22.12 and therefore in this package's Node >= 22.19
 * range) loads that module synchronously and exposes its namespace.
 *
 * The namespace is republished as-is, so `require('@mco/adapter-pi').default`
 * is the Pi extension factory and every named export is available under the
 * same name as in the ESM entry.
 */
module.exports = require('./index.js');
