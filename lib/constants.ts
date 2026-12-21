export const SUITS = [
  { id: 'suit_1' as const, name: 'Suite 1', badgeColor: 'bg-blue-500' },
  { id: 'suit_2' as const, name: 'Suite 2', badgeColor: 'bg-cyan-500' },
  { id: 'suit_3' as const, name: 'Suite 3', badgeColor: 'bg-emerald-500' },
  { id: 'suit_4' as const, name: 'Suite 4', badgeColor: 'bg-amber-500' },
  { id: 'suit_5' as const, name: 'Suite 5', badgeColor: 'bg-purple-500' },
];

export const SUITES = SUITS;
export const TOTAL_SUITES = SUITS.length;

export const REFERENCES = [
  'DGP SIR',
  'SPL. DGP SIR',
  'ADG SIR',
  'IG SIR',
  'DIG SIR',
  'SSP SIR',
  'SP CITY',
  'SP RURAL',
  'CO SIR',
  'DIRECT / SELF',
  'OTHER',
];

export const MEAL_STATUSES = ['PAID', 'COMPLIMENTARY', 'AS PER APPLICABLE', 'NOT REQUIRED', 'FREE', 'PENDING'] as const;
