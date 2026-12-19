export interface IndianGstStateEntry {
  code: string;
  name: string;
  aliases: ReadonlyArray<string>;
}

export const INDIAN_GST_STATES: ReadonlyArray<IndianGstStateEntry> = [
  { code: '01', name: 'Jammu and Kashmir', aliases: ['jammu & kashmir', 'jk'] },
  { code: '02', name: 'Himachal Pradesh', aliases: ['hp'] },
  { code: '03', name: 'Punjab', aliases: ['pb'] },
  { code: '04', name: 'Chandigarh', aliases: ['ch'] },
  { code: '05', name: 'Uttarakhand', aliases: ['uk', 'uttaranchal'] },
  { code: '06', name: 'Haryana', aliases: ['hr'] },
  { code: '07', name: 'Delhi', aliases: ['nct of delhi', 'new delhi', 'dl'] },
  { code: '08', name: 'Rajasthan', aliases: ['rj'] },
  { code: '09', name: 'Uttar Pradesh', aliases: ['up'] },
  { code: '10', name: 'Bihar', aliases: ['br'] },
  { code: '11', name: 'Sikkim', aliases: ['sk'] },
  { code: '12', name: 'Arunachal Pradesh', aliases: ['ar'] },
  { code: '13', name: 'Nagaland', aliases: ['nl'] },
  { code: '14', name: 'Manipur', aliases: ['mn'] },
  { code: '15', name: 'Mizoram', aliases: ['mz'] },
  { code: '16', name: 'Tripura', aliases: ['tr'] },
  { code: '17', name: 'Meghalaya', aliases: ['ml'] },
  { code: '18', name: 'Assam', aliases: ['as'] },
  { code: '19', name: 'West Bengal', aliases: ['wb'] },
  { code: '20', name: 'Jharkhand', aliases: ['jh'] },
  { code: '21', name: 'Odisha', aliases: ['orissa', 'od', 'or'] },
  { code: '22', name: 'Chhattisgarh', aliases: ['cg', 'ct'] },
  { code: '23', name: 'Madhya Pradesh', aliases: ['mp'] },
  { code: '24', name: 'Gujarat', aliases: ['gj'] },
  {
    code: '26',
    name: 'Dadra and Nagar Haveli and Daman and Diu',
    aliases: ['dadra & nagar haveli', 'daman and diu', 'dnhdd', 'dd', 'dn'],
  },
  { code: '27', name: 'Maharashtra', aliases: ['mh'] },
  { code: '29', name: 'Karnataka', aliases: ['ka'] },
  { code: '30', name: 'Goa', aliases: ['ga'] },
  { code: '31', name: 'Lakshadweep', aliases: ['ld'] },
  { code: '32', name: 'Kerala', aliases: ['kl'] },
  { code: '33', name: 'Tamil Nadu', aliases: ['tn'] },
  { code: '34', name: 'Puducherry', aliases: ['pondicherry', 'py'] },
  { code: '35', name: 'Andaman and Nicobar Islands', aliases: ['andaman & nicobar', 'an'] },
  { code: '36', name: 'Telangana', aliases: ['ts', 'tg'] },
  { code: '37', name: 'Andhra Pradesh', aliases: ['ap'] },
  { code: '38', name: 'Ladakh', aliases: ['la'] },
  { code: '97', name: 'Other Territory', aliases: ['ot'] },
];

export const GSTIN_FORMAT_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;

export function resolveIndianGstState(
  rawStateOrCode: string | null | undefined,
): { code: string; name: string } | null {
  if (!rawStateOrCode) {
    return null;
  }

  const normalized = rawStateOrCode.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!normalized) {
    return null;
  }

  for (const entry of INDIAN_GST_STATES) {
    if (
      entry.code === normalized ||
      entry.name.toLowerCase() === normalized ||
      entry.aliases.includes(normalized)
    ) {
      return { code: entry.code, name: entry.name };
    }
  }

  return null;
}

export function isValidGstinFormat(gstin: string | null | undefined): boolean {
  if (!gstin) {
    return false;
  }
  const normalized = gstin.trim().toUpperCase();
  if (!GSTIN_FORMAT_REGEX.test(normalized)) {
    return false;
  }
  const stateCode = normalized.slice(0, 2);
  return INDIAN_GST_STATES.some((s) => s.code === stateCode);
}
