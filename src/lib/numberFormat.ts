export type DisplayNumberOptions = Pick<
  Intl.NumberFormatOptions,
  'minimumFractionDigits' | 'maximumFractionDigits' | 'signDisplay'
>;

/** Formats every UI number with a stable English-style separator convention. */
export function formatNumber(value: number, options: DisplayNumberOptions = {}): string {
  if (!Number.isFinite(value)) return '—';

  return new Intl.NumberFormat('en-US', {
    useGrouping: true,
    ...options,
  }).format(value);
}
