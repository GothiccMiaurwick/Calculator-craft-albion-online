'use client';

import { formatNumber } from '@/lib/numberFormat';
import { formatPriceAge } from '@/lib/api';
import type { FinderRow } from '@/lib/profitFinderCalculation';
import type { Locale } from '@/lib/i18n';
import { normalizeId } from '@/lib/items';
import styles from './ProfitFinder.module.css';

type Props = { row: FinderRow; locale: Locale; selectedReturnRate: number; onOpenCalculator: () => void };

export default function FinderExpandedRowDetail({ row, locale, selectedReturnRate, onOpenCalculator }: Props) {
  const missingNames = row.missingMaterials.map((id) => normalizeId(id)
    .replace(/^T\d+_/, '').replace(/@\d+$/, '').replace(/_LEVEL\d+$/, '').replaceAll('_', ' ').toLowerCase());
  const missingTitle = `${locale === 'es' ? 'Faltan precios: ' : 'Missing prices: '}${missingNames.join(', ') || (locale === 'es' ? 'materiales sin cotizar' : 'unquoted materials')}`;
  const isUseful = row.complete && row.salePrice !== null && row.salePrice > 0;
  return <div className={styles.rowDetail}>
    {!row.complete && <span className={styles.missingNotice}>{missingTitle}</span>}
    {row.partialQuality && <span className={styles.partialNotice}>{locale === 'es' ? 'Estimado con calidades parciales' : 'Estimated with partial qualities'}</span>}
    {isUseful && <span>{locale === 'es' ? 'Retorno' : 'Return'}: {formatNumber(selectedReturnRate, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}% · {locale === 'es' ? 'Venta' : 'Sale'}: {row.market === 'royal' ? 'Royal' : 'Black Market'} · {formatPriceAge(row.saleUpdatedAt, locale)}</span>}
    <button onClick={onOpenCalculator}>{locale === 'es' ? 'Abrir calculadora de este objeto' : 'Open this item in calculator'}</button>
  </div>;
}
