/**
 * TK-13 native fixture — canonical type guards.
 *
 * The fixture is a standalone test artifact without a shared type-guard
 * module, so it defines exactly one canonical object guard here and every
 * call site uses it.
 */

/** Narrows an unknown value to an object whose fields are themselves unknown. */
export function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
