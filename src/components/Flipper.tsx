'use client';

import { useMemo, useState } from 'react';
import { fetchPrices } from '@/lib/api';
import { calculateFlip } from '@/lib/flipping';
import PriceAge from './PriceAge';
import { useApp } from '@/lib/AppContext';
import { getCategoryName, getSubcategoryName, getTreeItemName } from '@/lib/i18n';
import { CATEGORIES, getItemImageUrl, SERVERS, TIERS, type AlbionItem, type Server } from '@/lib/items';
import styles from './Flipper.module.css';

const ROYAL_CITIES = ['Bridgewatch', 'Fort Sterling', 'Lymhurst', 'Martlock', 'Thetford', 'Brecilien'];
const BLACK_MARKET_CITY = 'Black Market';
const ITEM_BATCH_SIZE = 30;
const BATCH_CONCURRENCY = 3;

type MarketQuote = {
  item_id: string;
  city: string;
  quality: number;
  sell_price_min: number;
  sell_price_min_date: string;
  buy_price_max: number;
  buy_price_max_date: string;
};

type CatalogEntry = {
  item: AlbionItem;
  treeId: string;
  categoryId: string;
  name: string;
  categoryName: string;
};

type FlipOpportunity = {
  item: AlbionItem;
  name: string;
  categoryName: string;
  purchaseCity: string;
  purchasePrice: number;
  purchaseUpdatedAt: string;
  blackMarketPrice: number;
  blackMarketUpdatedAt: string;
  saleTax: number;
  taxSilver: number;
  netSale: number;
  transportCost: number;
  profit: number;
  margin: number;
};

function chunks<T>(values: T[], size: number): T[][] {
  const result: T[][] = [];
  for (let index = 0; index < values.length; index += size) result.push(values.slice(index, index + size));
  return result;
}

function silver(value: number, locale: 'es' | 'en') {
  return `${Math.round(value).toLocaleString(locale === 'es' ? 'es-CO' : 'en-US')} S`;
}

export default function Flipper() {
  const { calculatorPreferences, setSelectedItem, setCurrentView } = useApp();
  const locale = calculatorPreferences.locale;
  const isEs = locale === 'es';
  const [server, setServer] = useState<Server>('west');
  const [categoryId, setCategoryId] = useState('all');
  const [subcategoryId, setSubcategoryId] = useState('all');
  const [tier, setTier] = useState(8);
  const [enchant, setEnchant] = useState(2);
  const [quality, setQuality] = useState(1);
  const [premium, setPremium] = useState(calculatorPreferences.usePremium);
  const [transportCost, setTransportCost] = useState(0);
  const [minimumProfit, setMinimumProfit] = useState(0);
  const [onlyProfitable, setOnlyProfitable] = useState(true);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [partialErrorCount, setPartialErrorCount] = useState(0);
  const [lastScan, setLastScan] = useState<string | null>(null);
  const [opportunities, setOpportunities] = useState<FlipOpportunity[]>([]);
  const [missingQuoteCount, setMissingQuoteCount] = useState(0);

  const catalog = useMemo<CatalogEntry[]>(() => CATEGORIES.flatMap((category) => (
    category.subcategories.flatMap((subcategory) => (
      subcategory.items.flatMap((tree) => {
        const item = tree.tiers[tier]?.[enchant];
        return item ? [{
          item,
          treeId: subcategory.id,
          categoryId: category.id,
          name: getTreeItemName(tree, locale),
          categoryName: getCategoryName(category, locale),
        }] : [];
      })
    ))
  )), [tier, enchant, locale]);

  const availableSubcategories = useMemo(() => {
    const category = CATEGORIES.find((entry) => entry.id === categoryId);
    return category?.subcategories ?? [];
  }, [categoryId]);

  const selectedCatalog = useMemo(() => catalog.filter((entry) => (
    (categoryId === 'all' || entry.categoryId === categoryId)
    && (subcategoryId === 'all' || entry.treeId === subcategoryId)
  )), [catalog, categoryId, subcategoryId]);

  const currentScanKey = JSON.stringify({
    ids: selectedCatalog.map(({ item }) => item.id), server, quality, premium, transportCost,
  });
  const [completedScanKey, setCompletedScanKey] = useState('');
  const hasCurrentScan = Boolean(lastScan) && completedScanKey === currentScanKey;

  const scanPrices = async () => {
    if (selectedCatalog.length === 0 || loading) return;
    setLoading(true);
    setError('');
    setPartialErrorCount(0);
    setOpportunities([]);
    setMissingQuoteCount(0);
    setLastScan(null);

    try {
      const itemBatches = chunks(selectedCatalog.map(({ item }) => item.id), ITEM_BATCH_SIZE);
      const quotes: MarketQuote[] = [];
      let failedBatches = 0;

      for (let offset = 0; offset < itemBatches.length; offset += BATCH_CONCURRENCY) {
        const results = await Promise.all(itemBatches.slice(offset, offset + BATCH_CONCURRENCY).map(async (ids) => {
          try {
            return await fetchPrices(ids, server, [...ROYAL_CITIES, BLACK_MARKET_CITY]) as MarketQuote[];
          } catch {
            failedBatches += 1;
            return [];
          }
        }));
        quotes.push(...results.flat());
      }

      setPartialErrorCount(failedBatches);
      if (quotes.length === 0) {
        throw new Error(isEs ? 'No llegaron precios de la API. Inténtalo de nuevo.' : 'The price API returned no data. Try again.');
      }

      const travelCost = Math.max(0, Number(transportCost) || 0);
      let missingQuotes = 0;
      const rows = selectedCatalog.flatMap(({ item, name, categoryName }) => {
        const itemQuotes = quotes.filter((quote) => quote.item_id === item.id && Number(quote.quality) === quality);
        const citySellOrders = itemQuotes.filter((quote) => ROYAL_CITIES.includes(quote.city) && Number.isFinite(quote.sell_price_min) && quote.sell_price_min > 0);
        const blackMarketBuyOrders = itemQuotes.filter((quote) => quote.city === BLACK_MARKET_CITY && Number.isFinite(quote.buy_price_max) && quote.buy_price_max > 0);
        const purchase = citySellOrders.reduce<MarketQuote | null>((best, quote) => (
          !best || quote.sell_price_min < best.sell_price_min ? quote : best
        ), null);
        const sale = blackMarketBuyOrders.reduce<MarketQuote | null>((best, quote) => (
          !best || quote.buy_price_max > best.buy_price_max ? quote : best
        ), null);

        if (!purchase || !sale) {
          missingQuotes += 1;
          return [];
        }

        const calculation = calculateFlip({
          royalPurchasePrice: purchase.sell_price_min,
          blackMarketBid: sale.buy_price_max,
          premium,
          transportCost: travelCost,
        });
        if (!calculation) {
          missingQuotes += 1;
          return [];
        }
        return [{
          item,
          name,
          categoryName,
          purchaseCity: purchase.city,
          purchasePrice: purchase.sell_price_min,
          purchaseUpdatedAt: purchase.sell_price_min_date,
          blackMarketPrice: sale.buy_price_max,
          blackMarketUpdatedAt: sale.buy_price_max_date,
          saleTax: calculation.saleTax,
          taxSilver: calculation.taxSilver,
          netSale: calculation.netSale,
          transportCost: travelCost,
          profit: calculation.profit,
          margin: calculation.margin,
        }];
      }).sort((a, b) => b.profit - a.profit);

      setMissingQuoteCount(missingQuotes);
      setOpportunities(rows);
      setLastScan(new Date().toISOString());
      setCompletedScanKey(currentScanKey);
      if (failedBatches === itemBatches.length) {
        setError(isEs ? 'Fallaron todas las consultas de precios.' : 'All price requests failed.');
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : (isEs ? 'No se pudieron cargar los precios.' : 'Prices could not be loaded.'));
    } finally {
      setLoading(false);
    }
  };

  const visibleRows = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    const threshold = Math.max(0, Number(minimumProfit) || 0);
    return opportunities.filter((row) => {
      if (onlyProfitable && row.profit <= 0) return false;
      if (row.profit < threshold) return false;
      if (!query) return true;
      return `${row.name} ${row.item.id} ${row.purchaseCity} ${row.categoryName}`.toLocaleLowerCase().includes(query);
    });
  }, [opportunities, search, onlyProfitable, minimumProfit, hasCurrentScan]);

  const totalInvestment = visibleRows.reduce((sum, row) => sum + row.purchasePrice + row.transportCost, 0);
  const totalProfit = visibleRows.reduce((sum, row) => sum + row.profit, 0);

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <span className={styles.eyebrow}>{isEs ? 'ARBITRAJE DE MERCADO' : 'MARKET ARBITRAGE'}</span>
          <h1>{isEs ? 'Flipping al Mercado Negro' : 'Black Market Flipping'}</h1>
          <p>{isEs
            ? 'Compara el precio de compra más bajo en Royal con la mejor orden de compra del Mercado Negro.'
            : 'Compare the cheapest Royal sell order with the best Black Market buy order.'}</p>
        </div>
        <button className={styles.scanButton} type="button" onClick={scanPrices} disabled={loading || selectedCatalog.length === 0}>
          {loading ? (isEs ? 'CONSULTANDO…' : 'FETCHING…') : (isEs ? 'ACTUALIZAR PRECIOS' : 'REFRESH PRICES')}
        </button>
      </header>

      <section className={styles.filters} aria-label={isEs ? 'Filtros' : 'Filters'}>
        <label>
          <span>{isEs ? 'SERVIDOR' : 'SERVER'}</span>
          <select value={server} onChange={(event) => setServer(event.target.value as Server)}>
            {SERVERS.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
          </select>
        </label>
        <label>
          <span>{isEs ? 'CATEGORÍA' : 'CATEGORY'}</span>
          <select value={categoryId} onChange={(event) => { setCategoryId(event.target.value); setSubcategoryId('all'); }}>
            <option value="all">{isEs ? 'Todas' : 'All categories'}</option>
            {CATEGORIES.map((category) => <option key={category.id} value={category.id}>{getCategoryName(category, locale)}</option>)}
          </select>
        </label>
        <label>
          <span>{isEs ? 'SECCIÓN' : 'SECTION'}</span>
          <select value={subcategoryId} onChange={(event) => setSubcategoryId(event.target.value)}>
            <option value="all">{isEs ? 'Todas' : 'All sections'}</option>
            {availableSubcategories.map((subcategory) => <option key={subcategory.id} value={subcategory.id}>{getSubcategoryName(subcategory, locale)}</option>)}
          </select>
        </label>
        <label>
          <span>TIER</span>
          <select value={tier} onChange={(event) => setTier(Number(event.target.value))}>
            {TIERS.map((value) => <option key={value} value={value}>T{value}</option>)}
          </select>
        </label>
        <label>
          <span>{isEs ? 'ENCANTAMIENTO' : 'ENCHANT'}</span>
          <select value={enchant} onChange={(event) => setEnchant(Number(event.target.value))}>
            {[0, 1, 2, 3, 4].map((value) => <option key={value} value={value}>.{value}</option>)}
          </select>
        </label>
        <label>
          <span>{isEs ? 'CALIDAD' : 'QUALITY'}</span>
          <select value={quality} onChange={(event) => setQuality(Number(event.target.value))}>
            {[1, 2, 3, 4, 5].map((value) => <option key={value} value={value}>{['Normal', 'Bueno', 'Notable', 'Excelente', 'Obra maestra'][value - 1]}</option>)}
          </select>
        </label>
        <label>
          <span>{isEs ? 'TRANSPORTE / UNIDAD' : 'TRANSPORT / UNIT'}</span>
          <input type="number" min="0" step="100" value={transportCost} onChange={(event) => setTransportCost(Number(event.target.value))} />
        </label>
        <label>
          <span>{isEs ? 'GANANCIA MÍNIMA' : 'MINIMUM PROFIT'}</span>
          <input type="number" min="0" step="1000" value={minimumProfit} onChange={(event) => setMinimumProfit(Number(event.target.value))} />
        </label>
      </section>

      <div className={styles.optionsRow}>
        <label className={styles.checkLabel}>
          <input type="checkbox" checked={premium} onChange={(event) => setPremium(event.target.checked)} />
          {isEs ? 'Tengo Premium (4% de impuesto de venta)' : 'I have Premium (4% sale tax)'}
        </label>
        <label className={styles.checkLabel}>
          <input type="checkbox" checked={onlyProfitable} onChange={(event) => setOnlyProfitable(event.target.checked)} />
          {isEs ? 'Mostrar solo rentables' : 'Show profitable only'}
        </label>
        <label className={styles.searchLabel}>
          <span>{isEs ? 'BUSCAR' : 'SEARCH'}</span>
          <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={isEs ? 'Nombre o ciudad…' : 'Name or city…'} />
        </label>
      </div>

      <div className={styles.methodNote}>
        <strong>{isEs ? 'Cálculo rápido' : 'Instant-trade model'}</strong>
        <span>{isEs
          ? 'Compra al precio mínimo de venta Royal y vende de inmediato a la mejor orden compradora del BM. Descuenta el impuesto (4% Premium / 8% sin Premium) y el transporte que indiques. No incluye órdenes de compra, tarifa de publicación ni riesgo de transporte.'
          : 'Buy at the lowest Royal sell order and instantly sell into the best BM buy order. Deducts sale tax (4% with Premium / 8% without) and your transport estimate. Buy-order strategies, listing fees, and transport risk are not included.'}</span>
      </div>

      {error && <div className={styles.error}>{error}</div>}
      {partialErrorCount > 0 && <div className={styles.warning}>{isEs ? `Fallaron ${partialErrorCount} consultas; los resultados son parciales.` : `${partialErrorCount} requests failed; results are partial.`}</div>}

      {hasCurrentScan && lastScan && (
        <div className={styles.summary}>
          <div><span>{isEs ? 'OPORTUNIDADES' : 'OPPORTUNITIES'}</span><strong>{visibleRows.length}</strong></div>
          <div><span>{isEs ? 'INVERSIÓN LISTADA' : 'LISTED INVESTMENT'}</span><strong>{silver(totalInvestment, locale)}</strong></div>
          <div><span>{isEs ? 'GANANCIA ESTIMADA' : 'ESTIMATED PROFIT'}</span><strong className={totalProfit >= 0 ? styles.positive : styles.negative}>{silver(totalProfit, locale)}</strong></div>
          <div><span>{isEs ? 'SIN COTIZACIÓN COMPLETA' : 'MISSING QUOTES'}</span><strong>{missingQuoteCount}</strong></div>
          <div className={styles.scanTime}>{isEs ? 'Consulta local' : 'Scanned'} · {new Date(lastScan).toLocaleTimeString(isEs ? 'es-CO' : 'en-US', { hour: '2-digit', minute: '2-digit' })}</div>
        </div>
      )}

      <section className={styles.results}>
        <div className={styles.resultsHeader}>
          <h2>{isEs ? 'Rutas encontradas' : 'Found routes'}</h2>
          <span>{hasCurrentScan ? `${visibleRows.length} / ${opportunities.length}` : `${selectedCatalog.length} ${isEs ? 'objetos por consultar' : 'items to scan'}`}</span>
        </div>
        {visibleRows.length > 0 ? (
          <div className={styles.tableWrap}>
            <table>
              <thead><tr>
                <th>#</th><th>{isEs ? 'OBJETO' : 'ITEM'}</th><th>{isEs ? 'COMPRAR EN' : 'BUY IN'}</th>
                <th>{isEs ? 'COMPRA' : 'BUY'}</th><th>{isEs ? 'ORDEN BM' : 'BM BID'}</th>
                <th>{isEs ? 'IMPUESTO' : 'TAX'}</th><th>{isEs ? 'NETO' : 'NET'}</th>
                <th>{isEs ? 'GANANCIA' : 'PROFIT'}</th><th>ROI</th><th>{isEs ? 'ACTUALIZACIÓN API' : 'API AGE'}</th>
              </tr></thead>
              <tbody>{visibleRows.map((row, index) => (
                <tr key={row.item.id}>
                  <td className={styles.rank}>{index + 1}</td>
                  <td><div className={styles.itemCell}>
                    <img src={getItemImageUrl(row.item.id)} alt="" loading="lazy" />
                    <div>
                      <strong>{row.name}</strong>
                      <small>{row.item.id} · {row.categoryName}</small>
                      <button
                        type="button"
                        className={styles.openInCalculator}
                        onClick={() => {
                          setSelectedItem(row.item);
                          setCurrentView('calculator');
                        }}
                      >
                        {isEs ? 'ABRIR EN CALCULADORA' : 'OPEN IN CALCULATOR'}
                      </button>
                    </div>
                  </div></td>
                  <td><strong>{row.purchaseCity}</strong><small>{isEs ? 'Royal' : 'Royal Market'}</small></td>
                  <td>{silver(row.purchasePrice, locale)}<small>{isEs ? 'oferta de venta' : 'sell offer'}</small></td>
                  <td>{silver(row.blackMarketPrice, locale)}<small>{isEs ? 'orden de compra' : 'buy order'}</small></td>
                  <td>{silver(row.taxSilver, locale)}<small>{row.saleTax}%</small></td>
                  <td>{silver(row.netSale, locale)}<small>{isEs ? 'después de impuesto' : 'after tax'}</small></td>
                  <td className={row.profit > 0 ? styles.positive : styles.negative}>{silver(row.profit, locale)}</td>
                  <td className={row.margin > 0 ? styles.positive : styles.negative}>{row.margin.toFixed(1)}%</td>
                  <td className={styles.age}><PriceAge timestamp={row.purchaseUpdatedAt} locale={locale} prefix="Royal" /><PriceAge timestamp={row.blackMarketUpdatedAt} locale={locale} prefix="BM" /></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        ) : (
          <div className={styles.empty}>
            {loading
              ? (isEs ? 'Consultando precios actuales del mercado…' : 'Fetching current market quotes…')
              : hasCurrentScan
                ? (isEs ? 'No hay rutas que coincidan con los filtros. Prueba otra calidad, tier o sección.' : 'No routes match these filters. Try another quality, tier, or section.')
                : (isEs ? 'Elige filtros y pulsa «Actualizar precios» para analizar las cotizaciones disponibles.' : 'Choose filters and click “Refresh Prices” to scan available quotes.')}
          </div>
        )}
      </section>
      <p className={styles.disclaimer}>{isEs
        ? 'Los precios del Albion Data Project son reportes de jugadores, no cotizaciones garantizadas ni profundidad completa del mercado. Revisa la hora de cada dato y confirma las órdenes en el juego antes de comprar.'
        : 'Albion Data Project prices are player-submitted reports, not guaranteed quotes or full market depth. Check each timestamp and confirm orders in-game before buying.'}</p>
    </div>
  );
}
