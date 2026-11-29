'use client';

import StyledSelect from './StyledSelect';
import type { Locale } from '@/lib/i18n';
import type { FinderConfigValues } from '@/lib/profitFinderCalculation';
import { CITIES } from '@/lib/items';
import styles from './ProfitFinder.module.css';

type Props = {
  locale: Locale;
  values: FinderConfigValues;
  onChange: (key: keyof FinderConfigValues, value: FinderConfigValues[keyof FinderConfigValues]) => void;
};

export default function FinderConfigPanel({ locale, values, onChange }: Props) {
  const label = (es: string, en: string) => locale === 'es' ? es : en;
  return <div className={styles.configGrid}>
    <label>{label('Ubicación de crafteo', 'Crafting location')}<StyledSelect ariaLabel={label('Ubicación de crafteo', 'Crafting location')} value={values.returnLocation} onChange={(value) => onChange('returnLocation', value)} options={[{ value: 'bonus', label: label('Ciudad con bonus por objeto', 'Item city bonus') }, { value: 'city', label: label('Ciudad sin bonus', 'City, no bonus') }, { value: 'hideout', label: label('Escondite', 'Hideout') }]} /></label>
    <label>{label('Bonus diario', 'Daily bonus')}<StyledSelect ariaLabel={label('Bonus diario', 'Daily bonus')} value={values.dailyBonus} onChange={(value) => onChange('dailyBonus', Number(value))} options={[{ value: '0', label: label('Ninguno', 'None') }, { value: '10', label: '+10%' }, { value: '20', label: '+20%' }]} /></label>
    <label>{label('Origen de specs', 'Specs source')}<StyledSelect ariaLabel={label('Origen de specs', 'Specs source')} value={values.specsSource} onChange={(value) => onChange('specsSource', value)} options={[{ value: 'mine', label: label('Mi spec', 'My specs') }, { value: 'max', label: label('Máx.', 'Max') }]} /></label>
    <label>{label('Materiales: cotización', 'Materials: quote type')}<StyledSelect ariaLabel={label('Materiales: cotización', 'Materials: quote type')} value={values.materialOrder} onChange={(value) => onChange('materialOrder', value)} options={[{ value: 'sell', label: label('Órdenes de venta', 'Sell orders') }, { value: 'buy', label: label('Órdenes de compra', 'Buy orders') }]} /></label>
    <label>{label('Comprar materiales en', 'Buy materials in')}<StyledSelect ariaLabel={label('Comprar materiales en', 'Buy materials in')} value={values.materialCityMode} onChange={(value) => onChange('materialCityMode', value)} options={[{ value: 'cheapest', label: label('Ciudad más barata', 'Cheapest city') }, { value: 'specific', label: label('Ciudad concreta', 'Specific city') }]} /></label>
    {values.materialCityMode === 'specific' && <label>{label('Ciudad', 'City')}<StyledSelect ariaLabel={label('Ciudad', 'City')} value={values.materialCity} onChange={(value) => onChange('materialCity', value)} options={CITIES.map((city) => ({ value: city, label: city }))} /></label>}
    <label>{label('Vender en', 'Sell in')}<StyledSelect ariaLabel={label('Vender en', 'Sell in')} value={values.sellDestination} onChange={(value) => onChange('sellDestination', value)} options={[{ value: 'best', label: label('Mejor de Royal / BM', 'Best of Royal / BM') }, { value: 'royal', label: 'Royal' }, { value: 'blackMarket', label: 'Black Market' }]} /></label>
    <label>{label('Calidad de venta', 'Sale quality')}<StyledSelect ariaLabel={label('Calidad de venta', 'Sale quality')} value={String(values.quality)} onChange={(value) => onChange('quality', value === 'expected' ? value : Number(value))} options={[{ value: 'expected', label: label('Esperada (calidades disponibles)', 'Expected (available qualities)') }, ...[...Array(5)].map((_, index) => ({ value: String(index + 1), label: label(`Calidad ${index + 1}`, `Quality ${index + 1}`) }))]} /></label>
    <label>{label('Antigüedad máxima', 'Maximum quote age')}<StyledSelect ariaLabel={label('Antigüedad máxima', 'Maximum quote age')} value={values.maxAgeDays} onChange={(value) => onChange('maxAgeDays', Number(value))} options={[1, 3, 7, 14, 30, 40].map((days) => ({ value: String(days), label: `${days} ${label('días', 'days')}` }))} /></label>
    <label>{label('Ventana Sold / day', 'Sold / day window')}<StyledSelect ariaLabel={label('Ventana Sold / day', 'Sold / day window')} value={values.soldWindowDays} onChange={(value) => onChange('soldWindowDays', Number(value))} options={[7, 14, 30, 40].map((days) => ({ value: String(days), label: `${days} ${label('días', 'days')}` }))} /></label>
    <label>{label('Ordenar por', 'Sort by')}<StyledSelect ariaLabel={label('Ordenar por', 'Sort by')} value={values.sortBy} onChange={(value) => onChange('sortBy', value)} options={[{ value: 'profit', label: label('Beneficio', 'Profit') }, { value: 'margin', label: label('% de beneficio', 'Profit %') }, { value: 'sold', label: 'Sold / day' }, { value: 'materials', label: label('Materiales', 'Materials') }, { value: 'sale', label: label('Se vende por', 'Sells for') }, { value: 'focus', label: label('Enfoque', 'Focus') }, { value: 'market', label: label('Mercado', 'Market') }]} /></label>
    <label>{label('Cantidad a craftear', 'Craft quantity')}<input type="number" min="1" value={values.quantity} onChange={(event) => onChange('quantity', Math.max(1, Number(event.target.value) || 1))} /></label>
    <label>{label('Límite de filas', 'Row limit')}<StyledSelect ariaLabel={label('Límite de filas', 'Row limit')} value={values.limit} onChange={(value) => onChange('limit', Number(value))} options={[{ value: '100', label: '100' }, { value: '250', label: '250' }, { value: '500', label: '500' }, { value: '1000', label: '1,000' }, { value: '0', label: label('Todos', 'All') }]} /></label>
    <label className={styles.checkLabel}><input type="checkbox" checked={values.useFocus} onChange={(event) => onChange('useFocus', event.target.checked)} />{label('Usar enfoque', 'Use focus')}</label>
    <label className={styles.checkLabel}><input type="checkbox" checked={values.premium} onChange={(event) => onChange('premium', event.target.checked)} />Premium</label>
  </div>;
}
