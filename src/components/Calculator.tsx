'use client';

import { useState, useCallback, useEffect, useRef, useMemo, memo } from 'react';
import { useDebounce } from 'use-debounce';
import { useApp, type MarketPriceMetadata } from '@/lib/AppContext';
import { TIERS, ENCHANTS, CITIES, SERVERS, getItemImageUrl, CATEGORIES, normalizeId } from '@/lib/items';
import type { AlbionItem, Server } from '@/lib/items';
import { calculateAverageSoldPerDay, fetchPrices, fetchHistoryPrices, fetchItemMaterials, formatPriceAge, getRefiningBonusCity, getPriceFreshness, parseMarketTimestamp } from '@/lib/api';
import PriceAge from './PriceAge';
import { calculateCrafting, calculateMarketCraftingComparison, isArtifactLikeMaterial, resolvePrice, getResourceField } from '@/lib/calcEngine';
import { makeMarketPriceKey, type MarketDestination, type ScopedMarketQuote, type ScopedMarketQuotes } from '@/lib/marketPriceKeys';
import { getAdjustedFocusCost, getExpectedSalePriceEstimate, getExpectedSalePriceFromQualities, type QualityPriceMap } from '@/lib/craftingSpecs';
import { getFallbackRecipe, type FallbackMaterial } from '@/lib/fallbacks';
import { getConfiguredReturnRate, HIDEOUT_POWERS, HIDEOUT_QUALITIES, type ReturnRateMode } from '@/lib/returnRates';
import { GAME_CONSTANTS, getMarketplaceTaxRate } from '@/lib/gameConstants';
import { getDisplayLocale, getItemName, getMaterialName, getServerName, getSubcategoryName, getTreeItemName, t } from '@/lib/i18n';
import { Trophy, Filter, Target, Zap, ChevronDown, Wind, Search, X, RefreshCw, Plus, Check, Clock3, ArrowLeftRight } from 'lucide-react';
import styles from './Calculator.module.css';
import clsx from 'clsx';
import AddCraftModal from './AddCraftModal';
import { formatNumber } from '@/lib/numberFormat';
import StyledSelect from './StyledSelect';

// --- Formatting Helpers ---
const formatMarketStatNumber = formatNumber;

function formatShortAge(timestamp: string, locale: 'es' | 'en', now: number) {
  const formatted = formatMarketQuoteAge(timestamp, locale, now);
  if (formatted === 'Sin datos' || formatted === 'No data') return '—';
  return locale === 'es' ? formatted.replace(/^hace\s+/, '') : formatted.replace(/\s+ago$/, '');
}

function getCraftAgeClass(timestamp: string, now: number) {
  const parsed = parseMarketTimestamp(timestamp);
  if (parsed === null) return styles.craftAgeMissing;
  return now - parsed <= 24 * 60 * 60 * 1000 ? styles.craftAgeRecent : styles.craftAgeOld;
}

function PriceRefreshIndicator({ quoteUpdatedAt, lastCheckedAt, intervalMs, locale }: { quoteUpdatedAt?: string; lastCheckedAt: number | null; intervalMs: number; locale: 'es' | 'en' }) {
  const [now, setNow] = useState(0);

  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const checkElapsedMs = lastCheckedAt === null ? 0 : Math.max(0, now - lastCheckedAt);
  const remainingSeconds = Math.max(0, Math.ceil((intervalMs - checkElapsedMs) / 1000));
  const countdown = `${String(Math.floor(remainingSeconds / 60)).padStart(2, '0')}:${String(remainingSeconds % 60).padStart(2, '0')}`;
  const quoteAge = formatPriceAge(quoteUpdatedAt, locale);

  return (
    <div className={styles.priceRefreshIndicator} role="status" aria-live="off">
      <span className={styles.priceRefreshUpdated}>
        {locale === 'es' ? `Dato API: ${quoteAge}` : `API quote: ${quoteAge}`}
      </span>
      <span className={styles.priceRefreshCountdown}>
        <Clock3 size={11} aria-hidden="true" />
        {lastCheckedAt === null
          ? (locale === 'es' ? 'Esperando consulta' : 'Waiting for check')
          : (locale === 'es' ? `Consulta en ${countdown}` : `Check in ${countdown}`)}
      </span>
    </div>
  );
}

// Precision helpers — DISPLAY ONLY, never used inside calculations
const round2 = (n: number) => Number(n.toFixed(2));

function getPriceInputSeparators(localeCode: string) {
  void localeCode;
  return { group: ',', decimal: '.' };
}

function parsePriceInput(text: string, localeCode: string, preferGrouping = false) {
  void localeCode;
  void preferGrouping;
  const cleaned = text.replace(/[^\d.,]/g, '');
  const lastComma = cleaned.lastIndexOf(',');
  const lastDot = cleaned.lastIndexOf('.');
  let decimalSeparator = '';

  if (lastComma >= 0 && lastDot >= 0) {
    decimalSeparator = lastComma > lastDot ? ',' : '.';
  } else {
    const onlySeparator = lastComma >= 0 ? ',' : lastDot >= 0 ? '.' : '';
    if (onlySeparator === '.') decimalSeparator = '.';
  }

  const decimalIndex = decimalSeparator ? cleaned.lastIndexOf(decimalSeparator) : -1;
  const integerText = (decimalIndex >= 0 ? cleaned.slice(0, decimalIndex) : cleaned).replace(/\D/g, '');
  const fractionText = decimalIndex >= 0 ? cleaned.slice(decimalIndex + 1).replace(/\D/g, '') : '';
  const numberText = `${integerText || '0'}${decimalIndex >= 0 ? `.${fractionText}` : ''}`;

  return {
    value: Number(numberText) || 0,
    integerText,
    fractionText,
    hasDecimal: decimalIndex >= 0,
  };
}

function formatPriceInputText(text: string, localeCode: string, preferGrouping = false) {
  const { group, decimal } = getPriceInputSeparators(localeCode);
  const parsed = parsePriceInput(text, localeCode, preferGrouping);
  const integer = parsed.integerText.replace(/\B(?=(\d{3})+(?!\d))/g, group);
  return `${integer}${parsed.hasDecimal ? `${decimal}${parsed.fractionText}` : ''}`;
}

function formatPriceInputValue(value: number, localeCode: string) {
  void localeCode;
  return formatNumber(value, { maximumFractionDigits: 20 });
}

function getItemTierLabel(itemId: string) {
  const match = itemId.match(/^T(\d+)_/i);
  if (!match) return '';
  // Albion Data recipe IDs encode enchanted resources as _LEVELn while the
  // calculator's own IDs use @n. Both identify the same material enchantment.
  const enchant = Number(itemId.match(/(?:@|_LEVEL)(\d+)$/i)?.[1] ?? 0);
  return `T${match[1]}.${enchant}`;
}

interface BestCraftRow {
  item: AlbionItem;
  mostProfitableMarket: 'royal' | 'blackMarket' | null;
  marketBars: Record<string, { price: number; updatedAt: string }>;
  materialsUpdatedAt: string;
  salePrice: number;
  investment: number;
  profit: number;
  margin: number;
  hasPrice: boolean;
  hasCost: boolean;
  missingMaterials: string[];
  estimatedWithPartialQualities: boolean;
  freshness: ReturnType<typeof getPriceFreshness>;
  recommendable: boolean;
  city: string;
  updatedAt: string;
  soldPerDay: number | null;
  soldPerDayDays: number;
  soldPerDayCity: string;
}

interface CandidateMarketQuote {
  price: number;
  qualityPrices: QualityPriceMap;
  city: string;
  updatedAt: string;
  marketBars: Record<string, { price: number; updatedAt: string }>;
  royalQualityPrices: QualityPriceMap;
  blackMarketQualityPrices: QualityPriceMap;
  royalCity: string;
  royalUpdatedAt: string;
  blackMarketCity: string;
  blackMarketUpdatedAt: string;
  soldPerDayByLocation: Record<string, { average: number | null; days: number }>;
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
const HISTORY_CITIES = ['Lymhurst', 'Fort Sterling', 'Martlock', 'Caerleon', 'Bridgewatch'];
const BLACK_MARKET_LOCATION = 'Black Market';
const MAX_MARKET_QUOTE_AGE_MS = 40 * 24 * 60 * 60 * 1000;
const AUTO_PRICE_REFRESH_MS = 4 * 60 * 1000;
const MARKET_LOCATION_OPTIONS = [
  { city: 'Thetford', code: 'TH' },
  { city: 'Fort Sterling', code: 'FS' },
  { city: 'Lymhurst', code: 'LY' },
  { city: 'Bridgewatch', code: 'BW' },
  { city: 'Martlock', code: 'MA' },
  { city: 'Caerleon', code: 'CA' },
  { city: 'Brecilien', code: 'BR' },
  { city: BLACK_MARKET_LOCATION, code: 'BM' },
];

type PriceResult = {
  value: number;
  city: string;
  updatedAt?: string;
  side?: 'sell' | 'buy' | 'history';
  sellUpdatedAt?: string;
  buyUpdatedAt?: string;
  source?: string;
  region?: Server;
};

function pickLowestSellPrice(rows: Awaited<ReturnType<typeof fetchPrices>>): PriceResult | null {
  return rows.reduce<PriceResult | null>((best, row) => {
    const candidate = row.sell_price_min || 0;
    if (candidate <= 0) return best;
    if (!best || candidate < best.value) {
      return { value: candidate, city: row.city, updatedAt: row.sell_price_min_date, side: 'sell', sellUpdatedAt: row.sell_price_min_date, buyUpdatedAt: row.buy_price_max_date, source: row.source, region: row.region };
    }
    return best;
  }, null);
}

function pickHighestBuyPrice(rows: Awaited<ReturnType<typeof fetchPrices>>): PriceResult | null {
  return rows.reduce<PriceResult | null>((best, row) => {
    const candidate = row.buy_price_max || 0;
    if (candidate <= 0) return best;
    if (!best || candidate > best.value) {
      return { value: candidate, city: row.city, updatedAt: row.buy_price_max_date, side: 'buy', sellUpdatedAt: row.sell_price_min_date, buyUpdatedAt: row.buy_price_max_date, source: row.source, region: row.region };
    }
    return best;
  }, null);
}

function asPriceResult(quote?: ScopedMarketQuote): PriceResult | undefined {
  return quote ? {
    value: quote.value,
    city: quote.city,
    updatedAt: quote.updatedAt,
    side: quote.side,
    source: quote.source,
    region: quote.server,
  } : undefined;
}

function getStoredItemQuotes(quotes: ScopedMarketQuotes, server: Server, itemId: string) {
  const cityQuotes = CITIES.reduce<Record<string, PriceResult>>((result, city) => {
    const key = makeMarketPriceKey(server, 'royal', city, 1, itemId);
    const stored = quotes[key];
    const quote = stored && isMarketQuoteWithinWindow(stored.updatedAt) ? asPriceResult(stored) : undefined;
    if (quote) result[city] = quote;
    return result;
  }, {});
  const royal = Object.values(cityQuotes).reduce<PriceResult | undefined>((best, quote) => (
    !best || quote.value < best.value ? quote : best
  ), undefined);
  const storedBlackMarket = quotes[makeMarketPriceKey(server, 'blackMarket', BLACK_MARKET_LOCATION, 1, itemId)];
  const blackMarket = storedBlackMarket && isMarketQuoteWithinWindow(storedBlackMarket.updatedAt)
    ? asPriceResult(storedBlackMarket)
    : undefined;
  return { royal, cityQuotes, blackMarket };
}

function buildStoredCandidateQuote(quotes: ScopedMarketQuotes, server: Server, itemId: string, blackMarket: boolean): CandidateMarketQuote {
  const royalQualityPrices: QualityPriceMap = {};
  const blackMarketQualityPrices: QualityPriceMap = {};
  const marketBars: CandidateMarketQuote['marketBars'] = {};
  let royalQ1City = '';
  let royalQ1UpdatedAt = '';
  let blackMarketQ1UpdatedAt = '';

  for (const quality of [1, 2, 3, 4, 5] as const) {
    const royalCandidates = CITIES.flatMap((city) => {
      const stored = quotes[makeMarketPriceKey(server, 'royal', city, quality, itemId)];
      return stored && isMarketQuoteWithinWindow(stored.updatedAt) ? [stored] : [];
    });
    const lowestRoyal = royalCandidates.reduce<ScopedMarketQuote | undefined>((best, quote) => (
      !best || quote.value < best.value ? quote : best
    ), undefined);
    if (lowestRoyal) {
      royalQualityPrices[quality] = lowestRoyal.value;
      if (quality === 1) {
        royalQ1City = lowestRoyal.city;
        royalQ1UpdatedAt = lowestRoyal.updatedAt;
      }
    }

    const bm = quotes[makeMarketPriceKey(server, 'blackMarket', BLACK_MARKET_LOCATION, quality, itemId)];
    if (bm && isMarketQuoteWithinWindow(bm.updatedAt)) {
      blackMarketQualityPrices[quality] = bm.value;
      if (quality === 1) blackMarketQ1UpdatedAt = bm.updatedAt;
    }
  }

  for (const { city, code } of MARKET_LOCATION_OPTIONS) {
    const stored = quotes[makeMarketPriceKey(server, city === BLACK_MARKET_LOCATION ? 'blackMarket' : 'royal', city, 1, itemId)];
    if (stored && isMarketQuoteWithinWindow(stored.updatedAt)) marketBars[code] = { price: stored.value, updatedAt: stored.updatedAt };
  }

  const qualityPrices = blackMarket ? blackMarketQualityPrices : royalQualityPrices;
  return {
    price: qualityPrices[1] ?? 0,
    qualityPrices,
    city: blackMarket ? BLACK_MARKET_LOCATION : royalQ1City,
    updatedAt: blackMarket ? blackMarketQ1UpdatedAt : royalQ1UpdatedAt,
    marketBars,
    royalQualityPrices,
    blackMarketQualityPrices,
    royalCity: royalQ1City,
    royalUpdatedAt: royalQ1UpdatedAt,
    blackMarketCity: BLACK_MARKET_LOCATION,
    blackMarketUpdatedAt: blackMarketQ1UpdatedAt,
    soldPerDayByLocation: {},
  };
}

function isMarketQuoteWithinWindow(timestamp?: string) {
  const updatedAt = parseMarketTimestamp(timestamp);
  if (updatedAt === null) return false;
  const age = Date.now() - updatedAt;
  return age >= -5 * 60_000 && age <= MAX_MARKET_QUOTE_AGE_MS;
}

function formatMarketQuoteAge(timestamp: string | undefined, locale: 'es' | 'en', now: number) {
  const updatedAt = parseMarketTimestamp(timestamp);
  if (updatedAt === null || updatedAt > now + 5 * 60_000) return locale === 'es' ? 'Sin datos' : 'No data';
  const minutes = Math.max(0, Math.floor((now - updatedAt) / 60_000));
  if (minutes < 1) return locale === 'es' ? 'hace menos de 1 minuto' : 'less than 1 minute ago';
  if (minutes < 60) return locale === 'es' ? `hace ${minutes} min` : `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return locale === 'es' ? `hace ${hours} ${hours === 1 ? 'hora' : 'horas'}` : `${hours} ${hours === 1 ? 'hour' : 'hours'} ago`;
  const days = Math.floor(hours / 24);
  return locale === 'es' ? `hace ${days} ${days === 1 ? 'día' : 'días'}` : `${days} ${days === 1 ? 'day' : 'days'} ago`;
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
  localeCode: string;
  className?: string;
  style?: React.CSSProperties;
  ariaLabel?: string;
  onBlur?: () => void;
  autoFocus?: boolean;
  displayFormatter?: (value: number) => string;
}

// memo: prevents re-render when parent state (returnRate, tier, etc.) changes
// but this input's own `value` and `onChange` props are identical.
const FormattedInput = memo(function FormattedInput({ value, onChange, localeCode, className, style, ariaLabel, onBlur, autoFocus, displayFormatter }: FormattedInputProps) {
  const [isFocused, setIsFocused] = useState(false);
  const [localValue, setLocalValue] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  const handleFocus = () => {
    setIsFocused(true);
    setLocalValue(value === 0 ? '' : (displayFormatter?.(value) ?? formatPriceInputValue(value, localeCode)));
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const rawText = e.target.value;
    const caret = e.target.selectionStart ?? rawText.length;
    const digitsBeforeCaret = rawText.slice(0, caret).replace(/\D/g, '').length;
    const { group } = getPriceInputSeparators(localeCode);
    const preferGrouping = localValue.includes(group);
    const decimalBeforeCaret = /[.,]/.test(rawText.slice(0, caret))
      && parsePriceInput(rawText.slice(0, caret), localeCode, preferGrouping).hasDecimal;
    const formatted = formatPriceInputText(rawText, localeCode, preferGrouping);
    const parsed = parsePriceInput(rawText, localeCode, preferGrouping);

    setLocalValue(formatted);
    onChange(parsed.value);

    requestAnimationFrame(() => {
      const input = inputRef.current;
      if (!input) return;
      let nextCaret = 0;
      if (digitsBeforeCaret > 0) {
        let digitCount = 0;
        for (let index = 0; index < formatted.length; index += 1) {
          nextCaret = index + 1;
          if (/\d/.test(formatted[index])) digitCount += 1;
          if (digitCount >= digitsBeforeCaret) break;
        }
      }
      if (decimalBeforeCaret) {
        const decimalPosition = formatted.indexOf(getPriceInputSeparators(localeCode).decimal);
        if (decimalPosition >= 0) nextCaret = Math.max(nextCaret, decimalPosition + 1);
      }
      input.setSelectionRange(nextCaret, nextCaret);
    });
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    const pastedText = e.clipboardData.getData('text');
    const input = e.currentTarget;
    const start = input.selectionStart ?? localValue.length;
    const end = input.selectionEnd ?? start;
    const rawText = `${localValue.slice(0, start)}${pastedText}${localValue.slice(end)}`;
    const formatted = formatPriceInputText(rawText, localeCode);
    const parsed = parsePriceInput(rawText, localeCode);
    setLocalValue(formatted);
    onChange(parsed.value);
    requestAnimationFrame(() => inputRef.current?.setSelectionRange(formatted.length, formatted.length));
  };

  const handleBlur = () => {
    setIsFocused(false);
    setLocalValue(displayFormatter?.(value) ?? formatPriceInputValue(value, localeCode));
    onBlur?.();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.currentTarget.blur();
    }
  };

  return (
    <input
      type="text"
      inputMode="decimal"
      ref={inputRef}
      className={className}
      aria-label={ariaLabel}
      style={style}
      autoFocus={autoFocus}
      value={isFocused ? localValue : (displayFormatter?.(value) ?? formatPriceInputValue(value, localeCode))}
      onChange={handleChange}
      onPaste={handlePaste}
      onFocus={handleFocus}
      onBlur={handleBlur}
      onKeyDown={handleKeyDown}
    />
  );
});

function MarketPriceEditor({ value, onChange, ariaLabel }: { value: number; onChange: (value: number) => void; ariaLabel: string }) {
  const [editing, setEditing] = useState(false);

  if (editing) {
    return (
      <FormattedInput
        className={styles.marketPriceInput}
        value={value}
        localeCode="en-US"
        displayFormatter={formatMarketStatNumber}
        ariaLabel={ariaLabel}
        onChange={onChange}
        onBlur={() => setEditing(false)}
        autoFocus
      />
    );
  }

  return (
    <button type="button" className={styles.marketPriceInput} aria-label={ariaLabel} onClick={() => setEditing(true)}>
      {formatMarketStatNumber(value)}
    </button>
  );
}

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
  const [clockNow, setClockNow] = useState(0);

  useEffect(() => {
    const updateClock = () => setClockNow(Date.now());
    updateClock();
    const timer = setInterval(updateClock, 60_000);
    return () => clearInterval(timer);
  }, []);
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
    marketQuotes, setMarketQuotes,
    setResources, setArtifactPrices,
  } = useApp();
  const [sellPrice, setSellPrice] = useState<number>(0);
  const [selectedMarketCity, setSelectedMarketCity] = useState<string | null>(null);
  const [fetchedMarketQuotes, setFetchedMarketQuotes] = useState<Record<string, { royal?: PriceResult; cityQuotes?: Record<string, PriceResult>; blackMarket?: PriceResult }>>({});
  const [saved, setSaved] = useState(false);
  const [showAddModal, setShowAddModal] = useState(false);
  const [itemChoicesOpen, setItemChoicesOpen] = useState(false);
  const itemCardRef = useRef<HTMLDivElement>(null);
  const [priceLoading, setPriceLoading] = useState(false);
  const [lastPriceRefreshAt, setLastPriceRefreshAt] = useState<number | null>(null);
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
  const getManualPriceKey = useCallback((itemId: string, market: MarketDestination, city: string, quality = 1) => (
    makeMarketPriceKey(server, market, city, quality, itemId)
  ), [server]);
  const getManualMarketPrice = useCallback((itemId: string, market: MarketDestination, city: string, quality = 1) => (
    allManualSellPrices[getManualPriceKey(itemId, market, city, quality)]
  ), [allManualSellPrices, getManualPriceKey]);
  const setManualMarketPrice = useCallback((itemId: string, market: MarketDestination, city: string, price: number, quality = 1) => {
    if (!city) return;
    const key = getManualPriceKey(itemId, market, city, quality);
    setAllManualSellPrices((previous) => ({ ...previous, [key]: price }));
  }, [getManualPriceKey, setAllManualSellPrices]);
  const getFetchedItemQuotes = useCallback((itemId: string) => {
    const stored = getStoredItemQuotes(marketQuotes, server, itemId);
    const fetched = fetchedMarketQuotes[`${server}::${itemId}`];
    if (!fetched) return stored;
    const cityQuotes = { ...stored.cityQuotes, ...fetched.cityQuotes };
    const royal = Object.values(cityQuotes).reduce<PriceResult | undefined>((best, quote) => (
      !best || quote.value < best.value ? quote : best
    ), undefined);
    return {
      royal,
      cityQuotes,
      blackMarket: fetched.blackMarket ?? stored.blackMarket,
    };
  }, [fetchedMarketQuotes, marketQuotes, server]);

  useEffect(() => {
    if (!itemChoicesOpen) return;
    const closeOnOutsidePress = (event: PointerEvent) => {
      if (!itemCardRef.current?.contains(event.target as Node)) setItemChoicesOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setItemChoicesOpen(false);
    };
    document.addEventListener('pointerdown', closeOnOutsidePress);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsidePress);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [itemChoicesOpen]);

  const showPriceStatus = useCallback((message: string) => {
    if (priceStatusTimer.current) clearTimeout(priceStatusTimer.current);
    setPriceStatus(message);
    priceStatusTimer.current = setTimeout(() => {
      setPriceStatus('');
      priceStatusTimer.current = null;
    }, 3000);
  }, []);

  const showMarketRateLimitRetry = useCallback(() => {
    if (priceStatusTimer.current) clearTimeout(priceStatusTimer.current);
    priceStatusTimer.current = null;
    setPriceStatus(locale === 'es' ? 'Límite de consultas alcanzado, reintentando...' : 'Query limit reached, retrying...');
  }, [locale]);

  const applyMarketQuote = useCallback((quote: PriceResult | undefined, useBlackMarket: boolean, city?: string) => {
    setBlackMarket(useBlackMarket);
    if (!useBlackMarket) setSelectedMarketCity(city ?? null);
    setSellPrice(quote?.value ?? 0);
    if (!selectedItem) return;

    setAllManualSellPrices((previous) => {
      const market: MarketDestination = useBlackMarket ? 'blackMarket' : 'royal';
      const quoteCity = useBlackMarket ? BLACK_MARKET_LOCATION : (quote?.city ?? city ?? '');
      const key = quoteCity ? getManualPriceKey(selectedItem.id, market, quoteCity) : '';
      if (!key || !(key in previous)) return previous;
      const next = { ...previous };
      delete next[key];
      return next;
    });
  }, [getManualPriceKey, selectedItem, setAllManualSellPrices, setBlackMarket]);


  // Dynamic Materials State
  const [currentMats, setCurrentMats] = useState<FallbackMaterial[]>([]);

  const refreshCurrentItemMarketPrices = useCallback(async () => {
    if (!selectedItem) return;
    const requestId = ++manualPriceRequestId.current;
    setPriceLoading(true);

    try {
      const materialIds = Array.from(new Set(currentMats.map((material) => material.id)));
      const materialLocations = Array.from(new Set([
        ...CITIES,
        ...materialIds.map(getRefiningBonusCity).filter((city): city is string => Boolean(city)),
      ]));
      const [itemPrices, materialPrices] = await Promise.all([
        fetchPrices([selectedItem.id], server, [...CITIES, BLACK_MARKET_LOCATION], showMarketRateLimitRetry),
        fetchPrices(materialIds, server, materialLocations, showMarketRateLimitRetry),
      ]);
      if (requestId !== manualPriceRequestId.current) return;
      const artifactIdsWithoutSellOrder = materialIds.filter((id) => (
        isArtifactLikeMaterial(id)
        && !materialPrices.some((row) => row.item_id === id && row.quality === 1 && row.sell_price_min > 0)
      ));
      const artifactHistory = artifactIdsWithoutSellOrder.length > 0
        ? await fetchHistoryPrices(artifactIdsWithoutSellOrder, server, CITIES, 24, 30, showMarketRateLimitRetry).catch(() => [])
        : [];
      if (requestId !== manualPriceRequestId.current) return;

      const itemRoyalRows = itemPrices.filter((row) => row.item_id === selectedItem.id
        && row.quality === 1
        && row.city !== BLACK_MARKET_LOCATION
        && isMarketQuoteWithinWindow(row.sell_price_min_date));
      const currentRoyalPrice = pickLowestSellPrice(itemRoyalRows);
      const cityQuotes = MARKET_LOCATION_OPTIONS
        .filter(({ city }) => city !== BLACK_MARKET_LOCATION)
        .reduce<Record<string, PriceResult>>((quotes, { city }) => {
          const quote = pickLowestSellPrice(itemRoyalRows.filter((row) => row.city === city));
          if (quote) quotes[city] = quote;
          return quotes;
        }, {});
      const missingRoyalCities = MARKET_LOCATION_OPTIONS
        .filter(({ city }) => city !== BLACK_MARKET_LOCATION && !cityQuotes[city])
        .map(({ city }) => city);
      if (missingRoyalCities.length > 0) {
        const cityHistory = await fetchHistoryPrices([selectedItem.id], server, missingRoyalCities, 24, 40, showMarketRateLimitRetry).catch(() => []);
        if (requestId !== manualPriceRequestId.current) return;
        for (const city of missingRoyalCities) {
          const highestHistoryQuote = cityHistory
            .filter((entry) => entry.item_id === selectedItem.id && entry.location === city && entry.quality === 1)
            .flatMap((entry) => entry.data ?? [])
            .filter((point) => point.avg_price > 0 && isMarketQuoteWithinWindow(point.timestamp))
            .sort((a, b) => b.avg_price - a.avg_price || new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())[0];
          if (highestHistoryQuote) {
            cityQuotes[city] = {
              value: highestHistoryQuote.avg_price,
              city,
              updatedAt: highestHistoryQuote.timestamp,
              side: 'history',
              source: GAME_CONSTANTS.marketData.sourceName,
              region: server,
            };
          }
        }
      }
      const royalPrice = currentRoyalPrice ?? Object.values(cityQuotes).reduce<PriceResult | null>((lowest, quote) => (
        !lowest || quote.value < lowest.value ? quote : lowest
      ), null);
      let blackMarketPrice = pickHighestBuyPrice(
        itemPrices.filter((row) => row.item_id === selectedItem.id
          && row.quality === 1
          && row.city === BLACK_MARKET_LOCATION
          && isMarketQuoteWithinWindow(row.buy_price_max_date))
      );

      if (!blackMarketPrice) {
        const history = await fetchHistoryPrices([selectedItem.id], server, [BLACK_MARKET_LOCATION], 24, 40, showMarketRateLimitRetry);
        if (requestId !== manualPriceRequestId.current) return;
        const points = history
          .filter((entry) => entry.item_id === selectedItem.id && entry.quality === 1)
          .flatMap((entry) => (entry.data ?? []).map((point) => ({
            value: point.avg_price,
            city: entry.location,
            updatedAt: point.timestamp,
            side: 'history' as const,
          })))
          .filter((point) => point.value > 0 && isMarketQuoteWithinWindow(point.updatedAt))
          .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
        if (points.length > 0) blackMarketPrice = points[0];
      }

      const scopedItemQuotes: ScopedMarketQuotes = {};
      for (const row of itemPrices) {
        if (row.item_id !== selectedItem.id || row.quality < 1 || row.quality > 5) continue;
        if (row.city === BLACK_MARKET_LOCATION && row.buy_price_max > 0 && isMarketQuoteWithinWindow(row.buy_price_max_date)) {
          const quote: ScopedMarketQuote = {
            server, market: 'blackMarket', city: BLACK_MARKET_LOCATION, quality: row.quality,
            itemId: selectedItem.id, value: row.buy_price_max, updatedAt: row.buy_price_max_date, side: 'buy',
            source: GAME_CONSTANTS.marketData.sourceName,
          };
          scopedItemQuotes[makeMarketPriceKey(server, 'blackMarket', BLACK_MARKET_LOCATION, row.quality, selectedItem.id)] = quote;
        } else if (row.city !== BLACK_MARKET_LOCATION && CITIES.includes(row.city) && row.sell_price_min > 0 && isMarketQuoteWithinWindow(row.sell_price_min_date)) {
          const quote: ScopedMarketQuote = {
            server, market: 'royal', city: row.city, quality: row.quality,
            itemId: selectedItem.id, value: row.sell_price_min, updatedAt: row.sell_price_min_date, side: 'sell',
            source: GAME_CONSTANTS.marketData.sourceName,
          };
          scopedItemQuotes[makeMarketPriceKey(server, 'royal', row.city, row.quality, selectedItem.id)] = quote;
        }
      }
      for (const [city, quote] of Object.entries(cityQuotes)) {
        if (quote.side !== 'history') continue;
        const snapshot: ScopedMarketQuote = {
          server, market: 'royal', city, quality: 1, itemId: selectedItem.id,
          value: quote.value, updatedAt: quote.updatedAt ?? '', side: 'history', source: quote.source,
        };
        scopedItemQuotes[makeMarketPriceKey(server, 'royal', city, 1, selectedItem.id)] = snapshot;
      }
      if (blackMarketPrice?.side === 'history' && blackMarketPrice.updatedAt) {
        const snapshot: ScopedMarketQuote = {
          server, market: 'blackMarket', city: BLACK_MARKET_LOCATION, quality: 1, itemId: selectedItem.id,
          value: blackMarketPrice.value, updatedAt: blackMarketPrice.updatedAt, side: 'history', source: blackMarketPrice.source,
        };
        scopedItemQuotes[makeMarketPriceKey(server, 'blackMarket', BLACK_MARKET_LOCATION, 1, selectedItem.id)] = snapshot;
      }
      if (Object.keys(scopedItemQuotes).length > 0) setMarketQuotes((previous) => ({ ...previous, ...scopedItemQuotes }));

      const nextMarketPrices: Record<string, number> = {};
      const nextMetadata: Record<string, MarketPriceMetadata> = {};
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
        nextMetadata[id] = { city: result.city, updatedAt: result.updatedAt ?? '', side: 'sell', sellUpdatedAt: result.sellUpdatedAt, buyUpdatedAt: result.buyUpdatedAt, source: result.source ?? GAME_CONSTANTS.marketData.sourceName, region: result.region ?? server };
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

      const selectedPrice = blackMarket
        ? blackMarketPrice
        : (selectedMarketCity ? cityQuotes[selectedMarketCity] : royalPrice);
      setFetchedMarketQuotes((previous) => ({
        ...previous,
        [`${server}::${selectedItem.id}`]: { royal: royalPrice ?? undefined, cityQuotes, blackMarket: blackMarketPrice ?? undefined },
      }));
      if (selectedPrice) {
        const selectedMarket: MarketDestination = blackMarket ? 'blackMarket' : 'royal';
        const selectedCity = blackMarket ? BLACK_MARKET_LOCATION : (selectedMarketCity ?? selectedPrice.city);
        setSellPrice(getManualMarketPrice(selectedItem.id, selectedMarket, selectedCity) ?? selectedPrice.value);
      } else {
        // Never leave the opposite market's quote in the sale field.
        const activeCity = blackMarket ? BLACK_MARKET_LOCATION : (selectedMarketCity ?? royalPrice?.city ?? '');
        if (getManualMarketPrice(selectedItem.id, blackMarket ? 'blackMarket' : 'royal', activeCity) === undefined) setSellPrice(0);
      }

      const royalSummary = royalPrice
        ? `Royal ${formatNumber(royalPrice.value)} · ${royalPrice.city} · API ${formatPriceAge(royalPrice.updatedAt, locale)}`
        : (locale === 'es' ? 'Royal sin datos' : 'Royal unavailable');
      const blackMarketSummary = blackMarketPrice
        ? `BM ${formatNumber(blackMarketPrice.value)} · ${blackMarketPrice.city} · API ${formatPriceAge(blackMarketPrice.updatedAt, locale)}`
        : (locale === 'es' ? 'BM sin datos' : 'BM unavailable');
      const appliedSummary = selectedPrice
        ? (locale === 'es' ? `Aplicado: ${blackMarket ? 'BM' : 'Royal'} · ${selectedPrice.city}` : `Applied: ${blackMarket ? 'BM' : 'Royal'} · ${selectedPrice.city}`)
        : (locale === 'es' ? 'No se encontró precio para el mercado seleccionado' : 'No price found for the selected market');
      setLastPriceRefreshAt(Date.now());
      showPriceStatus(`${royalSummary} | ${blackMarketSummary} | ${appliedSummary} | ${locale === 'es' ? 'Materiales actualizados' : 'Materials updated'}: ${materialCount}/${materialIds.length}`);
    } catch (error) {
      if (requestId !== manualPriceRequestId.current) return;
      console.error('Failed to refresh current item prices', error);
      showPriceStatus(locale === 'es' ? 'No se pudieron consultar los precios de la API.' : 'Could not fetch API prices.');
    } finally {
      if (requestId === manualPriceRequestId.current) setPriceLoading(false);
    }
  }, [
    selectedItem, currentMats, server, blackMarket, selectedMarketCity, locale, localeCode,
    allManualSellPrices, getManualMarketPrice, selectedItem?.id, setAllManualSellPrices, setAllMarketPrices, setResources,
    setMarketPriceMetadata, setArtifactPrices,
    setMarketQuotes,
    showPriceStatus,
    showMarketRateLimitRetry,
  ]);

  const refreshCurrentItemMarketPricesRef = useRef(refreshCurrentItemMarketPrices);
  useEffect(() => {
    refreshCurrentItemMarketPricesRef.current = refreshCurrentItemMarketPrices;
  }, [refreshCurrentItemMarketPrices]);

  useEffect(() => {
    if (!selectedItem) return;
    void refreshCurrentItemMarketPricesRef.current();
    const interval = setInterval(() => {
      void refreshCurrentItemMarketPricesRef.current();
    }, AUTO_PRICE_REFRESH_MS);
    return () => clearInterval(interval);
  }, [selectedItem, server, currentMats]);

  useEffect(() => {
    setLastPriceRefreshAt(null);
  }, [selectedItem?.id, server]);

  useEffect(() => () => {
    if (priceStatusTimer.current) clearTimeout(priceStatusTimer.current);
  }, []);

  useEffect(() => {
    if (!selectedItem) return;
    const quote = getFetchedItemQuotes(selectedItem.id);
    const selectedQuote = blackMarket
      ? quote?.blackMarket
      : (selectedMarketCity ? quote?.cityQuotes?.[selectedMarketCity] : quote?.royal);
    const activeCity = blackMarket ? BLACK_MARKET_LOCATION : (selectedMarketCity ?? quote?.royal?.city ?? '');
    const manualPrice = getManualMarketPrice(selectedItem.id, blackMarket ? 'blackMarket' : 'royal', activeCity);
    if (typeof manualPrice === 'number') {
      setSellPrice(manualPrice);
      return;
    }
    if (quote && !selectedQuote) {
      setSellPrice(0);
      return;
    }
    if (!selectedQuote) return;
    setSellPrice(selectedQuote.value);
  }, [blackMarket, selectedItem, selectedMarketCity, getFetchedItemQuotes, getManualMarketPrice]);

  useEffect(() => {
    setSelectedMarketCity(null);
  }, [selectedItem?.id]);

  const handleMaterialPriceChange = useCallback((matId: string, val: number) => {
    // A calculator edit is a local override for this craft, not a database write.
    // Explicitly refreshing the database clears matching overrides afterward.
    if (selectedItem) {
      setItemOverrides(prev => ({
        ...prev,
        [selectedItem.id]: {
          ...(prev[selectedItem.id] || {}),
          [matId]: val
        }
      }));
    }
  }, [setItemOverrides, selectedItem]);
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
        fetchPrices(marketLookupIds, server, [...CITIES, BLACK_MARKET_LOCATION], showMarketRateLimitRetry),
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
          extraMarketData = await fetchPrices(missingIds, server, [...CITIES, BLACK_MARKET_LOCATION], showMarketRateLimitRetry);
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
        ? await fetchHistoryPrices(artifactIdsWithoutSellOrder, server, CITIES, 24, 30, showMarketRateLimitRetry).catch(() => [])
        : [];

      const candidateHistory = candidateItemIds.length > 0
        ? await fetchHistoryPrices(candidateItemIds, server, [...CITIES, BLACK_MARKET_LOCATION], 24, 7, showMarketRateLimitRetry).catch(() => [])
        : [];
      if (requestId !== candidateFetchRequestId.current) return;
      const candidateQuotes: Record<string, CandidateMarketQuote> = {};
      const scopedCandidateQuotes: ScopedMarketQuotes = {};
      for (const item of candidateItems) {
        const royalQualityPrices: QualityPriceMap = {};
        const blackMarketQualityPrices: QualityPriceMap = {};
        const marketBars = Object.fromEntries(MARKET_LOCATION_OPTIONS.flatMap(({ city, code }) => {
          const locationRows = mergedMarketData.filter((row) => {
            if (row.item_id !== item.id || row.quality !== 1 || row.city !== city) return false;
            const price = city === BLACK_MARKET_LOCATION ? row.buy_price_max : row.sell_price_min;
            const timestamp = city === BLACK_MARKET_LOCATION ? row.buy_price_max_date : row.sell_price_min_date;
            return price > 0 && isMarketQuoteWithinWindow(timestamp);
          });
          const priceRow = city === BLACK_MARKET_LOCATION
            ? locationRows.reduce<(typeof locationRows)[number] | null>((best, row) => row.buy_price_max > (best?.buy_price_max ?? 0) ? row : best, null)
            : locationRows.reduce<(typeof locationRows)[number] | null>((best, row) => row.sell_price_min > 0 && (!best || row.sell_price_min < best.sell_price_min) ? row : best, null);
          const price = city === BLACK_MARKET_LOCATION ? (priceRow?.buy_price_max ?? 0) : (priceRow?.sell_price_min ?? 0);
          const updatedAt = city === BLACK_MARKET_LOCATION ? (priceRow?.buy_price_max_date ?? '') : (priceRow?.sell_price_min_date ?? '');
          return price > 0 ? [[code, { price, updatedAt }]] : [];
        }));
        let royalQ1City = '';
        let royalQ1UpdatedAt = '';
        let blackMarketQ1UpdatedAt = '';
        const itemHistory = candidateHistory.filter((entry) => entry.item_id === item.id);
        for (const quality of [1, 2, 3, 4, 5] as const) {
          const rows = mergedMarketData.filter((row) => row.item_id === item.id && row.quality === quality);
          for (const row of rows) {
            if (row.city === BLACK_MARKET_LOCATION && row.buy_price_max > 0 && isMarketQuoteWithinWindow(row.buy_price_max_date)) {
              const stored: ScopedMarketQuote = {
                server, market: 'blackMarket', city: BLACK_MARKET_LOCATION, quality, itemId: item.id,
                value: row.buy_price_max, updatedAt: row.buy_price_max_date, side: 'buy', source: GAME_CONSTANTS.marketData.sourceName,
              };
              scopedCandidateQuotes[makeMarketPriceKey(server, 'blackMarket', BLACK_MARKET_LOCATION, quality, item.id)] = stored;
            } else if (row.city !== BLACK_MARKET_LOCATION && CITIES.includes(row.city) && row.sell_price_min > 0 && isMarketQuoteWithinWindow(row.sell_price_min_date)) {
              const stored: ScopedMarketQuote = {
                server, market: 'royal', city: row.city, quality, itemId: item.id,
                value: row.sell_price_min, updatedAt: row.sell_price_min_date, side: 'sell', source: GAME_CONSTANTS.marketData.sourceName,
              };
              scopedCandidateQuotes[makeMarketPriceKey(server, 'royal', row.city, quality, item.id)] = stored;
            }
          }
          const sellOrder = rows
            .filter((row) => row.city !== BLACK_MARKET_LOCATION && row.sell_price_min > 0 && isMarketQuoteWithinWindow(row.sell_price_min_date))
            .sort((a, b) => a.sell_price_min - b.sell_price_min)[0];
          if (sellOrder) {
            royalQualityPrices[quality] = sellOrder.sell_price_min;
            if (quality === 1) {
              royalQ1City = sellOrder.city;
              royalQ1UpdatedAt = sellOrder.sell_price_min_date;
            }
          }

          const buyOrder = rows
            .filter((row) => row.city === BLACK_MARKET_LOCATION && row.buy_price_max > 0 && isMarketQuoteWithinWindow(row.buy_price_max_date))
            .sort((a, b) => b.buy_price_max - a.buy_price_max)[0];
          if (buyOrder) {
            blackMarketQualityPrices[quality] = buyOrder.buy_price_max;
            if (quality === 1) blackMarketQ1UpdatedAt = buyOrder.buy_price_max_date;
          } else {
            const historyPoint = itemHistory
              .filter((entry) => entry.quality === quality && entry.location === BLACK_MARKET_LOCATION)
              .flatMap((entry) => entry.data ?? [])
              .filter((point) => point.avg_price > 0 && isMarketQuoteWithinWindow(point.timestamp))
              .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())[0];
            if (historyPoint) {
              blackMarketQualityPrices[quality] = historyPoint.avg_price;
              if (quality === 1) blackMarketQ1UpdatedAt = historyPoint.timestamp;
              const stored: ScopedMarketQuote = {
                server, market: 'blackMarket', city: BLACK_MARKET_LOCATION, quality, itemId: item.id,
                value: historyPoint.avg_price, updatedAt: historyPoint.timestamp, side: 'history', source: GAME_CONSTANTS.marketData.sourceName,
              };
              scopedCandidateQuotes[makeMarketPriceKey(server, 'blackMarket', BLACK_MARKET_LOCATION, quality, item.id)] = stored;
            }
          }
        }

        const qualityPrices = blackMarket ? blackMarketQualityPrices : royalQualityPrices;
        const cheapestRoyalBar = Object.entries(marketBars)
          .filter(([code]) => code !== 'BM')
          .sort(([, a], [, b]) => a.price - b.price)[0];
        const royalCity = MARKET_LOCATION_OPTIONS.find(({ code }) => code === cheapestRoyalBar?.[0])?.city ?? royalQ1City;
        const historyLocations = Array.from(new Set(itemHistory.map((entry) => entry.location)));
        const soldPerDayByLocation = Object.fromEntries(historyLocations.map((location) => [
          location,
          calculateAverageSoldPerDay(itemHistory, location, 1),
        ]));
        candidateQuotes[item.id] = {
          price: qualityPrices[1] ?? 0,
          qualityPrices,
          city: blackMarket ? BLACK_MARKET_LOCATION : royalQ1City,
          updatedAt: blackMarket ? blackMarketQ1UpdatedAt : royalQ1UpdatedAt,
          marketBars,
          royalQualityPrices,
          blackMarketQualityPrices,
          royalCity,
          royalUpdatedAt: cheapestRoyalBar?.[1].updatedAt ?? royalQ1UpdatedAt,
          blackMarketCity: BLACK_MARKET_LOCATION,
          blackMarketUpdatedAt: blackMarketQ1UpdatedAt,
          soldPerDayByLocation,
        };
      }
      setCandidatePriceSet({ key: activeCandidateKey, quotes: candidateQuotes });
      if (Object.keys(scopedCandidateQuotes).length > 0) setMarketQuotes((previous) => ({ ...previous, ...scopedCandidateQuotes }));

      if (mergedMarketData.length > 0) {
        const itemIds = Array.from(new Set(mergedMarketData.map((row) => row.item_id)));
        const marketMap: Record<string, number> = {};
        const artifactMarketMap: Record<string, number> = {};
        const qualityMarketMap: Record<string, QualityPriceMap> = {};
        const nextMetadata: Record<string, MarketPriceMetadata> = {};
        const candidateIdSet = new Set(candidateItemIds);
        for (const itemId of itemIds) {
          if (candidateIdSet.has(itemId)) continue;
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
              nextMetadata[itemId] = { city: selected.city, updatedAt: selected.sell_price_min_date, side: 'sell', sellUpdatedAt: selected.sell_price_min_date, buyUpdatedAt: selected.buy_price_max_date, source: GAME_CONSTANTS.marketData.sourceName, region: server };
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
  }, [selectedItem, selectedTreeItem, activeSubcategory, server, tier, enchant, blackMarket, activeCandidateKey, setMarketPriceMetadata, setArtifactPrices, setAllMarketPrices, setAllMarketQualityPrices, setMarketQuotes, showMarketRateLimitRetry]);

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
    const cachedCandidate = candidatePriceSet.key === activeCandidateKey ? candidatePriceSet.quotes[selectedItem.id] : undefined;
    if (cachedCandidate && Object.values(cachedCandidate.qualityPrices).some((price) => price > 0)) {
      return getExpectedSalePriceFromQualities(selectedItem, specs, cachedCandidate.qualityPrices);
    }
    const market: MarketDestination = blackMarket ? 'blackMarket' : 'royal';
    const qualityPrices: QualityPriceMap = {};
    for (const quality of [1, 2, 3, 4, 5] as const) {
      const candidates = blackMarket
        ? [marketQuotes[makeMarketPriceKey(server, market, BLACK_MARKET_LOCATION, quality, selectedItem.id)]].filter((quote): quote is ScopedMarketQuote => Boolean(quote))
        : (selectedMarketCity
          ? [marketQuotes[makeMarketPriceKey(server, market, selectedMarketCity, quality, selectedItem.id)]].filter((quote): quote is ScopedMarketQuote => Boolean(quote))
          : CITIES.map((city) => marketQuotes[makeMarketPriceKey(server, market, city, quality, selectedItem.id)]).filter((quote): quote is ScopedMarketQuote => Boolean(quote)));
      if (candidates.length > 0) qualityPrices[quality] = blackMarket
        ? candidates[0].value
        : Math.min(...candidates.map((quote) => quote.value));
    }
    return getExpectedSalePriceFromQualities(
      selectedItem,
      specs,
      qualityPrices,
    );
  }, [selectedItem, specs, marketQuotes, server, blackMarket, selectedMarketCity, candidatePriceSet, activeCandidateKey]);

  useEffect(() => {
    if (!selectedItem) return;

    const quote = getFetchedItemQuotes(selectedItem.id);
    const selectedQuote = blackMarket
      ? quote?.blackMarket
      : (selectedMarketCity ? quote?.cityQuotes?.[selectedMarketCity] : quote?.royal);
    const activeCity = blackMarket ? BLACK_MARKET_LOCATION : (selectedMarketCity ?? quote?.royal?.city ?? '');
    const persisted = getManualMarketPrice(selectedItem.id, blackMarket ? 'blackMarket' : 'royal', activeCity);
    if (typeof persisted === 'number') {
      setSellPrice(persisted);
      return;
    }
    if (quote && !selectedQuote) {
      setSellPrice(0);
      return;
    }

    if (quote && selectedQuote) {
      setSellPrice(selectedQuote.value);
      return;
    }

    // Keep the API-derived expected sale price visible after selecting a craft.
    setSellPrice(effectiveMarketSellPrice);
  }, [selectedItem?.id, getManualMarketPrice, effectiveMarketSellPrice, blackMarket, selectedMarketCity, getFetchedItemQuotes]);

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
      taxRate:        usePremium ? GAME_CONSTANTS.marketplace.premiumSaleTaxPct : GAME_CONSTANTS.marketplace.nonPremiumSaleTaxPct,
      saleExecution:  blackMarket ? 'instant' : 'sellOrder',
      listingFeeRate: GAME_CONSTANTS.marketplace.listingSetupFeePct,
    });

    return { 
      investment:       calc.inversion, 
      profit:           calc.gananciaNeta, 
      margin:           calc.margenGanancia,
      totalCost:        calc.rawTotalCost, 
      returnValue:      calc.returnValue, 
      resultsTax:       calc.taxAmount 
    };
  }, [selectedItem, currentMats, resources, artifactPrices, itemOverrides, sellPrice, returnRate, usePremium, blackMarket]);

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
    const executionTax = getMarketplaceTaxRate(usePremium, blackMarket ? 'instant' : 'sellOrder');
    const netRevenue = salePrice - salePrice * (executionTax / 100);
    return netRevenue - inversion > 0;
  }, [blackMarket, usePremium]);

  const bestCrafts: BestCraftRow[] = useMemo(() => {
    if (!selectedItem || !selectedTreeItem || !activeSubcategory) return [];

    const hasCurrentCandidateSet = candidatePriceSet.key === activeCandidateKey;
    const activeQuotes = hasCurrentCandidateSet ? candidatePriceSet.quotes : {};
    return activeSubcategory.items
      .map((treeItem) => treeItem.tiers[tier]?.[enchant])
      .filter((item): item is AlbionItem => Boolean(item))
      .map((item) => {
        const storedQuote = buildStoredCandidateQuote(marketQuotes, server, item.id, blackMarket);
        const fetchedQuote = activeQuotes[item.id];
        const quote: CandidateMarketQuote = fetchedQuote ? {
          ...storedQuote,
          ...fetchedQuote,
          royalQualityPrices: { ...storedQuote.royalQualityPrices, ...fetchedQuote.royalQualityPrices },
          blackMarketQualityPrices: { ...storedQuote.blackMarketQualityPrices, ...fetchedQuote.blackMarketQualityPrices },
          marketBars: { ...storedQuote.marketBars, ...fetchedQuote.marketBars },
          royalCity: fetchedQuote.royalCity || storedQuote.royalCity,
          royalUpdatedAt: fetchedQuote.royalUpdatedAt || storedQuote.royalUpdatedAt,
          blackMarketUpdatedAt: fetchedQuote.blackMarketUpdatedAt || storedQuote.blackMarketUpdatedAt,
        } : storedQuote;
        const siblingMats = getFallbackRecipe(item.id);
        const overrides = itemOverrides[item.id] || {};
        const currentResult = calculateCrafting({
          materials: siblingMats,
          resources,
          artifactPrices,
          priceOverrides: overrides,
          marketPrices: allMarketPrices,
          salePrice: 0,
          returnRate: Number(debouncedReturnRate),
          taxRate: Number(tax),
        });
        const hasCost = currentResult.isComplete;
        const royalCity = selectedMarketCity ?? quote.royalCity;
        const manualRoyalPrice = royalCity
          ? getManualMarketPrice(item.id, 'royal', royalCity)
          : undefined;
        const manualBlackMarketPrice = getManualMarketPrice(item.id, 'blackMarket', BLACK_MARKET_LOCATION);
        const royalEstimate = getExpectedSalePriceEstimate(item, specs, quote.royalQualityPrices);
        const blackMarketEstimate = getExpectedSalePriceEstimate(item, specs, quote.blackMarketQualityPrices);
        const royalQuotePrice = royalEstimate.price;
        const blackMarketQuotePrice = blackMarketEstimate.price;
        const royalComparisonPrice = manualRoyalPrice ?? (royalQuotePrice > 0 ? royalQuotePrice : null);
        const blackMarketComparisonPrice = manualBlackMarketPrice ?? (blackMarketQuotePrice > 0 ? blackMarketQuotePrice : null);
        const comparison = calculateMarketCraftingComparison({
          materials: siblingMats,
          resources,
          artifactPrices,
          priceOverrides: overrides,
          marketPrices: allMarketPrices,
          returnRate: Number(debouncedReturnRate),
          royalSalePrice: royalComparisonPrice,
          blackMarketSalePrice: blackMarketComparisonPrice,
          premium: usePremium,
        });
        const hasPrice = comparison.winner !== null;
        const mostProfitableMarket = hasCost ? comparison.winner : null;
        const winningMarketEstimate = comparison.winner === 'blackMarket' ? blackMarketEstimate : royalEstimate;
        const winningManualPrice = comparison.winner === 'blackMarket' ? manualBlackMarketPrice : manualRoyalPrice;
        const winningResult = comparison.winner === 'blackMarket' ? comparison.blackMarket : comparison.royal;
        const winningSalePrice = comparison.winner === 'blackMarket' ? blackMarketComparisonPrice : royalComparisonPrice;
        const winningUpdatedAt = mostProfitableMarket === 'blackMarket'
          ? quote.blackMarketUpdatedAt
          : quote.royalUpdatedAt;
        const winningCity = mostProfitableMarket === 'blackMarket'
          ? quote.blackMarketCity
          : (selectedMarketCity ?? quote.royalCity);
        const soldPerDayCity = winningCity;
        const soldPerDayForLocation = quote.soldPerDayByLocation[soldPerDayCity] ?? { average: null, days: 0 };
        const result = winningResult ?? currentResult;
        const updatedAt = winningUpdatedAt;
        const freshness = getPriceFreshness(updatedAt);
        const recommendable = hasPrice && freshness !== 'stale' && freshness !== 'missing';
        const materialUpdatedAt = siblingMats
          .map((material) => marketPriceMetadata[normalizeId(material.id)]?.updatedAt ?? '')
          .filter((timestamp) => parseMarketTimestamp(timestamp) !== null)
          .sort((a, b) => (parseMarketTimestamp(a) ?? Infinity) - (parseMarketTimestamp(b) ?? Infinity))[0] ?? '';
        return {
          item,
          mostProfitableMarket,
          marketBars: quote.marketBars,
          materialsUpdatedAt: materialUpdatedAt,
          salePrice: hasPrice && winningSalePrice !== null ? winningSalePrice : 0,
          investment: result.inversion,
          profit: hasPrice && hasCost ? result.gananciaNeta : 0,
          margin: hasPrice && hasCost ? result.margenGanancia : 0,
          hasPrice,
          hasCost,
          missingMaterials: currentResult.missingMaterials,
          estimatedWithPartialQualities: hasPrice && winningManualPrice === undefined && winningMarketEstimate.isPartial,
          freshness,
          recommendable,
          city: winningCity,
          updatedAt,
          soldPerDay: soldPerDayForLocation.average,
          soldPerDayDays: soldPerDayForLocation.days,
          soldPerDayCity,
        };
      })
      .sort((a, b) => {
        const aComparable = a.hasPrice && a.hasCost && a.recommendable;
        const bComparable = b.hasPrice && b.hasCost && b.recommendable;
        if (aComparable !== bComparable) return aComparable ? -1 : 1;
        return b.profit - a.profit || b.margin - a.margin;
      });
  }, [selectedItem, selectedTreeItem, activeSubcategory, resources, artifactPrices, itemOverrides, debouncedReturnRate, tier, enchant, allMarketPrices, marketQuotes, server, blackMarket, selectedMarketCity, getManualMarketPrice, usePremium, tax, specs, candidatePriceSet, activeCandidateKey]);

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
        const itemQuotes = buildStoredCandidateQuote(marketQuotes, server, item.id, blackMarket);
        const itemMarket: MarketDestination = blackMarket ? 'blackMarket' : 'royal';
        const itemCity = blackMarket ? BLACK_MARKET_LOCATION : (selectedMarketCity ?? itemQuotes.royalCity);
        const itemPrice = getManualMarketPrice(item.id, itemMarket, itemCity)
          ?? getExpectedSalePriceFromQualities(
            item,
            specs,
            blackMarket ? itemQuotes.blackMarketQualityPrices : itemQuotes.royalQualityPrices,
          );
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
          taxRate:    usePremium ? GAME_CONSTANTS.marketplace.premiumSaleTaxPct : GAME_CONSTANTS.marketplace.nonPremiumSaleTaxPct,
          saleExecution: blackMarket ? 'instant' : 'sellOrder',
          listingFeeRate: GAME_CONSTANTS.marketplace.listingSetupFeePct,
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
          taxRate:    usePremium ? GAME_CONSTANTS.marketplace.premiumSaleTaxPct : GAME_CONSTANTS.marketplace.nonPremiumSaleTaxPct,
          saleExecution: blackMarket ? 'instant' : 'sellOrder',
          listingFeeRate: GAME_CONSTANTS.marketplace.listingSetupFeePct,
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
  }, [selectedItem, resources, artifactPrices, itemOverrides, debouncedEfficiencyRr, useFocus, tier, enchant, allMarketPrices, marketQuotes, server, blackMarket, selectedMarketCity, getManualMarketPrice, usePremium, specs]);

  const { investment, profit, margin } = results;
  const isProfitable = profit > 0;
  const activeSubcategoryLabel = activeSubcategory ? getSubcategoryName(activeSubcategory, locale) : '';

  // Real-time animation hooks
  const animInvestment = useAnimatedNumber(investment);
  const animProfit = useAnimatedNumber(profit);
  const animMargin = useAnimatedNumber(margin);

  // Format Helpers
  const formatVal = (val: number, isProfit = false) => {
    const clean = round2(val);
    const absStr = formatNumber(Math.abs(clean));
    if (isProfit && clean > 0) return `+${absStr}`;
    if (clean < 0) return `-${absStr}`;
    return absStr;
  };

  if (!selectedItem || !selectedTreeItem) {
    return null;
  }

  const currentCardState = profit > 0 ? styles.cardProfit : profit < 0 ? styles.cardLoss : '';
  const profitableCraftCount = bestCrafts.filter((row) => row.hasPrice && row.hasCost && row.recommendable && row.profit > 0).length;
  const staleProfitableCraftCount = bestCrafts.filter((row) => row.hasPrice && row.hasCost && row.freshness === 'stale' && row.profit > 0).length;
  const staleCraftCount = bestCrafts.filter((row) => row.hasPrice && !row.recommendable).length;
  return (
    <>
    <div className={styles.wrapper}>
      {/* ── Top Bar ── */}
      <div className={styles.topBar}>
        <div className={styles.topRight}>
          <StyledSelect
            className={styles.serverSelect}
            ariaLabel={locale === 'es' ? 'Servidor' : 'Server'}
            value={server}
            options={SERVERS.map((s) => ({ value: s.id, label: getServerName(s.id, locale) }))}
            onChange={(value) => {
              commitFocusedInput();
              setServer(value as Server);
            }}
          />
          <button 
            className={clsx(styles.addPlanBtn, saved && styles.addPlanSaved, 'btn-sakura')}
            aria-label={saved ? `✓ ${t(locale, 'added')}` : `+ ${t(locale, 'addToPlanner')}`}
            title={saved ? t(locale, 'added') : t(locale, 'addToPlanner')}
            onClick={() => {
              commitFocusedInput();
              setShowAddModal(true);
            }}
          >
            {saved ? <Check size={14} /> : <Plus size={14} />}
            <span className={styles.actionLabel}>{saved ? t(locale, 'added') : t(locale, 'addToPlanner')}</span>
          </button>
          <button
            type="button"
            className={styles.priceBtn}
            aria-label={priceLoading ? (locale === 'es' ? 'Actualizando precios' : 'Updating prices') : (locale === 'es' ? 'Actualizar precios' : 'Update prices')}
            title={priceLoading ? (locale === 'es' ? 'Actualizando precios' : 'Updating prices') : (locale === 'es' ? 'Actualizar precios' : 'Update prices')}
            disabled={priceLoading}
            onClick={() => {
              commitFocusedInput();
              void refreshCurrentItemMarketPrices();
            }}
          >
            {priceLoading ? <RefreshCw size={14} className={styles.refreshSpinning} /> : <Search size={14} />}
            <span className={styles.actionLabel}>{priceLoading ? (locale === 'es' ? 'ACTUALIZANDO PRECIOS…' : 'UPDATING PRICES…') : (locale === 'es' ? 'ACTUALIZAR PRECIOS' : 'UPDATE PRICES')}</span>
          </button>
          <PriceRefreshIndicator
            quoteUpdatedAt={selectedItem
              ? (blackMarket
                ? getFetchedItemQuotes(selectedItem.id)?.blackMarket?.updatedAt
                : (selectedMarketCity
                  ? getFetchedItemQuotes(selectedItem.id)?.cityQuotes?.[selectedMarketCity]?.updatedAt
                  : getFetchedItemQuotes(selectedItem.id)?.royal?.updatedAt))
              : undefined}
            lastCheckedAt={lastPriceRefreshAt}
            intervalMs={AUTO_PRICE_REFRESH_MS}
            locale={locale}
          />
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
                          <div className={styles.materialLabelRow}>
                            <div className={styles.materialIdentity}>
                              <img
                                className={styles.materialImage}
                                src={getItemImageUrl(mat.id)}
                                alt=""
                                loading="lazy"
                                width={64} height={64} onError={(event) => { event.currentTarget.style.visibility = 'hidden'; }}
                              />
                              <div className={styles.materialNameGroup}>
                                <span className={styles.materialName}>{getMaterialName(mat.id, locale)}</span>
                                <span className={styles.materialTierLabel}>{getItemTierLabel(mat.id)}</span>
                              </div>
                              <span className={matBadge}>×{mat.quantity}</span>
                            </div>
                            <span style={{ fontSize: '11px', color: '#fc97b7', fontWeight: 'bold' }}>
                              → {formatMarketStatNumber(totalPerMat)}
                            </span>
                          </div>
                        </div>
                        <FormattedInput
                          className={clsx(matInput, isOverridden && overrideYellow)}
                          value={unitPrice}
                          localeCode="en-US"
                          displayFormatter={formatMarketStatNumber}
                          onChange={(val) => handleMaterialPriceChange(mat.id, val)}
                        />
                        <div className={styles.priceAge}><PriceAge timestamp={priceMeta?.updatedAt} locale={locale} prefix="API" city={priceMeta?.city} /></div>
                      </div>
                    );
                  });
                })()}

                {selectedItem && (() => {
                  const quotes = getFetchedItemQuotes(selectedItem.id);
                  const locations = MARKET_LOCATION_OPTIONS.map(({ city, code }) => ({
                    city,
                    code,
                    quote: city === BLACK_MARKET_LOCATION ? quotes?.blackMarket : quotes?.cityQuotes?.[city],
                  }));
                  const maxValue = Math.max(0, ...locations.map(({ quote }) => quote?.value ?? 0));
                  const bestRoyal = quotes?.royal;
                  const selectedQuote = blackMarket
                    ? quotes?.blackMarket
                    : (selectedMarketCity ? quotes?.cityQuotes?.[selectedMarketCity] : bestRoyal);
                  const activeCity = selectedMarketCity ?? bestRoyal?.city ?? '';
                  const freshness = selectedQuote?.updatedAt ? parseMarketTimestamp(selectedQuote.updatedAt) : null;
                  const isFresh = freshness !== null && clockNow > 0 && clockNow - freshness <= 24 * 60 * 60 * 1000;
                  const bestRoyalCode = MARKET_LOCATION_OPTIONS.find((option) => option.city === bestRoyal?.city)?.code ?? '';

                  return (
                    <div className={styles.marketBoard}>
                      <div className={styles.marketHighlights}>
                        <div className={clsx(styles.marketHighlight, !blackMarket && styles.marketHighlightActive)}>
                          <button type="button" className={styles.marketHighlightTitle} onClick={() => applyMarketQuote(bestRoyal ?? undefined, false)}>
                            {locale === 'es' ? 'MÁS BARATO ROYAL' : 'LOWEST ROYAL SELL'}
                          </button>
                          <FormattedInput
                            className={styles.marketHighlightInput}
                            value={!blackMarket ? sellPrice : (bestRoyal?.value ?? 0)}
                            localeCode="en-US"
                            displayFormatter={formatMarketStatNumber}
                            ariaLabel={locale === 'es' ? 'Precio de venta Royal' : 'Royal sale price'}
                            onChange={(value) => {
                              setBlackMarket(false);
                              setSelectedMarketCity(bestRoyal?.city ?? null);
                              setSellPrice(value);
                              if (bestRoyal?.city) setManualMarketPrice(selectedItem.id, 'royal', bestRoyal.city, value);
                            }}
                          />
                          <small>{bestRoyal ? `${bestRoyal.city} · ${bestRoyalCode}` : (locale === 'es' ? 'Sin datos' : 'No data')}</small>
                        </div>
                        <div className={clsx(styles.marketHighlight, blackMarket && styles.marketHighlightActive)}>
                          <button type="button" className={styles.marketHighlightTitle} onClick={() => applyMarketQuote(quotes?.blackMarket, true)}>
                            {locale === 'es' ? 'MERCADO NEGRO · COMPRA MÁX.' : 'BLACK MARKET · MAX BUY'}
                          </button>
                          <FormattedInput
                            className={styles.marketHighlightInput}
                            value={blackMarket ? sellPrice : (quotes?.blackMarket?.value ?? 0)}
                            localeCode="en-US"
                            displayFormatter={formatMarketStatNumber}
                            ariaLabel={locale === 'es' ? 'Precio de venta Mercado Negro' : 'Black Market sale price'}
                            onChange={(value) => {
                              setBlackMarket(true);
                              setSellPrice(value);
                              setManualMarketPrice(selectedItem.id, 'blackMarket', BLACK_MARKET_LOCATION, value);
                            }}
                          />
                          <small>{quotes?.blackMarket ? (quotes.blackMarket.side === 'history' ? (locale === 'es' ? 'Historial' : 'History') : (locale === 'es' ? 'Orden de compra' : 'Buy order')) : (locale === 'es' ? 'Sin datos' : 'No data')}</small>
                        </div>
                      </div>
                      <div className={styles.marketTable}>
                        <div className={styles.marketBoardHeader}>
                          <div className={styles.marketCityHeadings} aria-label={locale === 'es' ? 'Ciudades' : 'Cities'}>
                            {locations.map(({ city, code }) => <span key={city}>{code}</span>)}
                          </div>
                          <span className={styles.marketColumnHeading}>{locale === 'es' ? 'Precio' : 'Price'}</span>
                          <span className={styles.marketColumnHeading}>{locale === 'es' ? 'Actualizado' : 'Updated'}</span>
                          <span aria-hidden="true" />
                        </div>
                        <div className={styles.marketBoardRow}>
                          <div className={styles.marketLocations}>
                        {locations.map(({ city, quote }) => {
                          const isBlackMarketLocation = city === BLACK_MARKET_LOCATION;
                          const isCheapestRoyal = !isBlackMarketLocation && Boolean(quote) && city === bestRoyal?.city;
                          const active = isBlackMarketLocation
                            ? blackMarket
                            : !blackMarket && activeCity === city;
                          const height = quote && maxValue > 0 ? Math.max(6, Math.round((quote.value / maxValue) * 34)) : 4;
                          return (
                            <button
                              key={city}
                              type="button"
                              className={clsx(styles.marketLocation, isCheapestRoyal && styles.marketLocationCheapest, isBlackMarketLocation && styles.marketLocationBlackMarket, active && styles.marketLocationActive, !quote && styles.marketLocationEmpty)}
                              aria-label={`${city}: ${quote ? `${formatMarketStatNumber(quote.value)} · ${formatMarketQuoteAge(quote.updatedAt, locale, clockNow)}` : (locale === 'es' ? 'sin datos' : 'no data')}`}
                              aria-pressed={active}
                              onClick={() => applyMarketQuote(quote, isBlackMarketLocation, city)}
                            >
                              <span className={styles.marketBarTrack}><span className={styles.marketBar} style={{ height }} /></span>
                              {quote && (
                                <span className={styles.marketLocationTooltip}>
                                  <strong>{city}</strong>
                                  <b>{formatMarketStatNumber(quote.value)}</b>
                                  <small>{formatMarketQuoteAge(quote.updatedAt, locale, clockNow)}</small>
                                  {quote.side === 'history' && <small>{locale === 'es' ? 'Promedio histórico' : 'Historical average'}</small>}
                                </span>
                              )}
                            </button>
                          );
                        })}
                          </div>
                          <div className={styles.marketPriceCell}>
                            <MarketPriceEditor
                              value={sellPrice}
                              ariaLabel={locale === 'es' ? 'Editar precio de venta' : 'Edit sale price'}
                              onChange={(value) => {
                                setSellPrice(value);
                                const activeMarket: MarketDestination = blackMarket ? 'blackMarket' : 'royal';
                                const activeQuoteCity = blackMarket ? BLACK_MARKET_LOCATION : (selectedQuote?.city ?? activeCity);
                                if (activeQuoteCity) setManualMarketPrice(selectedItem.id, activeMarket, activeQuoteCity, value);
                              }}
                            />
                            <span className={styles.marketPriceCity}>{selectedQuote?.city ?? (locale === 'es' ? 'Sin datos' : 'No data')}</span>
                          </div>
                          <div className={styles.marketUpdatedCell}>
                            <span>{selectedQuote ? formatMarketQuoteAge(selectedQuote.updatedAt, locale, clockNow) : (locale === 'es' ? 'Sin datos' : 'No data')}</span>
                            <span className={clsx(styles.marketFreshness, isFresh && styles.marketFreshnessActive)} aria-hidden="true">▲</span>
                          </div>
                          <button
                            type="button"
                            className={styles.marketCompareButton}
                            aria-label={locale === 'es' ? 'Cambiar mercado' : 'Switch market'}
                            title={locale === 'es' ? 'Cambiar mercado' : 'Switch market'}
                            onClick={() => blackMarket ? applyMarketQuote(bestRoyal ?? undefined, false) : applyMarketQuote(quotes?.blackMarket, true)}
                          >
                            <ArrowLeftRight size={15} strokeWidth={1.8} />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })()}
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
                            <div className={styles.materialLabelRow}>
                              <div className={styles.materialIdentity}>
                                <img
                                  className={styles.materialImage}
                                  src={getItemImageUrl(mat.id)}
                                  alt=""
                                  loading="lazy"
                                  width={64} height={64} onError={(event) => { event.currentTarget.style.visibility = 'hidden'; }}
                                />
                                <div className={styles.materialNameGroup}>
                                  <span className={styles.materialName} style={{ color: '#ffd700' }}>{getMaterialName(mat.id, locale)}</span>
                                  <span className={styles.materialTierLabel}>{getItemTierLabel(mat.id)}</span>
                                </div>
                                <span className={matBadge}>×{mat.quantity}</span>
                              </div>
                              <span style={{ fontSize: '11px', color: '#ffd700', fontWeight: 'bold' }}>
                              → {formatMarketStatNumber(totalPerMat)}
                              </span>
                            </div>
                          </div>
                          <FormattedInput
                            className={clsx(matInput, isOverridden && overrideYellow)}
                            value={unitPrice}
                          localeCode="en-US"
                          displayFormatter={formatMarketStatNumber}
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
              >{t(locale, 'taxWithPremium')} · {getMarketplaceTaxRate(true, blackMarket ? 'instant' : 'sellOrder')}%</button>
              <button
                className={clsx(styles.taxBtn, !usePremium && styles.taxActive)}
                onClick={() => {
                  setUsePremium(false);
                  setTax(10.5);
                }}
              >{t(locale, 'taxWithoutPremium')} · {getMarketplaceTaxRate(false, blackMarket ? 'instant' : 'sellOrder')}%</button>
            </div>
          </div>

          <div className={styles.card}>
            <div className={styles.cardHeader}>
              <div className={styles.optHeaderLeft}>
                <Wind size={14} color="#fc97b7" />
                <span className={styles.cardTitle}>{t(locale, 'returnRate')}</span>
              </div>
              <div className={styles.optHeaderRight}>
                <div className={styles.optSliderValue}>{formatNumber(returnRate, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} <span style={{ opacity: 0.5 }}>%</span></div>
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
                min={0}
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
                    <span className={styles.craftListCounts}>
                      <span className={styles.craftListProfitCount}>{locale === 'es' ? `${profitableCraftCount} rentables` : `${profitableCraftCount} profitable`}</span>
                      {staleProfitableCraftCount > 0 && <span className={styles.craftListStaleCount}>{locale === 'es' ? `${staleProfitableCraftCount} rentables con datos antiguos` : `${staleProfitableCraftCount} profitable with old data`}</span>}
                    </span>
                  </div>
                  <div className={styles.craftTableScroll}>
                    <table className={styles.craftTable}>
                      <thead><tr>
                        <th>{locale === 'es' ? 'OBJETO' : 'ITEM'}</th>
                        <th>{locale === 'es' ? 'BENEFICIO ↓' : 'PROFIT ↓'}</th>
                        <th>{locale === 'es' ? 'MATERIALES' : 'MATERIAL COST'}</th>
                        <th>{locale === 'es' ? 'MERCADO' : 'MARKET'}</th>
                        <th>{locale === 'es' ? 'SE VENDE POR' : 'SALE PRICE'}</th>
                        <th>Sold / day ↕</th>
                      </tr></thead>
                      <tbody>{bestCrafts.map((row) => {
                        const hasResult = row.hasPrice && row.hasCost;
                        const profitValue = row.profit > 0 ? `+${formatNumber(row.profit)}` : row.profit < 0 ? `−${formatNumber(Math.abs(row.profit))}` : formatNumber(row.profit);
                        const marginValue = row.margin > 0 ? `+${formatNumber(row.margin, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%` : row.margin < 0 ? `−${formatNumber(Math.abs(row.margin), { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%` : `${formatNumber(row.margin, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
                        return (
                          <tr key={row.item.id} className={styles.craftTableRow} onClick={() => { commitFocusedInput(); setSelectedItem(row.item); }}>
                            <td><div className={styles.craftItemCell}>
                              <img src={getItemImageUrl(row.item.id)} className={styles.craftItemImg} alt="" width={64} height={64} loading="lazy" onError={(e) => { e.currentTarget.src = '/placeholder.png'; }} />
                              <div><div className={styles.craftItemName}>{getItemName(row.item, locale)}</div>
                                <div className={styles.craftCellMeta}>
                                  <span className={styles.craftTierBadge}>T{tier}.{enchant}</span>
                                  <span>{row.city || '—'}</span>
                                </div>
                              </div>
                            </div></td>
                            <td data-label={locale === 'es' ? 'Beneficio' : 'Profit'} className={clsx(styles.craftProfitCell, !hasResult ? styles.craftNoData : row.profit >= 0 ? styles.craftPositive : styles.craftNegative)}>
                              <strong>{hasResult ? profitValue : '—'}</strong>
                              <small>{hasResult ? marginValue : '—'}</small>
                            </td>
                            <td data-label={locale === 'es' ? 'Materiales' : 'Materials'} className={clsx(styles.craftMaterialCell, !row.hasCost && styles.craftNoData)}>
                              <strong>{row.hasCost ? formatNumber(row.investment) : '—'}</strong>
                              <small className={getCraftAgeClass(row.materialsUpdatedAt, clockNow)}><span className={styles.craftAgeDot} />{formatShortAge(row.materialsUpdatedAt, locale, clockNow)}</small>
                              {row.missingMaterials.length > 0 && <small className={styles.craftMissingPrices}>
                                {locale === 'es' ? 'Faltan precios: ' : 'Missing prices: '}{row.missingMaterials.map((id) => getMaterialName(id, locale)).join(', ')}
                              </small>}
                            </td>
                            <td data-label={locale === 'es' ? 'Mercado' : 'Market'} className={styles.craftMarketCell}>
                              {row.hasPrice && row.hasCost && row.mostProfitableMarket && <span className={clsx(styles.craftMarketBadge, row.mostProfitableMarket === 'blackMarket' ? styles.craftMarketBlack : styles.craftMarketRoyal)}>{row.mostProfitableMarket === 'blackMarket' ? 'BM' : 'RY'}</span>}
                              {!row.hasPrice && '—'}
                            </td>
                            <td data-label={locale === 'es' ? 'Se vende por' : 'Sale price'} className={row.hasPrice ? styles.craftSaleCell : styles.craftNoData}>
                              <strong>{row.hasPrice ? formatNumber(row.salePrice) : '—'}</strong>
                              {row.estimatedWithPartialQualities && <small className={styles.craftPartialQualityEstimate}>
                                {locale === 'es' ? 'Estimado con calidades parciales' : 'Estimated from partial qualities'}
                              </small>}
                              <small className={getCraftAgeClass(row.updatedAt, clockNow)}>
                                <span className={styles.craftAgeDot} />
                                <span className={styles.craftAgeDotted} title={row.updatedAt || undefined}>{formatShortAge(row.updatedAt, locale, clockNow)}</span>
                              </small>
                            </td>
                            <td
                              data-label="Sold / day"
                              className={styles.craftPlainNumber}
                              title={row.soldPerDayDays > 0
                                ? (locale === 'es'
                                  ? `${row.soldPerDayCity}: promedio de ${row.soldPerDayDays} ${row.soldPerDayDays === 1 ? 'día' : 'días'} con datos`
                                  : `${row.soldPerDayCity}: average across ${row.soldPerDayDays} data ${row.soldPerDayDays === 1 ? 'day' : 'days'}`)
                                : (locale === 'es' ? `${row.soldPerDayCity || 'Ciudad desconocida'}: sin datos de historial` : `${row.soldPerDayCity || 'Unknown city'}: no history data`)}
                            >{row.soldPerDay === null ? '—' : formatMarketStatNumber(row.soldPerDay, { maximumFractionDigits: 1 })}</td>
                          </tr>
                        );
                      })}</tbody>
                    </table>
                  </div>
                  {staleCraftCount > 0 && <p className={styles.disclaimer}>{locale === 'es' ? `${staleCraftCount} cotizaciones son viejas o no tienen fecha; revisa su antigüedad antes de usar el beneficio como referencia.` : `${staleCraftCount} quotes are stale or undated; check their age before relying on the profit estimate.`}</p>}
                  <p className={styles.disclaimer}>{locale === 'es' ? 'Los máximos y mínimos de la API no garantizan liquidez ni que una orden se complete.' : 'API highs and lows do not guarantee liquidity or that an order will fill.'}</p>
                </>
              ) : (
                <div className={styles.emptyStateContainer}>
                  <Filter size={32} className={styles.emptyIcon} />
                  <div className={styles.emptyText}>{locale === 'es' ? 'No hay objetos en esta subcategoría para el tier elegido.' : 'No items in this subcategory for the selected tier.'}</div>
                </div>
              )}
            </div>
          </div>

        </div>

        {/* ── Right Panel ── */}
        <div className={styles.rightPanel}>
          <div className={styles.itemCardWrap} ref={itemCardRef}>
          <div
            className={clsx(styles.statCard, styles.statCardInteractive, currentCardState)}
            role="button"
            tabIndex={0}
            aria-haspopup="listbox"
            aria-expanded={itemChoicesOpen}
            aria-label={locale === 'es' ? `${getItemName(selectedItem, locale)}. Mostrar otros objetos de ${activeSubcategoryLabel}` : `${getItemName(selectedItem, locale)}. Show other ${activeSubcategoryLabel} items`}
            onClick={() => {
              commitFocusedInput();
              setItemChoicesOpen((open) => !open);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                setItemChoicesOpen((open) => !open);
              }
            }}
          >
            <div className={styles.itemImgHeader}>
              <img
                src={getItemImageUrl(selectedItem.id)}
                alt={getItemName(selectedItem, locale)}
                className={styles.itemImg}
                width={64} height={64} loading="lazy" onError={(e) => { e.currentTarget.src = "/placeholder.png"; }}
              />
              <div className={styles.itemTitle}>{getItemName(selectedItem, locale)}</div>
            </div>

            <div className={styles.statSummaryGrid}>
              <div className={styles.statMetric}>
                <div className={styles.statLabel}>{t(locale, 'investment')}</div>
                <div key={Math.round(investment)} className={clsx(styles.statValue, styles.cyan, styles.statAnimate)}>
                  {formatVal(animInvestment)}
                </div>
              </div>
              <div className={styles.statMetric}>
                <div className={styles.statLabel}>{t(locale, 'netProfit')}</div>
                <div key={`p${Math.round(profit)}`} className={clsx(styles.statValue, isProfitable ? styles.green : styles.red, styles.statAnimate)}>
                  {formatVal(animProfit, true)}
                </div>
              </div>
              <div className={styles.statMetric}>
                <div className={styles.statLabel}>{t(locale, 'profitMargin')}</div>
                <div key={`m${Math.round(margin * 10)}`} className={clsx(styles.statValue, styles.statSmall, isProfitable ? styles.green : styles.red, styles.statAnimate)}>
                  {formatNumber(animMargin, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%
                </div>
              </div>
            </div>

            <div className={styles.marginBar}>
              <div
                className={clsx(styles.marginFill, isProfitable ? styles.marginGreen : styles.marginRed)}
                style={{ transform: `scaleX(${Math.min(Math.abs(animMargin), 100) / 100})` }}
              />
            </div>
          </div>
          {itemChoicesOpen && activeSubcategory && (
            <div className={styles.itemChoices} role="listbox" aria-label={getSubcategoryName(activeSubcategory, locale)}>
              {activeSubcategory.items.map((treeItem) => {
                const sibling = treeItem.tiers[tier]?.[enchant] ?? treeItem.tiers[tier]?.[0] ?? treeItem.tiers[4][0];
                return (
                  <button
                    key={treeItem.id}
                    type="button"
                    role="option"
                    aria-selected={sibling.id === selectedItem.id}
                    className={clsx(styles.itemChoice, sibling.id === selectedItem.id && styles.itemChoiceActive)}
                    onClick={(event) => {
                      event.stopPropagation();
                      commitFocusedInput();
                      setSelectedItem(sibling);
                      setItemChoicesOpen(false);
                    }}
                  >
                    <img
                      src={getItemImageUrl(sibling.id)}
                      alt=""
                      loading="lazy"
                      width={64} height={64} onError={(event) => { event.currentTarget.style.visibility = 'hidden'; }}
                    />
                    <span>{getTreeItemName(treeItem, locale)}</span>
                  </button>
                );
              })}
            </div>
          )}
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
