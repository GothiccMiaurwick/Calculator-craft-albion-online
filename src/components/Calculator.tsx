'use client';

import { useState, useCallback, useEffect, useRef, useMemo, memo } from 'react';
import { useDebounce } from 'use-debounce';
import { useApp } from '@/lib/AppContext';
import { TIERS, ENCHANTS, CITIES, SERVERS, getItemImageUrl, CATEGORIES, normalizeId } from '@/lib/items';
import type { AlbionItem, Server } from '@/lib/items';
import { fetchPrices, fetchHistoryPrices, fetchItemMaterials, formatPriceAge, getRefiningBonusCity } from '@/lib/api';
import PriceAge from './PriceAge';
import { calculateCrafting, isArtifactLikeMaterial, resolvePrice, getResourceField } from '@/lib/calcEngine';
import { getAdjustedFocusCost, getCraftingSpecBonus, getExpectedSalePriceFromQualities, type QualityPriceMap } from '@/lib/craftingSpecs';
import { getFallbackRecipe, type FallbackMaterial } from '@/lib/fallbacks';
import { getConfiguredReturnRate, HIDEOUT_POWERS, HIDEOUT_QUALITIES, type ReturnRateMode } from '@/lib/returnRates';
import { getCategoryNameById, getDisplayLocale, getItemName, getMaterialName, getServerName, getSubcategoryName, getTreeItemName, t } from '@/lib/i18n';
import { Trophy, Filter, Target, Zap, ChevronDown, Wind, Search, X, RefreshCw } from 'lucide-react';
import styles from './Calculator.module.css';
import clsx from 'clsx';
import AddCraftModal from './AddCraftModal';

// --- Formatting Helpers ---
const formatNumber = (val: number, localeCode: string, decimals = 0) => {
  if (!val && val !== 0) return '';
  return val.toLocaleString(localeCode, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
};

// Precision helpers — DISPLAY ONLY, never used inside calculations
const round2 = (n: number) => Number(n.toFixed(2));

interface BestCraftRow {
  item: AlbionItem;
  salePrice: number;
  investment: number;
  profit: number;
  margin: number;
  hasPrice: boolean;
  hasCost: boolean;
  city: string;
  updatedAt: string;
}

interface CandidateMarketQuote {
  price: number;
  qualityPrices: QualityPriceMap;
  city: string;
  updatedAt: string;
}

interface CandidatePriceSet {
  key: string;
  quotes: Record<string, CandidateMarketQuote>;
}

interface EfficiencyRow {
  item: AlbionItem;
  efficiency: number;
  profitDelta: number;
  isValid: boolean;
}

const DAILY_BONUSES = [0, 10, 20];
const ROYAL_CITIES = CITIES.filter((city) => city !== 'Caerleon');
const HISTORY_CITIES = ['Lymhurst', 'Fort Sterling', 'Martlock', 'Caerleon', 'Bridgewatch'];
const BLACK_MARKET_LOCATION = 'Black Market';

type PriceResult = {
  value: number;
  city: string;
  updatedAt?: string;
  side?: 'sell' | 'buy' | 'history';
};

function pickLowestSellPrice(rows: Awaited<ReturnType<typeof fetchPrices>>): PriceResult | null {
  return rows.reduce<PriceResult | null>((best, row) => {
    const candidate = row.sell_price_min || 0;
    if (candidate <= 0) return best;
    if (!best || candidate < best.value) {
      return { value: candidate, city: row.city, updatedAt: row.sell_price_min_date, side: 'sell' };
    }
    return best;
  }, null);
}

function pickHighestBuyPrice(rows: Awaited<ReturnType<typeof fetchPrices>>): PriceResult | null {
  return rows.reduce<PriceResult | null>((best, row) => {
    const candidate = row.buy_price_max || 0;
    if (candidate <= 0) return best;
    if (!best || candidate > best.value) {
      return { value: candidate, city: row.city, updatedAt: row.buy_price_max_date, side: 'buy' };
    }
    return best;
  }, null);
}

// --- Local Database Pricing: delegated to calcEngine.ts ---
// resolvePrice(id, resources) is imported from '@/lib/calcEngine'

// --- Custom Hook for Number Animations ---
// easeOutQuart: fast start, smooth deceleration — more premium feel than cubic.
function easeOutQuart(t: number): number {
  return 1 - Math.pow(1 - t, 4);
}

function useAnimatedNumber(target: number, duration = 400) {
  const [value, setValue] = useState(target);
  const prevTarget = useRef(target);
  const startValueRef = useRef(target);
  // useRef so the frame ID persists across renders and can be cancelled reliably.
  // A plain `let` would reset on every render, making cancelAnimationFrame a no-op.
  const frameRef = useRef<number>(0);

  useEffect(() => {
    if (target === prevTarget.current) return;

    // Cancel any in-flight animation before starting a new one.
    // This prevents overlapping animations, jitter, and race conditions.
    cancelAnimationFrame(frameRef.current);

    // Snapshot the current display value as the start point once.
    // `value` is intentionally NOT in the deps array — adding it would
    // cause every intermediate frame to re-trigger this effect (drift/accumulation).
    startValueRef.current = value;
    prevTarget.current = target;

    const endValue = target;
    const startTime = performance.now();

    const animate = (currentTime: number) => {
      const elapsed = currentTime - startTime;
      const progress = Math.min(elapsed / duration, 1);

      setValue(startValueRef.current + (endValue - startValueRef.current) * easeOutQuart(progress));

      if (progress < 1) {
        frameRef.current = requestAnimationFrame(animate);
      }
    };

    frameRef.current = requestAnimationFrame(animate);

    return () => cancelAnimationFrame(frameRef.current);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target, duration]); // `value` intentionally excluded — see comment above

  return value;
}

// --- Formatted Input Component ---
interface FormattedInputProps {
  value: number;
  onChange: (val: number) => void;
  className?: string;
  style?: React.CSSProperties;
}

// memo: prevents re-render when parent state (returnRate, tier, etc.) changes
// but this input's own `value` and `onChange` props are identical.
const FormattedInput = memo(function FormattedInput({ value, onChange, className, style }: FormattedInputProps) {
  const [isFocused, setIsFocused] = useState(false);
  const [localValue, setLocalValue] = useState('');

  const handleFocus = () => {
    setIsFocused(true);
    // Show raw number without dots for editing
    setLocalValue(value === 0 ? '' : value.toString());
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    // Only allow digits for raw entry
    if (val === '' || /^\d+$/.test(val)) {
      setLocalValue(val);
    }
  };

  const handleBlur = () => {
    setIsFocused(false);
    const num = parseInt(localValue, 10) || 0;
    // Flush to parent ONLY on blur
    onChange(num);
    // Reformat local value
    setLocalValue(formatNumber(num, 'es-CO'));
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.currentTarget.blur();
    }
  };

  return (
    <input
      type="text"
      className={className}
      style={style}
      value={isFocused ? localValue : formatNumber(value, 'es-CO')}
      onChange={handleChange}
      onFocus={handleFocus}
      onBlur={handleBlur}
      onKeyDown={handleKeyDown}
    />
  );
});

/**
 * Speculative Price ID Collector
 * Gathers the current item and its materials for a single parallel fetch.
 */
const getInitialMarketIds = (itemId: string, tier: number, enchant: number) => {
  const fallbackMats = getFallbackRecipe(itemId);
  return Array.from(new Set([itemId, ...fallbackMats.map(m => m.id)]));
};

export default function Calculator() {
  const {
    selectedItem,
    setSelectedItem,
    selectedTreeItem,
    server,
    setServer,
    resources,
    artifactPrices,
    specs,
    calculatorPreferences,
    setCalculatorPreferences,
  } = useApp();
  const locale = calculatorPreferences.locale;
  const localeCode = getDisplayLocale(locale);
  const tier = selectedItem ? Number(selectedItem.id.match(/^T(\d)_/)?.[1] ?? 4) : 4;
  const enchant = selectedItem ? Number(selectedItem.id.match(/@(\d)$/)?.[1] ?? 0) : 0;
  const [tax, setTax] = useState(calculatorPreferences.tax);
  const [blackMarket, setBlackMarket] = useState(calculatorPreferences.blackMarket);
  const [usePremium, setUsePremium] = useState(calculatorPreferences.usePremium);
  const [returnRate, setReturnRate] = useState(calculatorPreferences.returnRate);
  const [returnRateMode, setReturnRateMode] = useState<ReturnRateMode>(calculatorPreferences.returnRateMode ?? 'city');
  const [hideoutQuality, setHideoutQuality] = useState(calculatorPreferences.hideoutQuality ?? 5);
  const [hideoutPower, setHideoutPower] = useState(calculatorPreferences.hideoutPower ?? 5);
  const [hideoutFocus, setHideoutFocus] = useState(calculatorPreferences.hideoutFocus ?? false);
  const [dailyBonus, setDailyBonus] = useState(calculatorPreferences.dailyBonus ?? 0);
  const [useFocus, setUseFocus] = useState(calculatorPreferences.useFocus);
  const [efficiencyRr, setEfficiencyRr] = useState(52.7);

  // 16ms ≈ 1 frame — main card feels instant, heavy bestCrafts memo still batched.
  const [debouncedReturnRate] = useDebounce(returnRate, 16);
  const [debouncedEfficiencyRr] = useDebounce(efficiencyRr, 16);

  const { 
    itemOverrides, setItemOverrides,
    allManualSellPrices, setAllManualSellPrices,
    allMarketPrices, setAllMarketPrices,
    marketPriceMetadata, setMarketPriceMetadata,
    allMarketQualityPrices, setAllMarketQualityPrices,
    setResources, setArtifactPrices
  } = useApp();
  const [sellPrice, setSellPrice] = useState<number>(0);
  const [fetchedMarketQuotes, setFetchedMarketQuotes] = useState<Record<string, { royal?: PriceResult; blackMarket?: PriceResult }>>({});
  const [saved, setSaved] = useState(false);
  const [showAddModal, setShowAddModal] = useState(false);
  const [priceLoading, setPriceLoading] = useState(false);
  const [priceStatus, setPriceStatus] = useState('');
  const priceStatusTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const candidateFetchRequestId = useRef(0);
  const manualPriceRequestId = useRef(0);
  const [candidatePriceSet, setCandidatePriceSet] = useState<CandidatePriceSet>({ key: '', quotes: {} });
  const [candidatePricesLoading, setCandidatePricesLoading] = useState(false);
  const activeCandidateKey = selectedItem
    ? `${selectedItem.subcategory}:${tier}.${enchant}:${server}:${blackMarket ? 'bm' : 'royal'}`
    : '';
  const activeSubcategory = selectedItem
    ? CATEGORIES.flatMap((category) => category.subcategories).find((subcategory) => subcategory.id === selectedItem.subcategory)
    : undefined;

  const showPriceStatus = useCallback((message: string) => {
    if (priceStatusTimer.current) clearTimeout(priceStatusTimer.current);
    setPriceStatus(message);
    priceStatusTimer.current = setTimeout(() => {
      setPriceStatus('');
      priceStatusTimer.current = null;
    }, 3000);
  }, []);


  // Dynamic Materials State
  const [currentMats, setCurrentMats] = useState<FallbackMaterial[]>([]);

  const refreshCurrentItemMarketPrices = useCallback(async () => {
    if (!selectedItem) return;
    const requestId = ++manualPriceRequestId.current;
    setPriceLoading(true);
    setPriceStatus('');

    try {
      const materialIds = Array.from(new Set(currentMats.map((material) => material.id)));
      const materialLocations = Array.from(new Set([
        ...CITIES,
        ...materialIds.map(getRefiningBonusCity).filter((city): city is string => Boolean(city)),
      ]));
      const [itemPrices, materialPrices] = await Promise.all([
        fetchPrices([selectedItem.id], server, [...ROYAL_CITIES, BLACK_MARKET_LOCATION]),
        fetchPrices(materialIds, server, materialLocations),
      ]);
      if (requestId !== manualPriceRequestId.current) return;
      const artifactIdsWithoutSellOrder = materialIds.filter((id) => (
        isArtifactLikeMaterial(id)
        && !materialPrices.some((row) => row.item_id === id && row.quality === 1 && row.sell_price_min > 0)
      ));
      const artifactHistory = artifactIdsWithoutSellOrder.length > 0
        ? await fetchHistoryPrices(artifactIdsWithoutSellOrder, server, CITIES, 24).catch(() => [])
        : [];
      if (requestId !== manualPriceRequestId.current) return;

      const royalPrice = pickLowestSellPrice(
        itemPrices.filter((row) => row.item_id === selectedItem.id && row.quality === 1 && row.city !== BLACK_MARKET_LOCATION)
      );
      let blackMarketPrice = pickHighestBuyPrice(
        itemPrices.filter((row) => row.item_id === selectedItem.id && row.quality === 1 && row.city === BLACK_MARKET_LOCATION)
      );

      if (!blackMarketPrice) {
        const history = await fetchHistoryPrices([selectedItem.id], server, [BLACK_MARKET_LOCATION], 24);
        if (requestId !== manualPriceRequestId.current) return;
        const points = history
          .filter((entry) => entry.item_id === selectedItem.id && entry.quality === 1)
          .flatMap((entry) => (entry.data ?? []).map((point) => ({
            value: point.avg_price,
            city: entry.location,
            updatedAt: point.timestamp,
            side: 'history' as const,
          })))
          .filter((point) => point.value > 0)
          .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
        if (points.length > 0) blackMarketPrice = points[0];
      }

      const nextMarketPrices: Record<string, number> = {};
      const nextMetadata: Record<string, { city: string; updatedAt: string; side: 'sell' | 'buy' | 'history' }> = {};
      const nextArtifacts: Record<string, number> = {};
      let materialCount = 0;

      for (const id of materialIds) {
        const rows = materialPrices.filter((row) => row.item_id === id && row.quality === 1);
        const bonusCity = getRefiningBonusCity(id);
        const result = pickLowestSellPrice(bonusCity ? rows.filter((row) => row.city === bonusCity) : rows);
        if (!result) {
          const historyPrice = artifactHistory
            .filter((entry) => entry.item_id === id && entry.quality === 1)
            .flatMap((entry) => (entry.data ?? []).map((point) => ({
              value: point.avg_price,
              city: entry.location,
              updatedAt: point.timestamp,
            })))
            .filter((point) => point.value > 0)
            .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())[0];
          if (!historyPrice) continue;

          nextMarketPrices[id] = historyPrice.value;
          nextMetadata[id] = { city: historyPrice.city, updatedAt: historyPrice.updatedAt, side: 'history' };
          nextArtifacts[normalizeId(id)] = historyPrice.value;
          materialCount += 1;
          continue;
        }

        nextMarketPrices[id] = result.value;
        nextMetadata[id] = { city: result.city, updatedAt: result.updatedAt ?? '', side: 'sell' };
        materialCount += 1;
        if (isArtifactLikeMaterial(id)) nextArtifacts[normalizeId(id)] = result.value;
        else {
          const field = getResourceField(normalizeId(id));
          const parts = normalizeId(id).split('_');
          const tierPrefix = parts[0];
          const enchant = normalizeId(id).includes('@') ? Number(normalizeId(id).split('@')[1]) || 0 : 0;
          if (field) {
            setResources((previous) => previous.map((row) =>
              row.tier === `${tierPrefix}.${enchant}` ? { ...row, [field]: result.value } : row
            ));
          }
        }
      }

      if (Object.keys(nextMarketPrices).length > 0) {
        setAllMarketPrices((previous) => ({ ...previous, ...nextMarketPrices }));
        setArtifactPrices((previous) => ({ ...previous, ...nextArtifacts }));
        setMarketPriceMetadata((previous) => ({ ...previous, ...nextMetadata }));
      }

      if (royalPrice) {
        setAllMarketPrices((previous) => ({ ...previous, [selectedItem.id]: royalPrice.value }));
        setAllMarketQualityPrices((previous) => ({
          ...previous,
          [selectedItem.id]: { ...(previous[selectedItem.id] || {}), 1: royalPrice.value },
        }));
        setMarketPriceMetadata((previous) => ({
          ...previous,
          [selectedItem.id]: { city: royalPrice.city, updatedAt: royalPrice.updatedAt ?? '', side: 'sell' },
        }));
      }
      const selectedPrice = blackMarket ? blackMarketPrice : royalPrice;
      setFetchedMarketQuotes((previous) => ({
        ...previous,
        [selectedItem.id]: { royal: royalPrice ?? undefined, blackMarket: blackMarketPrice ?? undefined },
      }));
      if (selectedPrice) {
        setSellPrice(selectedPrice.value);
        setAllManualSellPrices((previous) => ({ ...previous, [selectedItem.id]: selectedPrice.value }));
        if (blackMarket) {
          const hasCurrentBuyOrder = itemPrices.some((row) => row.city === BLACK_MARKET_LOCATION && row.buy_price_max > 0);
          setMarketPriceMetadata((previous) => ({
            ...previous,
            [selectedItem.id]: { city: selectedPrice.city, updatedAt: selectedPrice.updatedAt ?? '', side: hasCurrentBuyOrder ? 'buy' : 'history' },
          }));
        }
      }

      const royalSummary = royalPrice
        ? `Royal ${formatNumber(royalPrice.value, localeCode)} · ${royalPrice.city} · API ${formatPriceAge(royalPrice.updatedAt, locale)}`
        : (locale === 'es' ? 'Royal sin datos' : 'Royal unavailable');
      const blackMarketSummary = blackMarketPrice
        ? `BM ${formatNumber(blackMarketPrice.value, localeCode)} · ${blackMarketPrice.city} · API ${formatPriceAge(blackMarketPrice.updatedAt, locale)}`
        : (locale === 'es' ? 'BM sin datos' : 'BM unavailable');
      const appliedSummary = selectedPrice
        ? (locale === 'es' ? `Aplicado: ${blackMarket ? 'BM' : 'Royal'} · ${selectedPrice.city}` : `Applied: ${blackMarket ? 'BM' : 'Royal'} · ${selectedPrice.city}`)
        : (locale === 'es' ? 'No se encontró precio para el mercado seleccionado' : 'No price found for the selected market');
      showPriceStatus(`${royalSummary} | ${blackMarketSummary} | ${appliedSummary} | ${locale === 'es' ? 'Materiales actualizados' : 'Materials updated'}: ${materialCount}/${materialIds.length}`);
    } catch (error) {
      if (requestId !== manualPriceRequestId.current) return;
      console.error('Failed to refresh current item prices', error);
      showPriceStatus(locale === 'es' ? 'No se pudieron consultar los precios de la API.' : 'Could not fetch API prices.');
    } finally {
      if (requestId === manualPriceRequestId.current) setPriceLoading(false);
    }
  }, [
    selectedItem, currentMats, server, blackMarket, locale, localeCode,
    setAllManualSellPrices, setAllMarketPrices, setResources,
    setAllMarketQualityPrices, setMarketPriceMetadata, setArtifactPrices,
    showPriceStatus,
  ]);

  useEffect(() => () => {
    if (priceStatusTimer.current) clearTimeout(priceStatusTimer.current);
  }, []);

  useEffect(() => {
    if (!selectedItem) return;
    const quote = fetchedMarketQuotes[selectedItem.id];
    const selectedQuote = blackMarket ? quote?.blackMarket : quote?.royal;
    if (!selectedQuote) return;
    setSellPrice(selectedQuote.value);
    setAllManualSellPrices((previous) => ({ ...previous, [selectedItem.id]: selectedQuote.value }));
    setMarketPriceMetadata((previous) => ({
      ...previous,
      [selectedItem.id]: {
        city: selectedQuote.city,
        updatedAt: selectedQuote.updatedAt ?? '',
        side: selectedQuote.side ?? (blackMarket ? 'history' : 'sell'),
      },
    }));
  }, [blackMarket, selectedItem, fetchedMarketQuotes, setAllManualSellPrices, setMarketPriceMetadata]);

  const handleMaterialPriceChange = useCallback((matId: string, val: number) => {
    const normId = normalizeId(matId);
    
    if (isArtifactLikeMaterial(normId)) {
      setArtifactPrices(prev => ({
        ...prev,
        [normId]: val
      }));
    } else {
      const field = getResourceField(normId);
      if (field) {
        const parts = normId.split('_');
        const tierPrefix = parts[0]; // e.g. "T5"
        let enchant = 0;
        if (normId.includes('@')) enchant = parseInt(normId.split('@')[1], 10) || 0;
        const targetTier = `${tierPrefix}.${enchant}`; // e.g. "T5.1"
        
        setResources(prev => prev.map(row => {
          if (row.tier === targetTier) {
            return { ...row, [field]: val };
          }
          return row;
        }));
      }
    }

    // Keep itemOverrides to avoid breaking any other local logic, though redundant now
    if (selectedItem) {
      setItemOverrides(prev => ({
        ...prev,
        [selectedItem.id]: {
          ...(prev[selectedItem.id] || {}),
          [matId]: val
        }
      }));
    }
  }, [setArtifactPrices, setResources, setItemOverrides, selectedItem]);
  const commitFocusedInput = () => {
    const active = document.activeElement;
    if (active instanceof HTMLElement) {
      active.blur();
    }
  };

  const handlePlannerItemAdded = () => {
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  };

  // SPECULATIVE HYDRATION: Populate fallback mats instantly when selection changes
  useEffect(() => {
    if (selectedItem) {
      setCurrentMats(getFallbackRecipe(selectedItem.id));
    }
  }, [selectedItem?.id]);

  const fetchData = useCallback(async () => {
    if (!selectedItem || !selectedTreeItem || !activeSubcategory) return;
    const requestId = ++candidateFetchRequestId.current;
    setCandidatePricesLoading(true);

    try {
      const initialIds = getInitialMarketIds(selectedItem.id, tier, enchant);
      const candidateItems = activeSubcategory.items
        .map((treeItem) => treeItem.tiers[tier]?.[enchant])
        .filter((item): item is AlbionItem => Boolean(item));
      const candidateItemIds = candidateItems.map((item) => item.id);
      const candidateRecipeIds = candidateItems.flatMap((item) => getFallbackRecipe(item.id).map((material) => material.id));
      const marketLookupIds = Array.from(new Set([...initialIds, ...candidateItemIds, ...candidateRecipeIds]));
      
      const [apiMaterials, marketData] = await Promise.all([
        fetchItemMaterials(selectedItem.id),
        fetchPrices(marketLookupIds, server, [...CITIES, BLACK_MARKET_LOCATION]),
      ]);
      if (requestId !== candidateFetchRequestId.current) return;

      let extraMarketData: Awaited<ReturnType<typeof fetchPrices>> = [];
      if (apiMaterials && apiMaterials.length > 0) {
        setCurrentMats(apiMaterials);
        const missingIds = Array.from(
          new Set(
            apiMaterials
              .map((mat) => mat.id)
              .filter((id) => !initialIds.includes(id))
          )
        );

        if (missingIds.length > 0) {
          extraMarketData = await fetchPrices(missingIds, server, [...CITIES, BLACK_MARKET_LOCATION]);
          if (requestId !== candidateFetchRequestId.current) return;
        }
      }
      
      const mergedMarketData = [...(marketData || []), ...(extraMarketData || [])];

      const selectedRecipe = apiMaterials?.length ? apiMaterials : getFallbackRecipe(selectedItem.id);
      const artifactIdsWithoutSellOrder = Array.from(new Set(selectedRecipe
        .filter((material) => isArtifactLikeMaterial(material.id))
        .map((material) => material.id)))
        .filter((id) => !mergedMarketData.some((row) => (
          row.item_id === id && row.quality === 1 && row.city !== BLACK_MARKET_LOCATION && row.sell_price_min > 0
        )));
      const artifactHistory = artifactIdsWithoutSellOrder.length > 0
        ? await fetchHistoryPrices(artifactIdsWithoutSellOrder, server, CITIES, 24).catch(() => [])
        : [];

      const candidateHistory = blackMarket && candidateItemIds.length > 0
        ? await fetchHistoryPrices(candidateItemIds, server, [BLACK_MARKET_LOCATION], 24).catch(() => [])
        : [];
      if (requestId !== candidateFetchRequestId.current) return;
      const candidateQuotes: Record<string, CandidateMarketQuote> = {};
      for (const item of candidateItems) {
        const qualityPrices: QualityPriceMap = {};
        let q1City = '';
        let q1UpdatedAt = '';
        for (const quality of [1, 2, 3, 4, 5] as const) {
          const rows = mergedMarketData.filter((row) => row.item_id === item.id && row.quality === quality);
          if (blackMarket) {
            const buyOrder = rows
              .filter((row) => row.city === BLACK_MARKET_LOCATION && row.buy_price_max > 0)
              .sort((a, b) => b.buy_price_max - a.buy_price_max)[0];
            if (buyOrder) {
              qualityPrices[quality] = buyOrder.buy_price_max;
              if (quality === 1) {
                q1City = buyOrder.city;
                q1UpdatedAt = buyOrder.buy_price_max_date;
              }
              continue;
            }

            const historyPoints = candidateHistory
              .filter((entry) => entry.item_id === item.id && entry.quality === quality)
              .flatMap((entry) => (entry.data ?? []).map((point) => ({
                value: point.avg_price,
                city: entry.location,
                updatedAt: point.timestamp,
              })))
              .filter((point) => point.value > 0)
              .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
            if (historyPoints[0]) {
              qualityPrices[quality] = historyPoints[0].value;
              if (quality === 1) {
                q1City = historyPoints[0].city;
                q1UpdatedAt = historyPoints[0].updatedAt;
              }
            }
          } else {
            const sellOrder = rows
              .filter((row) => row.city !== BLACK_MARKET_LOCATION && row.sell_price_min > 0)
              .sort((a, b) => a.sell_price_min - b.sell_price_min)[0];
            if (!sellOrder) continue;
            qualityPrices[quality] = sellOrder.sell_price_min;
            if (quality === 1) {
              q1City = sellOrder.city;
              q1UpdatedAt = sellOrder.sell_price_min_date;
            }
          }
        }
        candidateQuotes[item.id] = {
          price: qualityPrices[1] ?? 0,
          qualityPrices,
          city: q1City,
          updatedAt: q1UpdatedAt,
        };
      }
      setCandidatePriceSet({ key: activeCandidateKey, quotes: candidateQuotes });

      if (mergedMarketData.length > 0) {
        const itemIds = Array.from(new Set(mergedMarketData.map((row) => row.item_id)));
        const marketMap: Record<string, number> = {};
        const artifactMarketMap: Record<string, number> = {};
        const qualityMarketMap: Record<string, QualityPriceMap> = {};
        const nextMetadata: Record<string, { city: string; updatedAt: string; side: 'sell' | 'buy' | 'history' }> = {};
        const candidateIdSet = new Set(candidateItemIds);
        for (const itemId of itemIds) {
          if (candidateIdSet.has(itemId)) {
            const quote = candidateQuotes[itemId];
            if (quote?.price > 0) marketMap[itemId] = quote.price;
            if (quote) qualityMarketMap[itemId] = quote.qualityPrices;
            if (quote?.city) {
              nextMetadata[itemId] = {
                city: quote.city,
                updatedAt: quote.updatedAt,
                side: blackMarket ? (mergedMarketData.some((row) => row.item_id === itemId && row.city === BLACK_MARKET_LOCATION && row.buy_price_max > 0) ? 'buy' : 'history') : 'sell',
              };
            }
            continue;
          }
          const bonusCity = getRefiningBonusCity(itemId);
          const itemRows = mergedMarketData.filter((row) => row.item_id === itemId);
          const marketRows = itemRows.filter((row) => row.city !== BLACK_MARKET_LOCATION && (!bonusCity || row.city === bonusCity));
          for (const quality of [1, 2, 3, 4, 5] as const) {
            const candidates = marketRows.filter((row) => row.quality === quality && row.sell_price_min > 0);
            if (!candidates.length) continue;
            const selected = candidates.reduce((best, row) => {
              return row.sell_price_min < best.sell_price_min ? row : best;
            });
            qualityMarketMap[itemId] ??= {};
            qualityMarketMap[itemId][quality] = selected.sell_price_min;
            if (quality === 1) {
              marketMap[itemId] = selected.sell_price_min;
              if (isArtifactLikeMaterial(itemId)) artifactMarketMap[normalizeId(itemId)] = selected.sell_price_min;
              nextMetadata[itemId] = { city: selected.city, updatedAt: selected.sell_price_min_date, side: 'sell' };
            }
          }
          if (isArtifactLikeMaterial(itemId) && !marketMap[itemId]) {
            const historyPrice = artifactHistory
              .filter((entry) => entry.item_id === itemId && entry.quality === 1)
              .flatMap((entry) => (entry.data ?? []).map((point) => ({
                value: point.avg_price,
                city: entry.location,
                updatedAt: point.timestamp,
              })))
              .filter((point) => point.value > 0)
              .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())[0];
            if (historyPrice) {
              marketMap[itemId] = historyPrice.value;
              artifactMarketMap[normalizeId(itemId)] = historyPrice.value;
              qualityMarketMap[itemId] = { ...(qualityMarketMap[itemId] ?? {}), 1: historyPrice.value };
              nextMetadata[itemId] = { city: historyPrice.city, updatedAt: historyPrice.updatedAt, side: 'history' };
            }
          }
        }

        setAllMarketPrices(prev => ({ ...prev, ...marketMap }));
        setAllMarketQualityPrices(prev => ({ ...prev, ...qualityMarketMap }));
        setMarketPriceMetadata((previous) => ({ ...previous, ...nextMetadata }));
        if (Object.keys(artifactMarketMap).length > 0) {
          setArtifactPrices((previous) => ({ ...previous, ...artifactMarketMap }));
        }
      }
    } catch (error) {
      if (requestId === candidateFetchRequestId.current) console.error("Fetch Data Failed:", error);
    } finally {
      if (requestId === candidateFetchRequestId.current) setCandidatePricesLoading(false);
    }
  }, [selectedItem, selectedTreeItem, activeSubcategory, server, tier, enchant, blackMarket, activeCandidateKey, setMarketPriceMetadata, setArtifactPrices]);

  const handleTierChange = (t: number) => {
    commitFocusedInput();
    if (selectedTreeItem) {
      const item = selectedTreeItem.tiers[t][enchant];
      setSelectedItem(item);
    }
  };

  const handleEnchantChange = (e: number) => {
    commitFocusedInput();
    if (selectedTreeItem) {
      const item = selectedTreeItem.tiers[tier][e];
      setSelectedItem(item);
    }
  };

  useEffect(() => {
    void fetchData();
    return () => {
      candidateFetchRequestId.current += 1;
      manualPriceRequestId.current += 1;
    };
  }, [fetchData]);

  useEffect(() => {
    setCalculatorPreferences(prev => ({
      ...prev,
      tax,
      usePremium,
      returnRate,
      returnRateMode,
      hideoutQuality,
      hideoutPower,
      hideoutFocus,
      dailyBonus,
      useFocus,
      blackMarket,
    }));
  }, [tax, usePremium, returnRate, returnRateMode, hideoutQuality, hideoutPower, hideoutFocus, dailyBonus, useFocus, blackMarket, setCalculatorPreferences]);

  useEffect(() => {
    const nextRate = getConfiguredReturnRate(returnRateMode, hideoutQuality, hideoutPower, hideoutFocus, dailyBonus);
    setReturnRate(round2(nextRate));
    setUseFocus(returnRateMode === 'cityFocus' || (returnRateMode === 'hideout' && hideoutFocus));
  }, [returnRateMode, hideoutQuality, hideoutPower, hideoutFocus, dailyBonus]);

  const effectiveMarketSellPrice = useMemo(() => {
    if (!selectedItem) return 0;
    return getExpectedSalePriceFromQualities(
      selectedItem,
      specs,
      allMarketQualityPrices[selectedItem.id],
      allMarketPrices[selectedItem.id] ?? 0,
    );
  }, [selectedItem, specs, allMarketQualityPrices, allMarketPrices]);

  useEffect(() => {
    if (!selectedItem) return;

    const persisted = allManualSellPrices[selectedItem.id];
    if (typeof persisted === 'number') {
      setSellPrice(persisted);
      return;
    }

    // Keep the API-derived expected sale price visible after selecting a craft.
    setSellPrice(effectiveMarketSellPrice);
  }, [selectedItem?.id, allManualSellPrices, effectiveMarketSellPrice]);

  const results = useMemo(() => {
    if (!selectedItem || currentMats.length === 0) {
      return { 
        investment: 0, 
        profit: 0, 
        margin: 0, 
        valorActualTotal: 0,
        totalCost: 0, 
        returnValue: 0, 
        resultsTax: 0 
      };
    }

    const overrides = itemOverrides[selectedItem.id] || {};
    const calc = calculateCrafting({
      materials:      currentMats,
      resources,
      artifactPrices,
      priceOverrides: overrides,
      marketPrices:   allMarketPrices,
      salePrice:      Number(sellPrice) || 0,
      returnRate:     Number(returnRate),
      taxRate:        Number(tax),
    });

    return { 
      investment:       calc.inversion, 
      profit:           calc.gananciaNeta, 
      margin:           calc.margenGanancia,
      totalCost:        calc.rawTotalCost, 
      returnValue:      calc.returnValue, 
      resultsTax:       calc.taxAmount 
    };
  }, [selectedItem, currentMats, resources, artifactPrices, itemOverrides, sellPrice, returnRate, tax]);

  const itemCosts = useMemo(() => {
    const map: Record<string, number> = {};
    if (!selectedTreeItem) return map;
    for (const t of TIERS) {
      for (const e of ENCHANTS) {
        const item = selectedTreeItem.tiers[t]?.[e];
        if (!item) continue;
        const mats = getFallbackRecipe(item.id);
        if (!mats || mats.length === 0) continue;
        const overrides = itemOverrides[item.id] || {};
        const calc = calculateCrafting({
          materials: mats,
          resources,
          artifactPrices,
          priceOverrides: overrides,
          marketPrices: allMarketPrices,
          salePrice: 0,
          returnRate: Number(returnRate),
          taxRate: Number(tax),
        });
        map[item.id] = calc.inversion;
      }
    }
    return map;
  }, [selectedTreeItem, resources, artifactPrices, itemOverrides, allMarketPrices, returnRate, tax]);

  const checkProfitable = useCallback((salePrice: number, inversion: number) => {
    const netRevenue = salePrice - salePrice * (Number(tax) / 100);
    return netRevenue - inversion > 0;
  }, [tax]);

  const bestCrafts: BestCraftRow[] = useMemo(() => {
    if (!selectedItem || !selectedTreeItem || !activeSubcategory) return [];

    const hasCurrentCandidateSet = candidatePriceSet.key === activeCandidateKey;
    const activeQuotes = hasCurrentCandidateSet ? candidatePriceSet.quotes : {};
    return activeSubcategory.items
      .map((treeItem) => treeItem.tiers[tier]?.[enchant])
      .filter((item): item is AlbionItem => Boolean(item))
      .map((item) => {
        const quote = activeQuotes[item.id];
        const fallbackPrice = allMarketPrices[item.id] ?? 0;
        const cachedQualityPrices = allMarketQualityPrices[item.id];
        const quoteHasPrices = Boolean(quote && (
          quote.price > 0 || Object.values(quote.qualityPrices).some((price) => price > 0)
        ));
        const qualityPrices = quoteHasPrices ? quote?.qualityPrices : cachedQualityPrices;
        const itemPrice = allManualSellPrices[item.id] ??
          getExpectedSalePriceFromQualities(item, specs, qualityPrices, fallbackPrice);
        const cachedMetadata = marketPriceMetadata[item.id];
        const hasPrice = itemPrice > 0;
        const siblingMats = getFallbackRecipe(item.id);
        const overrides = itemOverrides[item.id] || {};
        const result = calculateCrafting({
          materials: siblingMats,
          resources,
          artifactPrices,
          priceOverrides: overrides,
          marketPrices: allMarketPrices,
          salePrice: itemPrice,
          returnRate: Number(debouncedReturnRate),
          taxRate: Number(tax),
        });
        const hasCost = result.rawTotalCost > 0;

        return {
          item,
          salePrice: itemPrice,
          investment: result.inversion,
          profit: hasPrice && hasCost ? result.gananciaNeta : 0,
          margin: hasPrice && hasCost ? result.margenGanancia : 0,
          hasPrice,
          hasCost,
          city: quoteHasPrices ? quote?.city ?? '' : cachedMetadata?.city ?? '',
          updatedAt: quoteHasPrices ? quote?.updatedAt ?? '' : cachedMetadata?.updatedAt ?? '',
        };
      })
      .sort((a, b) => {
        const aComparable = a.hasPrice && a.hasCost;
        const bComparable = b.hasPrice && b.hasCost;
        if (aComparable !== bComparable) return aComparable ? -1 : 1;
        return b.profit - a.profit || b.margin - a.margin;
      });
  }, [selectedItem, selectedTreeItem, activeSubcategory, resources, artifactPrices, itemOverrides, debouncedReturnRate, tier, enchant, allMarketPrices, allMarketQualityPrices, allManualSellPrices, marketPriceMetadata, tax, specs, candidatePriceSet, activeCandidateKey]);

  const efficiencyAnalysis = useMemo(() => {
    if (!selectedItem) return [];

    // DYNAMIC BASELINE UTILITIES
    const getEff = (rr: number) => rr / (100 - rr);
    const fromEff = (eff: number) => (eff / (1 + eff)) * 100;
    
    // Derived Pairing
    let rrBase = debouncedEfficiencyRr;
    let rrFocus = fromEff(getEff(debouncedEfficiencyRr) + 0.6); // Target: ~50% bonus efficiency
    
    if (useFocus) {
      // If UI is in Focus Mode, the slider represents RR_focus
      rrFocus = debouncedEfficiencyRr;
      rrBase = fromEff(Math.max(0, getEff(debouncedEfficiencyRr) - 0.6));
    }

    return CATEGORIES
      .flatMap(c => c.subcategories)
      .find(s => s.id === selectedItem.subcategory)
      ?.items.map(tree => tree.tiers[tier][enchant])
      .map(item => {
        const itemPrice =
          allManualSellPrices[item.id] ??
          getExpectedSalePriceFromQualities(item, specs, allMarketQualityPrices[item.id], allMarketPrices[item.id] ?? 0);
        if (itemPrice <= 0) return null;

        const siblingMats = getFallbackRecipe(item.id);

        const overrides = itemOverrides[item.id] || {};

        // 1. Calculate Profit Without Focus
        const rBase = calculateCrafting({
          materials:  siblingMats,
          resources,
          artifactPrices,
          priceOverrides: overrides,
          marketPrices: allMarketPrices,
          salePrice:  itemPrice,
          returnRate: rrBase,
          taxRate:    Number(tax),
        });

        // 2. Calculate Profit With Focus
        const rFocus = calculateCrafting({
          materials:  siblingMats,
          resources,
          artifactPrices,
          priceOverrides: overrides,
          marketPrices: allMarketPrices,
          salePrice:  itemPrice,
          returnRate: rrFocus,
          taxRate:    Number(tax),
        });

        // 3. Efficiency Metrics
        const addedValue = rFocus.gananciaNeta - rBase.gananciaNeta;
        const focusCost = getAdjustedFocusCost(item, tier, enchant, specs);
        const silverPerFocus = addedValue / focusCost;

        return { 
          item, 
          efficiency: silverPerFocus, 
          profitDelta: addedValue,
          isValid: rFocus.inversion > 0
        };
      })
      .filter((a): a is EfficiencyRow => a !== null && a.isValid)
      // RANKING: Silver per Focus Desc
      .sort((a, b) => b.efficiency - a.efficiency) || [];
  }, [selectedItem, resources, artifactPrices, itemOverrides, debouncedEfficiencyRr, useFocus, tier, enchant, allMarketPrices, allMarketQualityPrices, allManualSellPrices, tax, specs]);

  const { investment, profit, margin } = results;
  const isProfitable = profit > 0;
  const currentSpecBonus = selectedItem ? getCraftingSpecBonus(selectedItem, specs) : null;
  const currentFocusCost = selectedItem ? getAdjustedFocusCost(selectedItem, tier, enchant, specs) : 0;

  // Real-time animation hooks
  const animInvestment = useAnimatedNumber(investment);
  const animProfit = useAnimatedNumber(profit);
  const animMargin = useAnimatedNumber(margin);

  // Format Helpers
  const formatVal = (val: number, isProfit = false) => {
    const clean = round2(val);
    const absStr = formatNumber(Math.abs(clean), localeCode);
    if (isProfit && clean > 0) return `+${absStr}`;
    if (clean < 0) return `-${absStr}`;
    return absStr;
  };

  if (!selectedItem || !selectedTreeItem) {
    return null;
  }

  const currentCardState = profit > 0 ? styles.cardProfit : profit < 0 ? styles.cardLoss : '';
  const profitableCraftCount = bestCrafts.filter((row) => row.hasPrice && row.hasCost && row.profit > 0).length;
  const breadcrumb = `${getCategoryNameById(selectedItem.category, locale)} › ${getTreeItemName(selectedTreeItem, locale)}`;

  return (
    <>
    <div className={styles.wrapper}>
      {/* ── Top Bar ── */}
      <div className={styles.topBar}>
        <div className={styles.topLeft}>
          <span className={styles.homeIcon}>🏠</span>
          <span className={styles.breadcrumb}>{breadcrumb}</span>
        </div>
        <div className={styles.topRight}>
          <select
            className={styles.serverSelect}
            value={server}
            onChange={(e) => {
              commitFocusedInput();
              setServer(e.target.value as Server);
            }}
          >
            {SERVERS.map((s) => <option key={s.id} value={s.id}>{getServerName(s.id, locale)}</option>)}
          </select>
          <button 
            className={clsx(styles.addPlanBtn, saved && styles.addPlanSaved, 'btn-sakura')}
            onClick={() => {
              commitFocusedInput();
              setShowAddModal(true);
            }}
          >
            {saved ? `✓ ${t(locale, 'added')}` : `+ ${t(locale, 'addToPlanner')}`}
          </button>
          <button
            type="button"
            className={styles.priceBtn}
            disabled={priceLoading}
            onClick={() => {
              commitFocusedInput();
              void refreshCurrentItemMarketPrices();
            }}
          >
            <Search size={14} />
            {priceLoading ? (locale === 'es' ? 'ACTUALIZANDO PRECIOS…' : 'UPDATING PRICES…') : (locale === 'es' ? 'ACTUALIZAR PRECIOS' : 'UPDATE PRICES')}
          </button>
        </div>
      </div>

      {priceStatus && <div className={styles.priceStatus} role="status">{priceStatus}</div>}

      <div className={styles.body}>
        {/* ── Left Column ── */}
        <div className={styles.leftCol}>
          <div className={styles.tierRow}>
            <span className={styles.selectorLabel}>{t(locale, 'tier')}</span>
            {TIERS.map((t) => (
              <button
                key={t}
                className={clsx(styles.pill, tier === t && styles.pillActive)}
                onClick={() => handleTierChange(t)}
              >{t}</button>
            ))}
            <span className={styles.selectorLabel} style={{ marginLeft: '1rem' }}>{t(locale, 'enchant')}</span>
            {ENCHANTS.map((e) => (
              <button
                key={e}
                className={clsx(styles.pill, enchant === e && styles.pillActive)}
                onClick={() => handleEnchantChange(e)}
              >{e}</button>
            ))}
          </div>

          <div className={styles.card}>
            <div className={styles.cardHeader}>
              <span className={styles.cardTitle}>⚡ {t(locale, 'crafting')}</span>
              <button
                type="button"
                className={clsx(styles.marketToggle, blackMarket && styles.marketToggleActive)}
                onClick={() => setBlackMarket(prev => !prev)}
              >
                <span className={styles.marketToggleDot} />
                <span>{t(locale, 'blackMarket')}</span>
              </button>
            </div>

            <div className={styles.craftingGrid}>
              {/* Columna Izquierda: Materiales y Precio de Venta */}
              <div className={styles.materialsCol}>
                {(() => {
                  const { matBlock, matLabel, matBadge, matInput, overrideYellow } = styles;
                                    
                  // RENDER ONLY DYNAMIC MATERIALS
                  return currentMats.filter(m => !isArtifactLikeMaterial(m.id)).map((mat) => {
                    const itemOvr = itemOverrides[selectedItem.id] || {};
                    const isOverridden = itemOvr[mat.id] !== undefined;
                    const unitPrice = resolvePrice(mat.id, resources, artifactPrices, itemOvr, allMarketPrices);
                    const priceMeta = marketPriceMetadata[normalizeId(mat.id)];
                    
                    const totalPerMat = unitPrice * mat.quantity;
                    
                    return (
                      <div key={mat.id} className={matBlock}>
                        <div className={matLabel}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%', alignItems: 'center' }}>
                            <span>{getMaterialName(mat.id, locale)} <span className={matBadge}>×{mat.quantity}</span></span>
                            <span style={{ fontSize: '11px', color: '#fc97b7', fontWeight: 'bold' }}>
                              → {formatNumber(totalPerMat, localeCode)}
                            </span>
                          </div>
                        </div>
                        <FormattedInput
                          className={clsx(matInput, isOverridden && overrideYellow)}
                          value={unitPrice}
                          onChange={(val) => handleMaterialPriceChange(mat.id, val)}
                        />
                        <div className={styles.priceAge}><PriceAge timestamp={priceMeta?.updatedAt} locale={locale} prefix="API" city={priceMeta?.city} /></div>
                      </div>
                    );
                  });
                })()}

                <div className={styles.matBlock}>
                <div className={styles.matLabel}>
                  <span>{blackMarket ? (locale === 'es' ? 'PRECIO DE VENTA MERCADO NEGRO' : 'BLACK MARKET SALE PRICE') : (locale === 'es' ? 'VENTA EN CIUDAD' : 'CITY SALE PRICE')}</span>
                </div>
                <FormattedInput
                    className={styles.matInput}
                    value={sellPrice || 0}
                    onChange={(val) => {
                      setSellPrice(val);
                      if (selectedItem) {
                        setAllManualSellPrices(prev => ({ ...prev, [selectedItem.id]: val }));
                      }
                    }}
                  />
                  {selectedItem && !(allManualSellPrices[selectedItem.id] > 0) && currentSpecBonus && (
                    <div style={{ marginTop: '6px', fontSize: '11px', opacity: 0.7 }}>
                      {locale === 'es'
                        ? `Precio esperado por calidad/spec: ${formatNumber(effectiveMarketSellPrice, localeCode)}`
                        : `Expected quality/spec price: ${formatNumber(effectiveMarketSellPrice, localeCode)}`}
                    </div>
                  )}
                  {selectedItem && (() => {
                    const quotes = fetchedMarketQuotes[selectedItem.id];
                    return <div className={styles.priceAge}>
                      <PriceAge timestamp={quotes?.royal?.updatedAt} locale={locale} prefix="Royal" city={quotes?.royal?.city} />
                      <PriceAge timestamp={quotes?.blackMarket?.updatedAt} locale={locale} prefix="BM" city={quotes?.blackMarket?.city} />
                    </div>;
                  })()}
                </div>
              </div>

              {/* Columna Derecha: Artefacto (Si lo hay) */}
              {currentMats.some(m => isArtifactLikeMaterial(m.id)) && (
                <div className={styles.artifactCol}>
                  {(() => {
                                        const { matBlock, matBlockArtifact, matLabel, matBadge, matInput, overrideYellow } = styles;

                    return currentMats.filter(m => isArtifactLikeMaterial(m.id)).map((mat) => {
                      const itemOvr = itemOverrides[selectedItem.id] || {};
                      const isOverridden = itemOvr[mat.id] !== undefined;
                      const unitPrice = resolvePrice(mat.id, resources, artifactPrices, itemOvr, allMarketPrices);
                      const priceMeta = marketPriceMetadata[normalizeId(mat.id)];
                      const totalPerMat = unitPrice * mat.quantity;
                      
                      return (
                        <div key={mat.id} className={clsx(matBlock, matBlockArtifact)}>
                          <div className={matLabel}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%', alignItems: 'center' }}>
                              <span style={{ color: '#ffd700' }}>{getMaterialName(mat.id, locale)} <span className={matBadge}>×{mat.quantity}</span></span>
                              <span style={{ fontSize: '11px', color: '#ffd700', fontWeight: 'bold' }}>
                                → {formatNumber(totalPerMat, localeCode)}
                              </span>
                            </div>
                          </div>
                          <FormattedInput
                            className={clsx(matInput, isOverridden && overrideYellow)}
                            value={unitPrice}
                            style={{ color: isOverridden ? '#fbbf24' : '#ffd700' }}
                            onChange={(val) => handleMaterialPriceChange(mat.id, val)}
                          />
                          <div className={styles.priceAge}><PriceAge timestamp={priceMeta?.updatedAt} locale={locale} prefix={priceMeta?.side === 'history' ? (locale === 'es' ? 'Histórico API' : 'API history') : 'API'} city={priceMeta?.city} /></div>
                        </div>
                      );
                    });
                  })()}
                </div>
              )}
            </div>

            <div className={styles.taxRow}>
              <button
                className={clsx(styles.taxBtn, usePremium && styles.taxActive)}
                onClick={() => {
                  setUsePremium(true);
                  setTax(6.5);
                }}
              >{t(locale, 'taxWithPremium')} · 6.5%</button>
              <button
                className={clsx(styles.taxBtn, !usePremium && styles.taxActive)}
                onClick={() => {
                  setUsePremium(false);
                  setTax(10.5);
                }}
              >{t(locale, 'taxWithoutPremium')} · 10.5%</button>
            </div>
          </div>

          <div className={styles.card}>
            <div className={styles.cardHeader}>
              <div className={styles.optHeaderLeft}>
                <Wind size={14} color="#fc97b7" />
                <span className={styles.cardTitle}>{t(locale, 'returnRate')}</span>
              </div>
              <div className={styles.optHeaderRight}>
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '2px' }}>
                  <div className={styles.optSliderValue}>{returnRate.toFixed(1)} <span style={{ opacity: 0.5 }}>%</span></div>
                  <div style={{ fontSize: '11px', opacity: 0.7 }}>
                    {useFocus
                      ? `${t(locale, 'focus')}: ${formatNumber(currentFocusCost, localeCode, 1)}`
                      : `${t(locale, 'focus')}: 0`}
                  </div>
                </div>
              </div>
            </div>

            <div className={styles.focusToggleCenter}>
              <button
                className={clsx(styles.focusBtn, returnRateMode === 'city' && styles.focusBtnActive)}
                onClick={() => setReturnRateMode('city')}
              >{t(locale, 'cityWithoutFocus')}</button>
              <button
                className={clsx(styles.focusBtn, returnRateMode === 'cityFocus' && styles.focusBtnActive)}
                onClick={() => setReturnRateMode('cityFocus')}
              >{t(locale, 'cityWithFocus')}</button>
              <button
                className={clsx(styles.focusBtn, returnRateMode === 'hideout' && styles.focusBtnActive)}
                onClick={() => setReturnRateMode('hideout')}
              >HIDEOUT</button>
            </div>

            {returnRateMode === 'hideout' && (
              <div className={styles.hideoutPanel}>
                <div className={styles.hideoutRow}>
                  <span className={styles.optLabel}>QUALITY</span>
                  <div className={styles.hideoutPills}>
                    {HIDEOUT_QUALITIES.map((quality) => (
                      <button
                        key={quality}
                        className={clsx(styles.miniPill, hideoutQuality === quality && styles.miniPillActive)}
                        onClick={() => setHideoutQuality(quality)}
                      >
                        Q{quality}
                      </button>
                    ))}
                  </div>
                </div>
                <div className={styles.hideoutRow}>
                  <span className={styles.optLabel}>POWER</span>
                  <div className={styles.hideoutPills}>
                    {HIDEOUT_POWERS.map((power) => (
                      <button
                        key={power}
                        className={clsx(styles.miniPill, hideoutPower === power && styles.miniPillActive)}
                        onClick={() => setHideoutPower(power)}
                      >
                        {power}
                      </button>
                    ))}
                  </div>
                </div>
                <div className={styles.hideoutRow}>
                  <span className={styles.optLabel}>{t(locale, 'focus')}</span>
                  <button
                    className={clsx(styles.miniPill, hideoutFocus && styles.miniPillActive)}
                    onClick={() => setHideoutFocus(prev => !prev)}
                  >
                    {hideoutFocus ? t(locale, 'on') : t(locale, 'off')}
                  </button>
                </div>
              </div>
            )}

            <div className={styles.dailyBonusRow}>
              <span className={styles.optLabel}>DAILY BONUS</span>
              <div className={styles.hideoutPills}>
                {DAILY_BONUSES.map((bonus) => (
                  <button
                    key={bonus}
                    className={clsx(styles.miniPill, dailyBonus === bonus && styles.miniPillActive)}
                    onClick={() => setDailyBonus(bonus)}
                  >
                    {bonus === 0 ? 'NONE' : `+${bonus}%`}
                  </button>
                ))}
              </div>
            </div>

            <div className={styles.sliderContainer}>
              <input
                type="range"
                className={styles.slider}
                min={24.8}
                max={62}
                step={0.1}
                value={returnRate}
                onChange={(e) => {
                  setReturnRate(parseFloat(e.target.value));
                  setReturnRateMode('hideout');
                }}
              />
              <div className={styles.sliderLabels}>
                <span>1%</span>
                <span>20%</span>
                <span>40%</span>
                <span>62%</span>
              </div>
            </div>

            {currentSpecBonus && (
              <div style={{ marginTop: '0.9rem', fontSize: '11px', opacity: 0.75 }}>
                {locale === 'es'
                  ? `Spec general: ${currentSpecBonus.generalLevel} · spec subrama total: ${currentSpecBonus.sharedItemLevels} · eficiencia total de foco: ${formatNumber(currentSpecBonus.totalFocusEfficiency, localeCode)}`
                  : `General spec: ${currentSpecBonus.generalLevel} · branch spec total: ${currentSpecBonus.sharedItemLevels} · total focus efficiency: ${formatNumber(currentSpecBonus.totalFocusEfficiency, localeCode)}`}
              </div>
            )}
          </div>

          {/* ── Section: Mejores para Craftear ── */}
          <div className={styles.optCard}>
            <div className={styles.optHeader}>
              <div className={styles.optHeaderLeft}>
                <Trophy size={14} />
                <span className={styles.optTitle}>{t(locale, 'bestToCraft')}: {activeSubcategory ? getSubcategoryName(activeSubcategory, locale).toUpperCase() : ''}</span>
              </div>
              <div className={styles.optHeaderRight}>
                <div className={styles.optBadge}>T{tier}.{enchant} · {blackMarket ? 'BLACK MARKET' : 'ROYAL'}</div>
                <button className={styles.refreshCraftListBtn} onClick={() => void fetchData()} disabled={candidatePricesLoading}>
                  <RefreshCw size={13} className={candidatePricesLoading ? styles.refreshSpinning : undefined} />
                  {locale === 'es' ? 'ACTUALIZAR PRECIOS' : 'REFRESH PRICES'}
                </button>
              </div>
            </div>
            <div className={styles.optBody}>
              {bestCrafts.length > 0 ? (
                <>
                  <div className={styles.craftListSummary}>
                    <span>{locale === 'es' ? `${bestCrafts.length} objetos · ${tier}.${enchant} · calidad normal` : `${bestCrafts.length} items · ${tier}.${enchant} · normal quality`}</span>
                    <span className={styles.craftListProfitCount}>{locale === 'es' ? `${profitableCraftCount} rentables` : `${profitableCraftCount} profitable`}</span>
                  </div>
                  <div className={styles.craftTableScroll}>
                    <table className={styles.craftTable}>
                      <thead><tr>
                        <th>{locale === 'es' ? 'OBJETO' : 'ITEM'}</th>
                        <th>{locale === 'es' ? 'VENTA EST.' : 'EST. SALE'}</th>
                        <th>{locale === 'es' ? 'COSTO CRAFT' : 'CRAFT COST'}</th>
                        <th>{locale === 'es' ? 'BENEFICIO NETO' : 'NET PROFIT'}</th>
                        <th>{locale === 'es' ? 'MARGEN' : 'MARGIN'}</th>
                      </tr></thead>
                      <tbody>{bestCrafts.map((row, index) => {
                        const hasResult = row.hasPrice && row.hasCost;
                        return (
                          <tr key={row.item.id} className={styles.craftTableRow} onClick={() => { commitFocusedInput(); setSelectedItem(row.item); }}>
                            <td><div className={styles.craftItemCell}>
                              <span className={styles.craftRank}>{String(index + 1).padStart(2, '0')}</span>
                              <img src={getItemImageUrl(row.item.id)} className={styles.craftItemImg} alt="" onError={(e) => { e.currentTarget.src = '/placeholder.png'; }} />
                              <div><div className={styles.craftItemName}>{getItemName(row.item, locale)}</div>
                                <div className={styles.craftCellMeta}>{row.hasPrice ? <><span>{row.city ? `${row.city} · ` : ''}</span><PriceAge timestamp={row.updatedAt} locale={locale} prefix="API" /></> : (locale === 'es' ? 'Sin cotización' : 'No quote')}</div>
                              </div>
                            </div></td>
                            <td className={row.hasPrice ? '' : styles.craftNoData}>{row.hasPrice ? `${formatNumber(row.salePrice, localeCode)} S` : '—'}</td>
                            <td className={row.hasCost ? '' : styles.craftNoData}>{row.hasCost ? `${formatNumber(row.investment, localeCode)} S` : '—'}</td>
                            <td className={!hasResult ? styles.craftNoData : row.profit >= 0 ? styles.craftPositive : styles.craftNegative}>{hasResult ? `${row.profit > 0 ? '+' : ''}${formatNumber(row.profit, localeCode)} S` : '—'}</td>
                            <td className={!hasResult ? styles.craftNoData : row.margin >= 0 ? styles.craftPositive : styles.craftNegative}>{hasResult ? `${formatNumber(row.margin, localeCode, 1)}%` : '—'}</td>
                          </tr>
                        );
                      })}</tbody>
                    </table>
                  </div>
                </>
              ) : (
                <div className={styles.emptyStateContainer}>
                  <Filter size={32} className={styles.emptyIcon} />
                  <div className={styles.emptyText}>{locale === 'es' ? 'No hay objetos en esta subcategoría para el tier elegido.' : 'No items in this subcategory for the selected tier.'}</div>
                </div>
              )}
            </div>
          </div>

          {/* ── Section: Eficiencia por Foco ── */}
          <div className={styles.optCard}>
            <div className={styles.optHeader}>
              <div className={styles.optHeaderLeft}>
                <Target size={14} />
                <span className={styles.optTitle}>{t(locale, 'focusEfficiency')}: {getTreeItemName(selectedTreeItem, locale).toUpperCase()}</span>
              </div>
              <div className={styles.optHeaderRight}>
                  <button 
                    className={styles.btnRecalcular} 
                    onClick={() => fetchData()}
                  >
                    {t(locale, 'recalculate')}
                  </button>
                  <div className={styles.optBadge} style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                    {t(locale, 'silverPerFocus')} <ChevronDown size={10} />
                  </div>
              </div>
            </div>

            {/* Slider Tasa de Retorno */}
            <div className={styles.optSliderRow}>
              <span className={styles.optLabel}>{t(locale, 'returnRate')}</span>
              <input 
                type="range" 
                min="20" 
                max="60" 
                step="0.1" 
                value={efficiencyRr}
                onChange={(e) => setEfficiencyRr(parseFloat(e.target.value))}
                className={styles.slider} 
              />
              <div className={styles.optSliderValue}>{efficiencyRr.toFixed(1)} <span style={{ opacity: 0.5 }}>%</span></div>
            </div>
            
            <div className={styles.optBody}>
              {efficiencyAnalysis.length > 0 ? (
                <div className={styles.resList}>
                  {efficiencyAnalysis.map((res, i) => (
                    <div
                      key={res.item.id}
                      className={styles.resRow}
                      onClick={() => {
                        commitFocusedInput();
                        setSelectedItem(res.item);
                      }}
                    >
                      <div className={styles.resInfo}>
                        <img 
                          src={getItemImageUrl(res.item.id)} 
                          className={styles.resImg} 
                          alt="" 
                          onError={(e) => { e.currentTarget.src = "/placeholder.png"; }}
                        />
                        <div className={styles.resNameContainer}>
                          <span className={styles.resName}>{getItemName(res.item, locale)}</span>
                          <span className={styles.resRank}>{t(locale, 'rank', { value: i + 1 })}</span>
                        </div>
                      </div>
                      <div className={styles.resStats}>
                        <span className={styles.resEffVal}>{formatNumber(res.efficiency, localeCode, 1)} <span style={{ opacity: 0.5, fontSize: '10px' }}>{t(locale, 'silverPerFocus')}</span></span>
                        <span className={styles.resDeltaBadge}>+{formatNumber(res.profitDelta, localeCode)} {locale === 'es' ? 'EXTRA' : 'EXTRA'}</span>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className={styles.emptyStateContainer}>
                  <Zap size={32} className={styles.emptyIcon} />
                  <div className={styles.emptyText}>{t(locale, 'noProfitableCombinations')}</div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* ── Right Panel ── */}
        <div className={styles.rightPanel}>
          <div className={clsx(styles.statCard, currentCardState)}>
            {/* Image Section (Top) */}
            <div className={styles.itemImgHeader}>
              <img
                src={getItemImageUrl(selectedItem.id)}
                alt={getTreeItemName(selectedTreeItem, locale)}
                className={styles.itemImg}
                onError={(e) => { e.currentTarget.src = "/placeholder.png"; }}
              />
            </div>

            {/* Stats Section (Bottom) */}
            <div className={styles.statLabel}>{t(locale, 'investment')}</div>
            <div
              key={Math.round(investment)}
              className={clsx(styles.statValue, styles.cyan, styles.statAnimate)}
            >
              {formatVal(animInvestment)}
            </div>

            <div className={styles.statDivider} />
            
            <div className={styles.statLabel}>{t(locale, 'netProfit')}</div>
            <div
              key={`p${Math.round(profit)}`}
              className={clsx(styles.statValue, isProfitable ? styles.green : styles.red, styles.statAnimate)}
            >
              {formatVal(animProfit, true)}
            </div>

            <div className={styles.statDivider} />
            
            <div className={styles.statLabel}>{t(locale, 'profitMargin')}</div>
            <div
              key={`m${Math.round(margin * 10)}`}
              className={clsx(styles.statValue, styles.statSmall, isProfitable ? styles.green : styles.red, styles.statAnimate)}
            >
              {formatNumber(animMargin, localeCode, 1)}%
            </div>

            {/* Progress Bar (Full Width Bottom) */}
            <div className={styles.marginBar}>
              <div
                className={clsx(styles.marginFill, isProfitable ? styles.marginGreen : styles.marginRed)}
                style={{ width: `${Math.min(Math.abs(animMargin), 100)}%` }}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
      {showAddModal && (
        <AddCraftModal
          onClose={() => setShowAddModal(false)}
          initialTreeItem={selectedTreeItem}
          initialTier={tier}
          initialEnchant={enchant}
          initialSalePrice={sellPrice}
          initialMaterialsSnapshot={currentMats}
          initialMaterialPricesSnapshot={currentMats.reduce<Record<string, number>>((acc, mat) => {
            const overrides = selectedItem ? itemOverrides[selectedItem.id] || {} : {};
            acc[mat.id] = resolvePrice(mat.id, resources, artifactPrices, overrides, allMarketPrices);
            return acc;
          }, {})}
          onAdded={handlePlannerItemAdded}
        />
      )}
    </>
  );
}
