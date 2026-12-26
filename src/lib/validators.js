const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Validates that a string is a properly formatted RFC 4122/9562 UUID.
 */
export function isValidId(value) {
  return typeof value === 'string' && UUID_RE.test(value);
}

/**
 * Checks whether a PostgreSQL / Drizzle error is a unique constraint violation (SQLSTATE 23505).
 */
export function isUniqueViolation(err) {
  if (!err) return false;
  return err.code === '23505' || err?.cause?.code === '23505';
}

/**
 * Checks whether a PostgreSQL / Drizzle error is a foreign key constraint violation (SQLSTATE 23503).
 */
export function isForeignKeyViolation(err) {
  if (!err) return false;
  return err.code === '23503' || err?.cause?.code === '23503';
}

/**
 * Adds `_id: row.id` alias when backward compatibility with legacy `_id` consumers is desired.
 */
export function withLegacyId(row) {
  if (!row || typeof row !== 'object') return row;
  if ('_id' in row) return row;
  return { ...row, _id: row.id };
}
