'use client';

import { useState, useMemo, useRef, useEffect } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import clsx from 'clsx';
import { Download, Globe2 } from 'lucide-react';
import styles from './page.module.css';

import { SPECS_DATA } from '@/lib/specsData';
import { SwordIcon, HelmetIcon, ChestIcon, BootIcon, ShieldIcon, BagIcon, ShirtIcon, BookIcon } from '@/components/Icons';
import { getItemImageUrl, CITIES, SERVERS } from '@/lib/items';
import { useApp } from '@/lib/AppContext';
import type { MarketPriceMetadata, ResourceRow } from '@/lib/AppContext';
import { ARTIFACT_BASE_DATA } from '@/lib/artifacts';
import { getArtifactCategoryName, getArtifactNameByBaseId, getItemNameByBaseId, getJournalDisplayName, getJournalWorkerName, getResourceLabel, translateLooseUiLabel } from '@/lib/i18n';
import { fetchPrices } from '@/lib/api';
import PriceAge from '@/components/PriceAge';
import { formatNumber } from '@/lib/numberFormat';

const ICON_MAP: Record<string, ReactNode> = {
  Sword: <SwordIcon size={22} />,
  CircleUser: <HelmetIcon size={22} />,
  Layers: <ChestIcon size={22} />,
  Wind: <BootIcon size={22} />,
  Shield: <ShieldIcon size={22} />,
  ShoppingBag: <BagIcon size={22} />,
  Shirt: <ShirtIcon size={22} />,
  Book: <BookIcon size={20} />
};

const RESOURCE_IMG_MAP: Record<string, string> = {
  tela: 'CLOTH',
  lingote: 'METALBAR',
  tablas: 'PLANKS',
  cuero: 'LEATHER'
};

const RESOURCE_OPTIONS = [
  { id: 'tela', api: 'CLOTH', labelEs: 'TELA', labelEn: 'CLOTH', city: 'Lymhurst' },
  { id: 'lingote', api: 'METALBAR', labelEs: 'LINGOTE', labelEn: 'BAR', city: 'Thetford' },
  { id: 'tablas', api: 'PLANKS', labelEs: 'TABLAS', labelEn: 'PLANKS', city: 'Fort Sterling' },
  { id: 'cuero', api: 'LEATHER', labelEs: 'CUERO', labelEn: 'LEATHER', city: 'Martlock' },
] as const;

const JOURNAL_IMG_MAP: Record<string, string> = {
  BLACKSMITH: 'JOURNAL_WARRIOR',
  IMBUER: 'JOURNAL_MAGE',
  FLETCHER: 'JOURNAL_HUNTER',
  TINKER: 'JOURNAL_TOOLMAKER',
  WARRIOR: 'JOURNAL_WARRIOR',
  MAGE: 'JOURNAL_MAGE',
  HUNTER: 'JOURNAL_HUNTER',
  TOOLMAKER: 'JOURNAL_TOOLMAKER',
  GUERRERO: 'JOURNAL_WARRIOR',
  MAGO: 'JOURNAL_MAGE',
  CAZADOR: 'JOURNAL_HUNTER',
  'FABRICANTE DE HERRAMIENTAS': 'JOURNAL_TOOLMAKER'
};

const DB_TEXT = {
  es: {
    title: 'BASE DE DATOS',
    subtitle: 'Actualiza recursos, artefactos y diarios desde el mercado. Los precios y su antiguedad se guardan con datos de la API.',
    resources: 'RECURSOS',
    artifacts: 'ARTEFACTOS',
    journals: 'DIARIOS',
    specs: 'SPECS DE CRAFTEO',
    level: 'NIVEL',
    buy: 'COMPRAR',
    sell: 'VENDER',
    artifactInfo: 'Precios manuales para artefactos especificos. Se usaran en lugar del precio generico si estan configurados.',
    artifactSearch: 'Buscar artefacto...',
    artifactColumn: 'ARTEFACTO',
    specsSearch: 'Buscar por categoria (p. ej. Hachas, espadas...)',
    specsInfo: 'Coloca tus specs de crafteo aqui (0-100).',
    lvl: 'LVL',
    getPrices: 'GET PRICES',
    getPricesTitle: 'GET PRICES',
    server: 'SERVER',
    city: 'Ciudad',
    smartCityHint: 'ciudad de refinado',
    searchPrices: 'SEARCH PRICES',
    updateDatabase: 'ACTUALIZAR PRECIOS',
    cancel: 'CANCEL',
    foundPrices: 'FOUND PRICES',
    noPrices: 'No se encontraron precios para este recurso.',
  },
  en: {
    title: 'DATABASE',
    subtitle: 'Refresh resources, artifacts and journals from the market. API prices and their timestamps are saved.',
    resources: 'RESOURCES',
    artifacts: 'ARTIFACTS',
    journals: 'JOURNALS',
    specs: 'CRAFTING SPECS',
    level: 'LEVEL',
    buy: 'BUY',
    sell: 'SELL',
    artifactInfo: 'Manual prices for specific artifacts. They will be used instead of the generic price when configured.',
    artifactSearch: 'Search artifact...',
    artifactColumn: 'ARTIFACT',
    specsSearch: 'Search by category (for example Axes, Swords...)',
    specsInfo: 'Set your crafting specs here (0-100).',
    lvl: 'LVL',
    getPrices: 'GET PRICES',
    getPricesTitle: 'GET PRICES',
    server: 'SERVER',
    city: 'City',
    smartCityHint: 'refining city',
    searchPrices: 'SEARCH PRICES',
    updateDatabase: 'UPDATE ALL PRICES',
    cancel: 'CANCEL',
    foundPrices: 'FOUND PRICES',
    noPrices: 'No prices found for this resource.',
  },
} as const;

function getTierColor(tier: string): string {
  const num = parseInt(tier.replace('T', ''), 10);
  return getTierGroupColor(num);
}

function getTierGroupColor(tierGroup: number): string {
  if (tierGroup === 4) return '#2f8cff';
  if (tierGroup === 5) return '#f97316';
  if (tierGroup === 6) return '#d9a808';
  if (tierGroup === 7) return '#eab308';
  if (tierGroup === 8) return '#a08060';
  return '#ffffff';
}

function fmt(n: number) {
  if (n === 0) return '';
  return formatNumber(n);
}

function getResourceItemId(tier: string, resourceApi: string) {
  const m = tier.match(/T(\d+)\.(\d+)/);
  if (!m) return `T4_${resourceApi}`;
  const [, tierN, enchantN] = m;
  const suffix = enchantN === '0' ? '' : `@${enchantN}`;
  return `T${tierN}_${resourceApi}${suffix}`;
}

function splitItemIds(ids: string[], maxPathLength = 2700) {
  const chunks: string[][] = [];
  let current: string[] = [];
  let length = 0;
  for (const id of ids) {
    const nextLength = length + (current.length > 0 ? 1 : 0) + id.length;
    if (current.length > 0 && nextLength > maxPathLength) {
      chunks.push(current);
      current = [];
      length = 0;
    }
    current.push(id);
    length += (current.length > 1 ? 1 : 0) + id.length;
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

function canonicalPriceId(id: string) {
  return id.toUpperCase().replace(/_LEVEL([1-4])(?=@\1$|$)/, '');
}

function normalizeSearchText(value: string) {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function matchesLooseSearch(query: string, haystack: string) {
  const normalizedQuery = normalizeSearchText(query);
  const normalizedHaystack = normalizeSearchText(haystack);

  if (!normalizedQuery) return true;
  if (normalizedHaystack.includes(normalizedQuery)) return true;

  const queryParts = normalizedQuery.split(/\s+/).filter(Boolean);
  return queryParts.every((part) => normalizedHaystack.includes(part));
}

function getSearchScore(query: string, candidates: string[]) {
  const normalizedQuery = normalizeSearchText(query);
  if (!normalizedQuery) return 0;

  let bestScore = Number.POSITIVE_INFINITY;

  for (const candidate of candidates) {
    const normalizedCandidate = normalizeSearchText(candidate);
    if (!normalizedCandidate) continue;

    if (normalizedCandidate === normalizedQuery) {
      bestScore = Math.min(bestScore, 0);
      continue;
    }

    if (normalizedCandidate.startsWith(normalizedQuery)) {
      bestScore = Math.min(bestScore, 1);
      continue;
    }

    if (normalizedCandidate.split(/\s+/).some((part) => part.startsWith(normalizedQuery))) {
      bestScore = Math.min(bestScore, 2);
      continue;
    }

    if (normalizedCandidate.includes(normalizedQuery)) {
      bestScore = Math.min(bestScore, 3);
      continue;
    }

    const queryParts = normalizedQuery.split(/\s+/).filter(Boolean);
    if (queryParts.every((part) => normalizedCandidate.includes(part))) {
      bestScore = Math.min(bestScore, 4);
    }
  }

  return bestScore;
}

interface PriceInputProps {
  value: number;
  onChange: (val: string) => void;
  placeholder?: string;
  className?: string;
  style?: CSSProperties;
}

function PriceInput({ value, onChange, placeholder, className, style }: PriceInputProps) {
  const [localValue, setLocalValue] = useState('');
  const [isFocused, setIsFocused] = useState(false);

  const handleFocus = () => {
    setIsFocused(true);
    setLocalValue(value === 0 ? '' : value.toString());
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    if (raw === '' || /^\d+$/.test(raw)) {
      setLocalValue(raw);
      onChange(raw || '0');
    }
  };

  const handleBlur = () => {
    setIsFocused(false);
    const num = parseInt(localValue, 10) || 0;
    onChange(num.toString());
    setLocalValue(fmt(num));
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.currentTarget.blur();
    }
  };

  return (
    <input
      className={className}
      style={style}
      value={isFocused ? localValue : fmt(value)}
      onFocus={handleFocus}
      onBlur={handleBlur}
      onChange={handleChange}
      onKeyDown={handleKeyDown}
      placeholder={placeholder}
    />
  );
}

export default function DatabasePage() {
  const {
    resources,
    setResources,
    journals,
    setJournals,
    specs,
    setSpecs,
    artifactPrices,
    setArtifactPrices,
    setItemOverrides,
    calculatorPreferences,
    server,
    setAllMarketPrices,
    marketPriceMetadata,
    setMarketPriceMetadata,
  } = useApp();
  const locale = calculatorPreferences.locale;
  const dbText = DB_TEXT[locale];
  const [tab, setTab] = useState<'recursos' | 'diarios' | 'artefactos' | 'specs'>('recursos');
  const [specsSearch, setSpecsSearch] = useState('');
  const [expandedSubcats, setExpandedSubcats] = useState<Record<string, boolean>>({});
  const [bulkLoading, setBulkLoading] = useState(false);
  const [bulkStatus, setBulkStatus] = useState('');
  const bulkStatusTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showBulkStatus = (message: string) => {
    if (bulkStatusTimer.current) clearTimeout(bulkStatusTimer.current);
    setBulkStatus(message);
    bulkStatusTimer.current = setTimeout(() => {
      setBulkStatus('');
      bulkStatusTimer.current = null;
    }, 3000);
  };

  useEffect(() => () => {
    if (bulkStatusTimer.current) clearTimeout(bulkStatusTimer.current);
  }, []);

  async function updateAllMarketPrices() {
    setBulkLoading(true);
    setBulkStatus('');

    const resourceUpdates: Record<string, Partial<ResourceRow>> = {};
    const nextPrices: Record<string, number> = {};
    const nextMetadata: Record<string, MarketPriceMetadata> = {};
    const nextArtifacts: Record<string, number> = {};
    const journalUpdates: Record<string, Record<string, { buy?: number; sell?: number; buyUpdatedAt?: string; sellUpdatedAt?: string }>> = {};
    const resourceCounts: Record<string, number> = Object.fromEntries(RESOURCE_OPTIONS.map((option) => [option.id, 0]));

    try {
      const resourceResults = await Promise.allSettled(RESOURCE_OPTIONS.map(async (option) => {
        const itemIds = resources.map((row) => getResourceItemId(row.tier, option.api));
        const prices = await fetchPrices(itemIds, server, [option.city]);
        return { option, prices };
      }));

      for (const outcome of resourceResults) {
        if (outcome.status !== 'fulfilled') continue;
        const { option, prices } = outcome.value;
        for (const resourceRow of resources) {
          const itemId = getResourceItemId(resourceRow.tier, option.api);
          const result = prices.find((price) =>
            price.item_id === itemId && price.city === option.city && price.quality === 1 && price.sell_price_min > 0
          );
          if (!result) continue;

          resourceUpdates[resourceRow.tier] = {
            ...(resourceUpdates[resourceRow.tier] ?? {}),
            [option.id]: result.sell_price_min,
          };
          nextPrices[itemId] = result.sell_price_min;
          nextMetadata[itemId] = { city: result.city, updatedAt: result.sell_price_min_date, side: 'sell' };
          resourceCounts[option.id] += 1;
        }
      }

      const artifactIds = ARTIFACT_BASE_DATA.flatMap((artifact) =>
        [4, 5, 6, 7, 8].map((tierValue) => `T${tierValue}_ARTEFACT_${artifact.id}`)
      );
      const artifactChunks = splitItemIds(artifactIds);
      const artifactResults = await Promise.allSettled(
        artifactChunks.map((chunk) => fetchPrices(chunk, server, CITIES))
      );
      const artifactRows = artifactResults.flatMap((result) => result.status === 'fulfilled' ? result.value : []);

      for (const itemId of artifactIds) {
        const candidates = artifactRows
          .filter((price) => price.item_id === itemId && price.quality === 1 && price.sell_price_min > 0)
          .sort((a, b) => a.sell_price_min - b.sell_price_min);
        const result = candidates[0];
        if (!result) continue;

        nextArtifacts[itemId] = result.sell_price_min;
        nextPrices[itemId] = result.sell_price_min;
        nextMetadata[itemId] = { city: result.city, updatedAt: result.sell_price_min_date, sellUpdatedAt: result.sell_price_min_date, buyUpdatedAt: result.buy_price_max_date, side: 'sell', source: 'Albion Online Data Project', region: server };
      }

      const journalEntries = journals.flatMap((journal) => {
        const journalBase = JOURNAL_IMG_MAP[journal.subtitle] ?? 'JOURNAL_WARRIOR';
        return journal.rows.map((row) => {
          const tier = Number(row.tier.replace('T', '')) || 4;
          const itemId = `T${tier}_${journalBase}`;
          return { journal, row, emptyId: `${itemId}_EMPTY`, filledId: itemId };
        });
      });
      const journalIds = Array.from(new Set(journalEntries.flatMap(({ emptyId, filledId }) => [emptyId, filledId])));
      const journalResults = await Promise.allSettled(
        splitItemIds(journalIds).map((chunk) => fetchPrices(chunk, server, CITIES))
      );
      const journalRows = journalResults.flatMap((result) => result.status === 'fulfilled' ? result.value : []);
      for (const { journal, row, emptyId, filledId } of journalEntries) {
        const emptyQuotes = journalRows.filter((price) => price.item_id === emptyId && price.quality === 1 && price.sell_price_min > 0);
        const filledQuotes = journalRows.filter((price) => price.item_id === filledId && price.quality === 1 && price.buy_price_max > 0);
        const purchase = emptyQuotes.sort((a, b) => a.sell_price_min - b.sell_price_min)[0];
        const sale = filledQuotes.sort((a, b) => b.buy_price_max - a.buy_price_max)[0];
        if (!purchase && !sale) continue;
        journalUpdates[journal.name] ??= {};
        journalUpdates[journal.name][row.tier] = {
          ...(purchase ? { buy: purchase.sell_price_min, buyUpdatedAt: purchase.sell_price_min_date } : {}),
          ...(sale ? { sell: sale.buy_price_max, sellUpdatedAt: sale.buy_price_max_date } : {}),
        };
        if (purchase) nextMetadata[emptyId] = { city: purchase.city, updatedAt: purchase.sell_price_min_date, sellUpdatedAt: purchase.sell_price_min_date, buyUpdatedAt: purchase.buy_price_max_date, side: 'sell', source: 'Albion Online Data Project', region: server };
        if (sale) nextMetadata[filledId] = { city: sale.city, updatedAt: sale.buy_price_max_date, sellUpdatedAt: sale.sell_price_min_date, buyUpdatedAt: sale.buy_price_max_date, side: 'buy', source: 'Albion Online Data Project', region: server };
      }

      setResources((previous) => previous.map((row) => ({ ...row, ...(resourceUpdates[row.tier] ?? {}) })));
      setArtifactPrices((previous) => ({ ...previous, ...nextArtifacts }));
      setJournals((previous) => previous.map((journal) => ({
        ...journal,
        rows: journal.rows.map((row) => {
          const update = journalUpdates[journal.name]?.[row.tier];
          return update ? {
            ...row,
            ...update,
            source: 'api' as const,
            ...(update.buy !== undefined ? { buySource: 'api' as const } : {}),
            ...(update.sell !== undefined ? { sellSource: 'api' as const } : {}),
          } : row;
        }),
      })));
      setAllMarketPrices((previous) => ({ ...previous, ...nextPrices }));
      setMarketPriceMetadata((previous) => ({ ...previous, ...nextMetadata }));

      // A deliberate database refresh replaces calculator overrides only for
      // entries that received a fresh database price. Empty API results leave
      // the user's manual calculator value intact.
      const refreshedPriceIds = new Set(Object.keys(nextPrices).map(canonicalPriceId));
      if (refreshedPriceIds.size > 0) {
        setItemOverrides((previous) => Object.fromEntries(
          Object.entries(previous).flatMap(([craftId, overrides]) => {
            const remaining = Object.fromEntries(
              Object.entries(overrides).filter(([materialId]) => !refreshedPriceIds.has(canonicalPriceId(materialId)))
            );
            return Object.keys(remaining).length > 0 ? [[craftId, remaining]] : [];
          })
        ));
      }

      const resourceSummary = RESOURCE_OPTIONS.map((option) => {
        const label = locale === 'es' ? option.labelEs : option.labelEn;
        return `${label} ${resourceCounts[option.id]}/${resources.length} · ${option.city}`;
      }).join(' | ');
      const citiesUsed = Array.from(new Set(Object.values(nextMetadata).map((meta) => meta.city)));
      const serverName = SERVERS.find((entry) => entry.id === server)?.name ?? server;
      showBulkStatus(
        locale === 'es'
          ? `Servidor ${serverName}. Recursos: ${resourceSummary}. Artefactos: ${Object.keys(nextArtifacts).length}/${artifactIds.length}. Diarios: ${Object.values(journalUpdates).reduce((sum, rows) => sum + Object.keys(rows).length, 0)}/${journalEntries.length}. ${citiesUsed.join(', ') || 'sin cotizaciones'}. Las fechas por precio vienen de la API.`
          : `Server ${serverName}. Resources: ${resourceSummary}. Artifacts: ${Object.keys(nextArtifacts).length}/${artifactIds.length}. Journals: ${Object.values(journalUpdates).reduce((sum, rows) => sum + Object.keys(rows).length, 0)}/${journalEntries.length}. ${citiesUsed.join(', ') || 'no quotes'}. Per-price timestamps come from the API.`
      );
    } catch (error) {
      console.error('Failed to refresh the market database', error);
      showBulkStatus(locale === 'es' ? 'No se pudo completar la actualización de precios.' : 'Could not finish the price update.');
    } finally {
      setBulkLoading(false);
    }
  }

  const resourceRowsByTier = useMemo(() => {
    return resources.reduce<Record<string, ResourceRow[]>>((groups, row) => {
      const tierGroup = row.tier.split('.')[0];
      groups[tierGroup] = [...(groups[tierGroup] ?? []), row];
      return groups;
    }, {});
  }, [resources]);

  const toggleSubcat = (name: string) => {
    setExpandedSubcats(prev => ({ ...prev, [name]: !prev[name] }));
  };

  const updateSpec = (name: string, value: string) => {
    let num = parseInt(value, 10);
    if (isNaN(num)) num = 0;
    if (num > 100) num = 100;
    if (num < 0) num = 0;
    setSpecs(prev => ({ ...prev, [name]: num }));
  };

  const updateResource = (
    idx: number,
    field: keyof Omit<ResourceRow, 'tier'>,
    value: string
  ) => {
    setResources(prev =>
      prev.map((r, i) => i === idx ? { ...r, [field]: parseInt(value, 10) || 0 } : r)
    );
  };

  const updateJournal = (
    jIdx: number,
    rIdx: number,
    field: 'buy' | 'sell',
    value: string
  ) => {
    setJournals(prev =>
      prev.map((j, ji) =>
        ji !== jIdx ? j : {
          ...j,
          rows: j.rows.map((r, ri) =>
            ri !== rIdx ? r : { ...r, [field]: parseInt(value, 10) || 0, [`${field}Source`]: 'manual' as const, source: 'manual' as const, editedAt: new Date().toISOString() }
          ),
        }
      )
    );
  };

  const updateArtifactPrice = (id: string, value: string) => {
    setArtifactPrices({
      ...artifactPrices,
      [id]: parseInt(value, 10) || 0
    });
  };

  return (
    <div className={styles.page}>
      <div className={styles.header}>
        <div className={styles.headerCopy}>
          <div className={styles.titleRow}>
            <h1 className={styles.title}>{dbText.title}</h1>
            <button className={styles.getPricesBtn} onClick={updateAllMarketPrices} disabled={bulkLoading}>
              {bulkLoading ? <Download size={12} /> : <Globe2 size={12} />}
              {bulkLoading
                ? (locale === 'es' ? 'ACTUALIZANDO…' : 'UPDATING…')
                : dbText.updateDatabase}
            </button>
          </div>
          <p className={styles.subtitle}>{dbText.subtitle}</p>
          {bulkStatus && <div className={styles.bulkPriceStatus} role="status">{bulkStatus}</div>}
        </div>
        <div className={styles.tabGroup}>
          <button
            className={clsx(styles.tabBtn, tab === 'recursos' && styles.tabBtnActive)}
            onClick={() => setTab('recursos')}
          >{dbText.resources}</button>
          <button
            className={clsx(styles.tabBtn, tab === 'artefactos' && styles.tabBtnActive)}
            onClick={() => setTab('artefactos')}
          >{dbText.artifacts}</button>
          <button
            className={clsx(styles.tabBtn, tab === 'diarios' && styles.tabBtnActive)}
            onClick={() => setTab('diarios')}
          >{dbText.journals}</button>
          <button
            className={clsx(styles.tabBtn, tab === 'specs' && styles.tabBtnActive)}
            onClick={() => setTab('specs')}
          >{dbText.specs}</button>
        </div>
      </div>

      <div className={styles.dbContent}>
      {tab === 'recursos' && (
        <div className={styles.resourceSections}>
          {Object.entries(resourceRowsByTier).map(([tierGroup, tierRows]) => {
            const tierNumber = Number(tierGroup.replace('T', ''));

            return (
              <section key={tierGroup} className={styles.resourceTierSection}>
                <h2 className={styles.tierHeading} style={{ color: getTierGroupColor(tierNumber) }}>
                  TIER {tierNumber}
                </h2>
                <div className={styles.resourceGrid}>
                  {tierRows.flatMap((row) => (
                    (['tela', 'lingote', 'tablas', 'cuero'] as const).map((field) => {
                      const resourceIndex = resources.findIndex((resourceRow) => resourceRow.tier === row.tier);
                      const label = getResourceLabel(field, locale);
                      const itemId = getResourceItemId(row.tier, RESOURCE_IMG_MAP[field]);
                      const priceMeta = marketPriceMetadata[itemId];

                      return (
                        <div key={`${row.tier}-${field}`} className={styles.resourceCard}>
                          <div className={styles.resourceCardLabel} style={{ color: getTierColor(row.tier) }}>
                            {label} {row.tier}
                          </div>
                          <div className={styles.resourceCardBody}>
                            <img
                              src={getItemImageUrl(itemId)}
                              alt={`${label} ${row.tier}`}
                              className={styles.resourceImg} width={64} height={64} loading="lazy" />
                            <div className={styles.priceInputWrap}>
                              <PriceInput
                                className={styles.resourcePriceInput}
                                value={row[field]}
                                onChange={(val) => updateResource(resourceIndex, field, val)}
                                placeholder="0"
                              />
                              <small className={styles.priceMeta}><PriceAge timestamp={priceMeta?.updatedAt} locale={locale} prefix="API" city={priceMeta?.city} /></small>
                            </div>
                          </div>
                        </div>
                      );
                    })
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {tab === 'diarios' && (
        <div className={styles.journalList}>
          {journals.map((journal, jIdx) => (
            <div key={journal.name} className={styles.journalCard}>
              <div className={styles.journalHeader}>
                <img
                  src={getItemImageUrl(`T4_${JOURNAL_IMG_MAP[journal.subtitle] || 'JOURNAL_WARRIOR'}_EMPTY`)}
                  alt={getJournalDisplayName(journal.name, journal.subtitle, locale)}
                  className={styles.journalIconImg} width={64} height={64} loading="lazy" />
                <div>
                  <div className={styles.journalName}>{getJournalDisplayName(journal.name, journal.subtitle, locale)}</div>
                  <div className={styles.journalSub}>{getJournalWorkerName(journal.subtitle, locale)}</div>
                </div>
              </div>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th className={styles.th}>{dbText.level}</th>
                    <th className={styles.th}>{dbText.buy}</th>
                    <th className={styles.th}>{dbText.sell}</th>
                  </tr>
                </thead>
                <tbody>
                  {journal.rows.map((row, rIdx) => (
                    <tr key={row.tier} className={styles.tr}>
                      <td className={styles.tdTier} style={{ color: getTierColor(row.tier) }}>
                        {row.tier}
                      </td>
                      <td className={styles.tdInput}>
                        <div className={styles.priceInputWrap}>
                        <PriceInput
                          className={styles.priceInput}
                          value={row.buy}
                          onChange={(val) => updateJournal(jIdx, rIdx, 'buy', val)}
                          placeholder="0"
                        />
                        <small className={styles.priceMeta}>{(row.buySource ?? row.source) === 'manual'
                          ? `${locale === 'es' ? 'Manual editado' : 'Manual edited'} ${row.editedAt ? new Date(row.editedAt).toLocaleString(locale === 'es' ? 'es-CO' : 'en-US') : ''}`
                          : <PriceAge timestamp={row.buyUpdatedAt ?? marketPriceMetadata[`T${row.tier.replace('T', '')}_${JOURNAL_IMG_MAP[journal.subtitle] || 'JOURNAL_WARRIOR'}_EMPTY`]?.updatedAt} locale={locale} prefix={(row.buySource ?? row.source) === 'api' ? 'API' : (locale === 'es' ? 'Sin datos' : 'No data')} city={marketPriceMetadata[`T${row.tier.replace('T', '')}_${JOURNAL_IMG_MAP[journal.subtitle] || 'JOURNAL_WARRIOR'}_EMPTY`]?.city} />}</small>
                        </div>
                      </td>
                      <td className={styles.tdInput}>
                        <div className={styles.priceInputWrap}>
                        <PriceInput
                          className={styles.priceInput}
                          value={row.sell}
                          onChange={(val) => updateJournal(jIdx, rIdx, 'sell', val)}
                          placeholder="0"
                        />
                        <small className={styles.priceMeta}>{(row.sellSource ?? row.source) === 'manual'
                          ? `${locale === 'es' ? 'Manual editado' : 'Manual edited'} ${row.editedAt ? new Date(row.editedAt).toLocaleString(locale === 'es' ? 'es-CO' : 'en-US') : ''}`
                          : <PriceAge timestamp={row.sellUpdatedAt ?? marketPriceMetadata[`T${row.tier.replace('T', '')}_${JOURNAL_IMG_MAP[journal.subtitle] || 'JOURNAL_WARRIOR'}`]?.updatedAt} locale={locale} prefix={(row.sellSource ?? row.source) === 'api' ? 'API' : (locale === 'es' ? 'Sin datos' : 'No data')} city={marketPriceMetadata[`T${row.tier.replace('T', '')}_${JOURNAL_IMG_MAP[journal.subtitle] || 'JOURNAL_WARRIOR'}`]?.city} />}</small>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </div>
      )}

      {tab === 'artefactos' && (
        <div className={styles.resourceSections}>
          {[4, 5, 6, 7, 8].map((tierValue) => (
            <section key={tierValue} className={styles.resourceTierSection}>
              <h2 className={styles.tierHeading} style={{ color: getTierGroupColor(tierValue) }}>
                TIER {tierValue}
              </h2>
              <div className={styles.resourceGrid}>
                {ARTIFACT_BASE_DATA.map((art) => {
                  const fullId = `T${tierValue}_ARTEFACT_${art.id}`;
                  const displayName = getArtifactNameByBaseId(art.id, locale);
                  return (
                    <div key={fullId} className={styles.resourceCard}>
                      <div className={styles.resourceCardLabel} style={{ color: getTierGroupColor(tierValue) }}>
                        {displayName}
                      </div>
                      <div className={styles.resourceCardBody}>
                        <img
                          src={getItemImageUrl(fullId)}
                          alt={displayName}
                          className={styles.resourceImg} width={64} height={64} loading="lazy" />
                        <div className={styles.priceInputWrap}>
                          <PriceInput
                            className={styles.resourcePriceInput}
                            value={artifactPrices[fullId] || 0}
                            onChange={(val) => updateArtifactPrice(fullId, val)}
                            placeholder="0"
                          />
                          <small className={styles.priceMeta}><PriceAge timestamp={marketPriceMetadata[fullId]?.updatedAt} locale={locale} prefix="API" city={marketPriceMetadata[fullId]?.city} /></small>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}

      {tab === 'specs' && (
        <div className={styles.specsContainer}>
          <input
            type="text"
            className={styles.specsSearch}
            placeholder={`🔍 ${dbText.specsSearch}`}
            value={specsSearch}
            onChange={(e) => setSpecsSearch(e.target.value)}
          />
          <div className={styles.specsInfo}>
            <span className={styles.specsInfoIcon}>🎯</span>
            {dbText.specsInfo}
          </div>

          <div className={styles.specsList}>
            {SPECS_DATA.filter(cat =>
              cat.name.toLowerCase().includes(specsSearch.toLowerCase()) ||
              cat.subcategories.some(sub => sub.name.toLowerCase().includes(specsSearch.toLowerCase()) ||
                sub.items.some(item => item.name.toLowerCase().includes(specsSearch.toLowerCase())))
            ).map((cat) => (
              <div key={cat.name} className={styles.specsCategory}>
                <div className={styles.specsCatHeader}>
                  <span className={styles.specsCatIcon}>{ICON_MAP[cat.icon] || cat.icon}</span>
                  {translateLooseUiLabel(cat.name, locale)}
                </div>

                <div className={styles.specsGrid}>
                  {cat.subcategories.map(sub => {
                    if (specsSearch && !cat.name.toLowerCase().includes(specsSearch.toLowerCase()) &&
                      !sub.name.toLowerCase().includes(specsSearch.toLowerCase()) &&
                      !sub.items.some(it => it.name.toLowerCase().includes(specsSearch.toLowerCase()))) {
                      return null;
                    }

                    const isExpanded = specsSearch ? true : !!expandedSubcats[sub.name];

                    return (
                      <div
                        key={sub.name}
                        className={isExpanded ? styles.specsSubCard : styles.specsSubCardCollapsed}
                      >
                        <div
                          className={isExpanded ? styles.specsSubHeader : styles.specsSubHeaderCollapsed}
                          onClick={() => toggleSubcat(sub.name)}
                          style={{ cursor: 'pointer' }}
                        >
                          {translateLooseUiLabel(sub.name, locale)}
                          <span className={styles.specsSubArrow} style={{ transform: isExpanded ? 'rotate(90deg)' : 'rotate(0deg)', transition: 'transform 0.15s' }}>{'>'}</span>
                        </div>

                        {isExpanded && (
                          <>
                            <div className={styles.specsRowMain}>
                              <span className={styles.specsItemMain}>{translateLooseUiLabel(sub.general.name, locale)}</span>
                              <div className={styles.specsInputWrap}>
                                <input
                                  type="number"
                                  min="0"
                                  max="100"
                                  value={specs[sub.general.name] || 0}
                                  onChange={(e) => updateSpec(sub.general.name, e.target.value)}
                                  className={styles.specsInputMain}
                                />
                                <span className={styles.specsLvlMain}>{dbText.lvl}</span>
                              </div>
                            </div>

                            {sub.items.map(item => (
                              <div key={item.name} className={styles.specsRow}>
                                <span className={styles.specsItem}>{translateLooseUiLabel(item.name, locale)}</span>
                                <div className={styles.specsInputWrap}>
                                  <input
                                    type="number"
                                    min="0"
                                    max="100"
                                    value={specs[item.name] || 0}
                                    onChange={(e) => updateSpec(item.name, e.target.value)}
                                    className={styles.specsInput}
                                  />
                                  <span className={styles.specsLvl}>{dbText.lvl}</span>
                                </div>
                              </div>
                            ))}
                          </>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
      </div>

    </div>
  );
}
