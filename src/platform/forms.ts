/** Shared form shapes. Domain code returns these; views draw them. */
export interface FieldError {
  field: string;
  message: string;
}

/** Read one text value from a parsed form body; files and repeated values are ignored. */
export function str(body: Record<string, unknown>, key: string, max = 5000): string {
  const v = body[key];
  const s = typeof v === 'string' ? v : Array.isArray(v) && typeof v[0] === 'string' ? v[0] : '';
  // PostgreSQL text can't hold a NUL, and no browser sends one.
  return s.slice(0, max).replaceAll('\0', '');
}

export function bool(body: Record<string, unknown>, key: string): boolean {
  return str(body, key, 10) === 'yes';
}
