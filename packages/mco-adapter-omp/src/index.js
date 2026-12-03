/**
 * `@mco/adapter-omp` — ESM entry placeholder.
 *
 * TK-01 establishes the workspace skeleton only. The extension that OMP loads
 * (and that is later bundled into a single file) arrives in TK-12; this module
 * intentionally exports nothing.
 *
 * Format contract: dual-publish (`import` -> this file, `require` ->
 * `index.cjs`) because Bun and Node resolve conditions in a different order
 * (spec §4.5). Do not collapse the two entries into one.
 */
export {};
