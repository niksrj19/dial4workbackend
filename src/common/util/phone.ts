/**
 * Normalises an Indian mobile number to E.164 (+91XXXXXXXXXX).
 * Accepts "9829041234", "09829041234", "+91 98290 41234", "919829041234".
 * Returns null for anything that is not a valid Indian mobile (must start 6-9).
 */
export function normalizeIndianPhone(input: string): string | null {
  const digits = (input ?? '').replace(/\D/g, '');
  let local: string;
  if (digits.length === 10) local = digits;
  else if (digits.length === 11 && digits.startsWith('0')) local = digits.slice(1);
  else if (digits.length === 12 && digits.startsWith('91')) local = digits.slice(2);
  else return null;
  return /^[6-9]\d{9}$/.test(local) ? `+91${local}` : null;
}

/** "+919829041234" -> "98290 4XXXX" style masking for logs and admin lists. */
export function maskPhone(e164: string): string {
  const local = e164.replace(/^\+91/, '');
  return `${local.slice(0, 5)} ${local.slice(5, 6)}XXXX`;
}
