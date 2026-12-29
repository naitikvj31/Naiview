/** India's GST numbers: 2-digit state code, 10-character PAN, entity number, Z and a check character. */

/** The state codes GST uses. An invoice must name the state, because it decides which tax is due. */
export const GST_STATES: Record<string, string> = {
  '01': 'Jammu and Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh', '05': 'Uttarakhand', '06': 'Haryana', '07': 'Delhi', '08': 'Rajasthan', '09': 'Uttar Pradesh',
  '10': 'Bihar', '11': 'Sikkim', '12': 'Arunachal Pradesh', '13': 'Nagaland', '14': 'Manipur', '15': 'Mizoram', '16': 'Tripura', '17': 'Meghalaya', '18': 'Assam', '19': 'West Bengal',
  '20': 'Jharkhand', '21': 'Odisha', '22': 'Chhattisgarh', '23': 'Madhya Pradesh', '24': 'Gujarat', '26': 'Dadra and Nagar Haveli and Daman and Diu', '27': 'Maharashtra', '29': 'Karnataka',
  '30': 'Goa', '31': 'Lakshadweep', '32': 'Kerala', '33': 'Tamil Nadu', '34': 'Puducherry', '35': 'Andaman and Nicobar Islands', '36': 'Telangana', '37': 'Andhra Pradesh', '38': 'Ladakh',
};

const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** The 15th character, worked out from the first 14. */
export function gstinCheck(first14: string): string {
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const v = DIGITS.indexOf(first14[i]!) * (i % 2 ? 2 : 1);
    sum += Math.floor(v / 36) + (v % 36);
  }
  return DIGITS[(36 - (sum % 36)) % 36]!;
}

export type GstinResult = { ok: true; gstin: string; state: string } | { ok: false; why: 'format' | 'state' | 'check' };

export function readGstin(raw: string): GstinResult {
  const gstin = raw.replace(/[\s-]+/g, '').toUpperCase();
  if (!/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(gstin)) return { ok: false, why: 'format' };
  const state = gstin.slice(0, 2);
  if (!GST_STATES[state]) return { ok: false, why: 'state' };
  return gstinCheck(gstin.slice(0, 14)) === gstin[14] ? { ok: true, gstin, state } : { ok: false, why: 'check' };
}
