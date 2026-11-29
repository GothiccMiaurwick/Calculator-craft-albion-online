'use client';

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { nanoid } from 'nanoid';
import { AlbionItem, CATEGORIES, CITIES, TreeItem, Server } from '@/lib/items';
import { getFallbackRecipe } from '@/lib/fallbacks';
import { isServer, makeMarketPriceKey, normalizeScopedMarketQuotes, type ScopedMarketQuote, type ScopedMarketQuotes, type MarketDestination } from '@/lib/marketPriceKeys';
import type { Locale } from '@/lib/i18n';
import type { ReturnCalculationMode } from '@/lib/calcEngine';
import type { ReturnRateMode } from '@/lib/returnRates';
import type { SaleExecution } from '@/lib/gameConstants';

export interface PlannerMaterialSnapshot {
  id: string;
  quantity: number;
}

export type PlannerPriceSnapshot = Record<string, number>;

export interface PlannerItem {
  id: string;
  item: AlbionItem;
  quantity: number;
  tier: number;
  enchant: number;
  salePriceSnapshot: number;
  returnRate: number;
  craftingLocation: 'city' | 'hideout';
  useFocus: boolean;
  blackMarket: boolean;
  taxRate: number;
  premium?: boolean;
  saleExecution?: SaleExecution;
  returnMode?: ReturnCalculationMode;
  stationItemValue?: number | null;
  materialsSnapshot: PlannerMaterialSnapshot[];
  materialPricesSnapshot: PlannerPriceSnapshot;
  isDone: boolean;
}

const ALL_TREE_ITEMS = CATEGORIES.flatMap((category) => category.subcategories.flatMap((subcategory) => subcategory.items));
const ALL_CATALOG_ITEM_IDS = new Set(ALL_TREE_ITEMS.flatMap((treeItem) =>
  Object.values(treeItem.tiers).flatMap((tierItems) => Object.values(tierItems).map((item) => item.id))
));

type QualityPriceMap = Partial<Record<1 | 2 | 3 | 4 | 5, number>>;

export interface MarketPriceMetadata {
  city: string;
  updatedAt: string;
  side: 'sell' | 'buy' | 'history';
  buyUpdatedAt?: string;
  sellUpdatedAt?: string;
  source?: string;
  region?: Server;
}

interface CalculatorPreferences {
  tax: number;
  usePremium: boolean;
  returnRate: number;
  returnRateMode: ReturnRateMode;
  returnMode: ReturnCalculationMode;
  saleExecution: SaleExecution;
  stationRatePer100Nutrition: number | null;
  hideoutQuality: number;
  hideoutPower: number;
  hideoutFocus: boolean;
  dailyBonus: number;
  useFocus: boolean;
  blackMarket: boolean;
  locale: Locale;
}

export type AppView = 'calculator' | 'planner';

export type ResourceRow = {
  tier: string;
  tela: number;
  lingote: number;
  tablas: number;
  cuero: number;
};

export type JournalRow = { tier: string; buy: number; sell: number; editedAt?: string; source?: 'manual' | 'api'; buySource?: 'manual' | 'api'; sellSource?: 'manual' | 'api'; buyUpdatedAt?: string; sellUpdatedAt?: string };
type JournalType = { name: string; subtitle: string; icon: string; rows: JournalRow[] };

const MARKET_PRICES_KEY = 'albion_market_prices_v2';
const NAVIGATION_STATE_KEY = 'mochi_navigation_state_v1';

const STORAGE_KEYS = {
  planner: 'planner_items',
  resources: 'manual_resources_v2_albion_printer_match',
  journals: 'manual_journals_v2_albion_printer_match',
  specs: 'manual_specs',
  artifacts: 'manual_artifacts',
  calculatorPrefs: 'calculator_preferences',
  itemValues: 'manual_item_values_v1',
  sidebarCollapsed: 'sidebar_collapsed',
} as const;

function readStoredValue<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined') return fallback;

  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function normalizePriceRecord(value: unknown): Record<string, number> {
  if (!isRecord(value)) return {};
  return Object.fromEntries(Object.entries(value).filter(([, price]) => (
    typeof price === 'number' && Number.isFinite(price) && price > 0
  ))) as Record<string, number>;
}

function parseScopedManualPriceKey(key: string) {
  try {
    const parsed: unknown = JSON.parse(key);
    if (!Array.isArray(parsed) || parsed.length !== 5) return null;
    const [server, market, city, quality, itemId] = parsed;
    if (!isServer(server) || (market !== 'royal' && market !== 'blackMarket')
      || typeof city !== 'string' || !city
      || !Number.isInteger(quality) || quality < 1 || quality > 5
      || typeof itemId !== 'string' || !itemId) return null;
    return { server, market: market as MarketDestination, city, quality, itemId };
  } catch {
    return null;
  }
}

function normalizeItemValues(value: unknown): Record<string, number> {
  if (!isRecord(value)) return {};
  return Object.fromEntries(Object.entries(value).filter(([, itemValue]) => (
    typeof itemValue === 'number' && Number.isFinite(itemValue) && itemValue >= 0
  ))) as Record<string, number>;
}

function normalizeResources(value: unknown): ResourceRow[] {
  if (!Array.isArray(value)) return INITIAL_RESOURCES;
  const rows = value.filter((entry): entry is ResourceRow => (
    isRecord(entry)
    && typeof entry.tier === 'string'
    && /^T[4-8]\.[0-4]$/.test(entry.tier)
    && ['tela', 'lingote', 'tablas', 'cuero'].every((key) => (
      typeof entry[key] === 'number' && Number.isFinite(entry[key]) && (entry[key] as number) >= 0
    ))
  ));
  return rows.length > 0 ? rows : INITIAL_RESOURCES;
}

function normalizeCalculatorPreferences(value: unknown): CalculatorPreferences {
  const stored = isRecord(value) ? value : {};
  const validNumber = (key: string, fallback: number, min: number, max: number) => {
    const candidate = stored[key];
    return typeof candidate === 'number' && Number.isFinite(candidate)
      ? Math.min(max, Math.max(min, candidate))
      : fallback;
  };
  const validBoolean = (key: string, fallback: boolean) => (
    typeof stored[key] === 'boolean' ? stored[key] as boolean : fallback
  );

  return {
    tax: validNumber('tax', INITIAL_CALCULATOR_PREFERENCES.tax, 0, 100),
    usePremium: validBoolean('usePremium', INITIAL_CALCULATOR_PREFERENCES.usePremium),
    returnRate: validNumber('returnRate', INITIAL_CALCULATOR_PREFERENCES.returnRate, 0, 100),
    returnRateMode: stored.returnRateMode === 'hideout'
      ? 'hideout'
      : stored.returnRateMode === 'cityFocus' || stored.returnRateMode === 'cityNoBonusFocus'
        ? 'cityFocus'
        : 'city',
    returnMode: stored.returnMode === 'conservative' ? 'conservative' : 'expected',
    saleExecution: stored.saleExecution === 'instant' ? 'instant' : 'sellOrder',
    stationRatePer100Nutrition: typeof stored.stationRatePer100Nutrition === 'number' && Number.isFinite(stored.stationRatePer100Nutrition) && stored.stationRatePer100Nutrition >= 0
      ? stored.stationRatePer100Nutrition
      : null,
    hideoutQuality: validNumber('hideoutQuality', INITIAL_CALCULATOR_PREFERENCES.hideoutQuality, 1, 6),
    hideoutPower: validNumber('hideoutPower', INITIAL_CALCULATOR_PREFERENCES.hideoutPower, 1, 9),
    hideoutFocus: validBoolean('hideoutFocus', INITIAL_CALCULATOR_PREFERENCES.hideoutFocus),
    dailyBonus: validNumber('dailyBonus', INITIAL_CALCULATOR_PREFERENCES.dailyBonus, 0, 100),
    useFocus: validBoolean('useFocus', INITIAL_CALCULATOR_PREFERENCES.useFocus),
    blackMarket: validBoolean('blackMarket', INITIAL_CALCULATOR_PREFERENCES.blackMarket),
    locale: stored.locale === 'en' ? 'en' : 'es',
  };
}

function normalizePlannerItems(items: unknown): PlannerItem[] {
  if (!Array.isArray(items)) return [];

  return items
    .filter((item): item is PlannerItem =>
      Boolean(item && typeof item === 'object' && typeof item.id === 'string' && typeof item.item?.id === 'string')
    )
    .map((item) => {
      const materialsSnapshot = Array.isArray(item.materialsSnapshot)
        ? item.materialsSnapshot.filter((material) =>
            material && typeof material.id === 'string' && Number.isFinite(material.quantity) && material.quantity > 0
          )
        : [];

      return {
        ...item,
        quantity: Number.isFinite(item.quantity) && item.quantity > 0 ? item.quantity : 1,
        salePriceSnapshot: Number.isFinite(item.salePriceSnapshot) ? item.salePriceSnapshot : 0,
        returnRate: Number.isFinite(item.returnRate) ? item.returnRate : 15.3,
        craftingLocation: item.craftingLocation === 'hideout' ? 'hideout' : 'city',
        useFocus: Boolean(item.useFocus),
        blackMarket: Boolean(item.blackMarket),
        taxRate: Number.isFinite(item.taxRate) ? item.taxRate : 6.5,
        premium: typeof item.premium === 'boolean' ? item.premium : true,
        saleExecution: item.saleExecution === 'instant' ? 'instant' : 'sellOrder',
        returnMode: item.returnMode === 'conservative' ? 'conservative' : 'expected',
        stationItemValue: typeof item.stationItemValue === 'number' && Number.isFinite(item.stationItemValue) ? item.stationItemValue : null,
        isDone: Boolean(item.isDone),
        materialsSnapshot: materialsSnapshot.length > 0 ? materialsSnapshot : getFallbackRecipe(item.item.id),
        materialPricesSnapshot:
          item.materialPricesSnapshot && typeof item.materialPricesSnapshot === 'object'
            ? item.materialPricesSnapshot
            : {},
      };
    });
}

// --- Initial Data ---
const INITIAL_RESOURCES: ResourceRow[] = [
  { tier: 'T4.0', tela: 287, lingote: 282, tablas: 289, cuero: 315 },
  { tier: 'T4.1', tela: 406, lingote: 564, tablas: 330, cuero: 479 },
  { tier: 'T4.2', tela: 1900, lingote: 2700, tablas: 1300, cuero: 2043 },
  { tier: 'T4.3', tela: 8800, lingote: 6800, tablas: 7000, cuero: 8150 },
  { tier: 'T4.4', tela: 39900, lingote: 42000, tablas: 40000, cuero: 42000 },
  { tier: 'T5.0', tela: 1009, lingote: 1024, tablas: 836, cuero: 1337 },
  { tier: 'T5.1', tela: 1845, lingote: 1933, tablas: 1294, cuero: 1850 },
  { tier: 'T5.2', tela: 4300, lingote: 6900, tablas: 4500, cuero: 5900 },
  { tier: 'T5.3', tela: 19100, lingote: 27000, tablas: 23500, cuero: 24000 },
  { tier: 'T5.4', tela: 100000, lingote: 109000, tablas: 120000, cuero: 97000 },
  { tier: 'T6.0', tela: 3237, lingote: 3135, tablas: 2939, cuero: 4842 },
  { tier: 'T6.1', tela: 6150, lingote: 7200, tablas: 4850, cuero: 8800 },
  { tier: 'T6.2', tela: 20000, lingote: 25000, tablas: 18900, cuero: 24500 },
  { tier: 'T6.3', tela: 43000, lingote: 86000, tablas: 76000, cuero: 80100 },
  { tier: 'T6.4', tela: 285000, lingote: 316000, tablas: 315000, cuero: 300000 },
  { tier: 'T7.0', tela: 9000, lingote: 7960, tablas: 10300, cuero: 15000 },
  { tier: 'T7.1', tela: 21000, lingote: 22500, tablas: 16900, cuero: 28000 },
  { tier: 'T7.2', tela: 46000, lingote: 75000, tablas: 60000, cuero: 77100 },
  { tier: 'T7.3', tela: 215000, lingote: 250000, tablas: 236000, cuero: 230000 },
  { tier: 'T7.4', tela: 890000, lingote: 722000, tablas: 940000, cuero: 862000 },
  { tier: 'T8.0', tela: 26800, lingote: 28200, tablas: 32000, cuero: 35200 },
  { tier: 'T8.1', tela: 56800, lingote: 79000, tablas: 56000, cuero: 85000 },
  { tier: 'T8.2', tela: 195000, lingote: 240000, tablas: 213000, cuero: 233000 },
  { tier: 'T8.3', tela: 650000, lingote: 650000, tablas: 650000, cuero: 700000 },
  { tier: 'T8.4', tela: 3050000, lingote: 3000000, tablas: 3050000, cuero: 3000000 },
];

const INITIAL_JOURNALS: JournalType[] = [
  {
    name: 'Blacksmith Journal', subtitle: 'WARRIOR', icon: 'Book',
    rows: [
      { tier: 'T4', buy: 2250, sell: 2950 },
      { tier: 'T5', buy: 5000, sell: 9100 },
      { tier: 'T6', buy: 8800, sell: 21500 },
      { tier: 'T7', buy: 16100, sell: 46000 },
      { tier: 'T8', buy: 22250, sell: 140000 },
    ],
  },
  {
    name: 'Imbuer Journal', subtitle: 'MAGE', icon: 'Book',
    rows: [
      { tier: 'T4', buy: 2400, sell: 4600 },
      { tier: 'T5', buy: 5000, sell: 9900 },
      { tier: 'T6', buy: 7850, sell: 23900 },
      { tier: 'T7', buy: 12150, sell: 55000 },
      { tier: 'T8', buy: 23000, sell: 140000 },
    ],
  },
  {
    name: 'Fletcher Journal', subtitle: 'HUNTER', icon: 'Book',
    rows: [
      { tier: 'T4', buy: 2900, sell: 3950 },
      { tier: 'T5', buy: 5000, sell: 11300 },
      { tier: 'T6', buy: 6600, sell: 27500 },
      { tier: 'T7', buy: 11500, sell: 80000 },
      { tier: 'T8', buy: 26000, sell: 185000 },
    ],
  },
  {
    name: 'Tinker Journal', subtitle: 'TOOLMAKER', icon: 'Book',
    rows: [
      { tier: 'T4', buy: 0, sell: 0 },
      { tier: 'T5', buy: 0, sell: 0 },
      { tier: 'T6', buy: 0, sell: 0 },
      { tier: 'T7', buy: 0, sell: 0 },
      { tier: 'T8', buy: 0, sell: 0 },
    ],
  },
];

const INITIAL_CALCULATOR_PREFERENCES: CalculatorPreferences = {
  tax: 6.5,
  usePremium: true,
  returnRate: 15.3,
  returnRateMode: 'city',
  returnMode: 'expected',
  saleExecution: 'sellOrder',
  stationRatePer100Nutrition: null,
  hideoutQuality: 5,
  hideoutPower: 5,
  hideoutFocus: false,
  dailyBonus: 0,
  useFocus: false,
  blackMarket: false,
  locale: 'es',
};

const JOURNAL_TYPE_ALIASES: Record<string, string[]> = {
  BLACKSMITH: ['BLACKSMITH', 'WARRIOR', 'GUERRERO'],
  IMBUER: ['IMBUER', 'MAGE', 'MAGO'],
  FLETCHER: ['FLETCHER', 'HUNTER', 'CAZADOR'],
  TINKER: ['TINKER', 'TOOLMAKER', 'FABRICANTE DE HERRAMIENTAS'],
};

function normalizeJournalKey(value: string) {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .trim();
}

function findStoredJournal(stored: JournalType[], canonical: JournalType, canonicalIndex: number) {
  const canonicalKey = normalizeJournalKey(canonical.name.replace(/\s+Journal$/i, ''));
  const aliases = JOURNAL_TYPE_ALIASES[canonicalKey] ?? [canonicalKey];

  return stored.find((entry) => {
    const subtitle = normalizeJournalKey(entry.subtitle);
    const name = normalizeJournalKey(entry.name);
    return aliases.includes(subtitle) || aliases.some(alias => name.includes(alias));
  }) ?? stored[canonicalIndex];
}

function normalizeJournals(value: unknown): JournalType[] {
  if (!Array.isArray(value)) return INITIAL_JOURNALS;
  const stored = value.filter((entry): entry is JournalType => (
    isRecord(entry)
    && typeof entry.name === 'string'
    && typeof entry.subtitle === 'string'
    && Array.isArray(entry.rows)
  ));

  return INITIAL_JOURNALS.map((canonical, index) => {
    const storedMatch = findStoredJournal(stored, canonical, index);
    const rows = storedMatch?.rows.filter((row) => (
      row && typeof row.tier === 'string'
      && typeof row.buy === 'number' && Number.isFinite(row.buy) && row.buy >= 0
      && typeof row.sell === 'number' && Number.isFinite(row.sell) && row.sell >= 0
    ));
    return {
      ...canonical,
      rows: rows?.length ? rows : canonical.rows,
    };
  });
}

interface AppContextType {
  hasHydratedStorage: boolean;
  selectedItem: AlbionItem | null;
  setSelectedItem: (item: AlbionItem | null) => void;
  selectedTreeItem: TreeItem | null;
  setSelectedTreeItem: (item: TreeItem | null) => void;
  server: Server;
  setServer: (s: Server) => void;
  currentView: AppView;
  setCurrentView: (v: AppView) => void;
  plannerItems: PlannerItem[];
  addPlannerItem: (item: Omit<PlannerItem, 'id'>) => void;
  removePlannerItem: (id: string) => void;
  clearPlannerItems: () => void;
  updatePlannerItem: (id: string, updates: Partial<PlannerItem>) => void;
  resources: ResourceRow[];
  setResources: React.Dispatch<React.SetStateAction<ResourceRow[]>>;
  journals: JournalType[];
  setJournals: React.Dispatch<React.SetStateAction<JournalType[]>>;
  artifactPrices: Record<string, number>;
  setArtifactPrices: React.Dispatch<React.SetStateAction<Record<string, number>>>;
  itemValues: Record<string, number>;
  setItemValues: React.Dispatch<React.SetStateAction<Record<string, number>>>;
  specs: Record<string, number>;
  setSpecs: React.Dispatch<React.SetStateAction<Record<string, number>>>;
  calculatorPreferences: CalculatorPreferences;
  setCalculatorPreferences: React.Dispatch<React.SetStateAction<CalculatorPreferences>>;
  sidebarCollapsed: boolean;
  setSidebarCollapsed: React.Dispatch<React.SetStateAction<boolean>>;
  theme: string;
  setTheme: React.Dispatch<React.SetStateAction<string>>;
  itemOverrides: Record<string, Record<string, number>>;
  setItemOverrides: React.Dispatch<React.SetStateAction<Record<string, Record<string, number>>>>;
  allManualSellPrices: Record<string, number>;
  setAllManualSellPrices: React.Dispatch<React.SetStateAction<Record<string, number>>>;
  allMarketPrices: Record<string, number>;
  setAllMarketPrices: React.Dispatch<React.SetStateAction<Record<string, number>>>;
  marketPriceMetadata: Record<string, MarketPriceMetadata>;
  setMarketPriceMetadata: React.Dispatch<React.SetStateAction<Record<string, MarketPriceMetadata>>>;
  allMarketQualityPrices: Record<string, QualityPriceMap>;
  setAllMarketQualityPrices: React.Dispatch<React.SetStateAction<Record<string, QualityPriceMap>>>;
  marketQuotes: ScopedMarketQuotes;
  setMarketQuotes: React.Dispatch<React.SetStateAction<ScopedMarketQuotes>>;
}

const AppContext = createContext<AppContextType>({
  hasHydratedStorage: false,
  selectedItem: null,
  setSelectedItem: () => {},
  selectedTreeItem: null,
  setSelectedTreeItem: () => {},
  server: 'west',
  setServer: () => {},
  currentView: 'calculator',
  setCurrentView: () => {},
  plannerItems: [],
  addPlannerItem: () => {},
  removePlannerItem: () => {},
  clearPlannerItems: () => {},
  updatePlannerItem: () => {},
  resources: INITIAL_RESOURCES,
  setResources: () => INITIAL_RESOURCES,
  journals: INITIAL_JOURNALS,
  setJournals: () => INITIAL_JOURNALS,
  artifactPrices: {},
  setArtifactPrices: () => ({}),
  itemValues: {},
  setItemValues: () => ({}),
  specs: {},
  setSpecs: () => ({}),
  calculatorPreferences: INITIAL_CALCULATOR_PREFERENCES,
  setCalculatorPreferences: () => INITIAL_CALCULATOR_PREFERENCES,
  sidebarCollapsed: false,
  setSidebarCollapsed: () => false,
  theme: 'mochi',
  setTheme: () => {},
  itemOverrides: {},
  setItemOverrides: () => {},
  allManualSellPrices: {},
  setAllManualSellPrices: () => {},
  allMarketPrices: {},
  setAllMarketPrices: () => {},
  marketPriceMetadata: {},
  setMarketPriceMetadata: () => {},
  allMarketQualityPrices: {},
  setAllMarketQualityPrices: () => {},
  marketQuotes: {},
  setMarketQuotes: () => {},
});

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [selectedItem, setSelectedItem] = useState<AlbionItem | null>(null);
  const selectedTreeItem = selectedItem
    ? ALL_TREE_ITEMS.find((item) => item.id === selectedItem.baseId) ?? null
    : null;
  const setSelectedTreeItem = useCallback((item: TreeItem | null) => {
    setSelectedItem(item?.tiers[4]?.[0] ?? null);
  }, []);
  const [server, setServer] = useState<Server>('west');
  const [currentView, setCurrentView] = useState<AppView>('calculator');
  const [plannerItems, setPlannerItems] = useState<PlannerItem[]>([]);
  const [resources, setResources] = useState<ResourceRow[]>(INITIAL_RESOURCES);
  const [journals, setJournals] = useState<JournalType[]>(INITIAL_JOURNALS);
  const [artifactPrices, setArtifactPrices] = useState<Record<string, number>>({});
  const [itemValues, setItemValues] = useState<Record<string, number>>({});
  const [specs, setSpecs] = useState<Record<string, number>>({});
  const [calculatorPreferences, setCalculatorPreferences] = useState<CalculatorPreferences>(INITIAL_CALCULATOR_PREFERENCES);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(false);
  const [theme, setTheme] = useState<string>('mochi');
  const [itemOverrides, setItemOverrides] = useState<Record<string, Record<string, number>>>({});
  const [allManualSellPrices, setAllManualSellPrices] = useState<Record<string, number>>({});
  const [allMarketPrices, setAllMarketPrices] = useState<Record<string, number>>({});
  const [marketPriceMetadata, setMarketPriceMetadata] = useState<Record<string, MarketPriceMetadata>>({});
  const [allMarketQualityPrices, setAllMarketQualityPrices] = useState<Record<string, QualityPriceMap>>({});
  const [marketQuotes, setMarketQuotes] = useState<ScopedMarketQuotes>({});
  const [hasHydratedStorage, setHasHydratedStorage] = useState(false);

  useEffect(() => {
    setPlannerItems(normalizePlannerItems(readStoredValue(STORAGE_KEYS.planner, [] as PlannerItem[])));
    setResources(normalizeResources(readStoredValue(STORAGE_KEYS.resources, INITIAL_RESOURCES)));
    setJournals(normalizeJournals(readStoredValue(STORAGE_KEYS.journals, INITIAL_JOURNALS)));
    setArtifactPrices(normalizePriceRecord(readStoredValue(STORAGE_KEYS.artifacts, {})));
    setItemValues(normalizeItemValues(readStoredValue(STORAGE_KEYS.itemValues, {})));
    setSpecs(normalizePriceRecord(readStoredValue(STORAGE_KEYS.specs, {})));
    const storedPreferences = readStoredValue<unknown>(STORAGE_KEYS.calculatorPrefs, INITIAL_CALCULATOR_PREFERENCES);
    setCalculatorPreferences(normalizeCalculatorPreferences(storedPreferences));
    setSidebarCollapsed(readStoredValue<boolean>(STORAGE_KEYS.sidebarCollapsed, false) === true);
    const storedTheme: unknown = readStoredValue('theme', 'mochi');
    setTheme(typeof storedTheme === 'string' && ['mochi', 'midnight', 'matcha', 'sakura'].includes(storedTheme) ? storedTheme : 'mochi');
    const storedNavigation = readStoredValue<unknown>(NAVIGATION_STATE_KEY, null);
    if (isRecord(storedNavigation)) {
      const storedItemId = typeof storedNavigation.selectedItemId === 'string' ? storedNavigation.selectedItemId : null;
      const storedItem = storedItemId
        ? ALL_TREE_ITEMS.flatMap((treeItem) => Object.values(treeItem.tiers).flatMap((tierItems) => Object.values(tierItems)))
          .find((item) => item.id === storedItemId) ?? null
        : null;
      const validViews: AppView[] = ['calculator', 'planner'];
      setSelectedItem(storedItem);
      setCurrentView(validViews.includes(storedNavigation.currentView as AppView) ? storedNavigation.currentView as AppView : 'calculator');
    }
    const legacyMarketPrices = normalizePriceRecord(readStoredValue(MARKET_PRICES_KEY, {}));
    setAllMarketPrices(legacyMarketPrices);
    const storedMetadata = readStoredValue<unknown>('albion_market_price_metadata_v1', {});
    const metadataRecord = isRecord(storedMetadata) ? storedMetadata as Record<string, MarketPriceMetadata> : {};
    setMarketPriceMetadata(metadataRecord);

    const migratedQuotes = normalizeScopedMarketQuotes(readStoredValue('albion_market_quotes_scoped_v1', {}));
    for (const [itemId, value] of Object.entries(legacyMarketPrices)) {
      if (!ALL_CATALOG_ITEM_IDS.has(itemId)) continue;
      const metadata = metadataRecord[itemId];
      if (!metadata || !isServer(metadata.region) || !metadata.city || !metadata.updatedAt) continue;
      const market: MarketDestination | null = metadata.city === 'Black Market'
        ? metadata.side === 'buy' || metadata.side === 'history' ? 'blackMarket' : null
        : metadata.side === 'sell' && CITIES.includes(metadata.city) ? 'royal' : null;
      if (!market) continue;
      const quote: ScopedMarketQuote = {
        server: metadata.region,
        market,
        city: metadata.city,
        quality: 1,
        itemId,
        value,
        updatedAt: metadata.updatedAt,
        side: metadata.side,
        ...(metadata.source ? { source: metadata.source } : {}),
      };
      const key = makeMarketPriceKey(quote.server, quote.market, quote.city, quote.quality, quote.itemId);
      if (!migratedQuotes[key]) migratedQuotes[key] = quote;
    }
    setMarketQuotes(migratedQuotes);
    
    const manualData = readStoredValue('albion_calculator_manual_data_v2_albion_printer_match', { overrides: {}, sellPrices: {} });
    setItemOverrides(isRecord(manualData.overrides)
      ? Object.fromEntries(Object.entries(manualData.overrides).map(([id, prices]) => [id, normalizePriceRecord(prices)]))
      : {});
    const legacySellPrices = isRecord(manualData) && isRecord(manualData.sellPrices) ? manualData.sellPrices : {};
    const manualPrices: Record<string, number> = {};
    for (const [storedKey, price] of Object.entries(legacySellPrices)) {
      if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0) continue;
      const scoped = parseScopedManualPriceKey(storedKey);
      if (scoped) {
        manualPrices[storedKey] = price;
        continue;
      }
      if (!ALL_CATALOG_ITEM_IDS.has(storedKey)) continue;
      const metadata = metadataRecord[storedKey];
      if (!metadata || !isServer(metadata.region) || !metadata.city || !metadata.updatedAt) continue;
      const market: MarketDestination | null = metadata.city === 'Black Market'
        ? metadata.side === 'buy' || metadata.side === 'history' ? 'blackMarket' : null
        : metadata.side === 'sell' && CITIES.includes(metadata.city) ? 'royal' : null;
      const savedMarket = isRecord(storedPreferences) && typeof storedPreferences.blackMarket === 'boolean'
        ? storedPreferences.blackMarket ? 'blackMarket' : 'royal'
        : null;
      if (!market || market !== savedMarket) continue;
      const city = metadata.city;
      const key = makeMarketPriceKey(metadata.region, market, city, 1, storedKey);
      manualPrices[key] = price;
    }
    setAllManualSellPrices(manualPrices);

    setHasHydratedStorage(true);
  }, []);

  useEffect(() => {
    if (!hasHydratedStorage) return;
    localStorage.setItem(NAVIGATION_STATE_KEY, JSON.stringify({ selectedItemId: selectedItem?.id ?? null, currentView }));
  }, [hasHydratedStorage, selectedItem?.id, currentView]);

  useEffect(() => {
    if (!hasHydratedStorage) return;
    localStorage.setItem(STORAGE_KEYS.planner, JSON.stringify(plannerItems));
  }, [hasHydratedStorage, plannerItems]);

  useEffect(() => {
    if (!hasHydratedStorage) return;
    localStorage.setItem(STORAGE_KEYS.resources, JSON.stringify(resources));
  }, [hasHydratedStorage, resources]);

  useEffect(() => {
    if (!hasHydratedStorage) return;
    localStorage.setItem(STORAGE_KEYS.journals, JSON.stringify(journals));
  }, [hasHydratedStorage, journals]);

  useEffect(() => {
    if (!hasHydratedStorage) return;
    localStorage.setItem(STORAGE_KEYS.specs, JSON.stringify(specs));
  }, [hasHydratedStorage, specs]);

  useEffect(() => {
    if (!hasHydratedStorage) return;
    localStorage.setItem(STORAGE_KEYS.artifacts, JSON.stringify(artifactPrices));
  }, [hasHydratedStorage, artifactPrices]);

  useEffect(() => {
    if (!hasHydratedStorage) return;
    localStorage.setItem(STORAGE_KEYS.itemValues, JSON.stringify(itemValues));
  }, [hasHydratedStorage, itemValues]);

  useEffect(() => {
    if (!hasHydratedStorage) return;
    localStorage.setItem(STORAGE_KEYS.calculatorPrefs, JSON.stringify(calculatorPreferences));
  }, [calculatorPreferences, hasHydratedStorage]);

  useEffect(() => {
    if (!hasHydratedStorage) return;
    localStorage.setItem(STORAGE_KEYS.sidebarCollapsed, JSON.stringify(sidebarCollapsed));
  }, [hasHydratedStorage, sidebarCollapsed]);

  useEffect(() => {
    if (!hasHydratedStorage) return;
    localStorage.setItem('theme', theme);
  }, [hasHydratedStorage, theme]);

  useEffect(() => {
    if (!hasHydratedStorage) return;
    localStorage.setItem('albion_calculator_manual_data_v2_albion_printer_match', JSON.stringify({
      overrides: itemOverrides,
      sellPrices: allManualSellPrices
    }));
  }, [hasHydratedStorage, itemOverrides, allManualSellPrices]);

  useEffect(() => {
    if (!hasHydratedStorage) return;
    localStorage.setItem(MARKET_PRICES_KEY, JSON.stringify(allMarketPrices));
  }, [hasHydratedStorage, allMarketPrices]);

  useEffect(() => {
    if (!hasHydratedStorage) return;
    localStorage.setItem('albion_market_price_metadata_v1', JSON.stringify(marketPriceMetadata));
  }, [hasHydratedStorage, marketPriceMetadata]);

  useEffect(() => {
    if (!hasHydratedStorage) return;
    localStorage.setItem('albion_market_quotes_scoped_v1', JSON.stringify(marketQuotes));
  }, [hasHydratedStorage, marketQuotes]);

  const addPlannerItem = useCallback((item: Omit<PlannerItem, 'id'>) => {
    const newItem = { ...item, id: nanoid() };
    setPlannerItems(prev => [...prev, newItem]);
  }, []);

  const removePlannerItem = useCallback((id: string) => {
    setPlannerItems(prev => prev.filter(i => i.id !== id));
  }, []);

  const clearPlannerItems = useCallback(() => {
    setPlannerItems([]);
  }, []);

  const updatePlannerItem = useCallback((id: string, updates: Partial<PlannerItem>) => {
    setPlannerItems(prev => {
      let changed = false;
      const next = prev.map((item) => {
        if (item.id !== id) return item;

        const merged = { ...item, ...updates };
        const same = Object.keys(updates).every((key) => {
          const typedKey = key as keyof PlannerItem;
          return JSON.stringify(item[typedKey]) === JSON.stringify(merged[typedKey]);
        });

        if (same) return item;
        changed = true;
        return merged;
      });

      return changed ? next : prev;
    });
  }, []);

  return (
    <AppContext.Provider value={{
      hasHydratedStorage,
      selectedItem, setSelectedItem,
      selectedTreeItem, setSelectedTreeItem,
      server, setServer,
      currentView, setCurrentView,
      plannerItems, addPlannerItem, removePlannerItem, updatePlannerItem, clearPlannerItems,
      resources, setResources,
      journals, setJournals,
      artifactPrices, setArtifactPrices,
      itemValues, setItemValues,
      specs, setSpecs,
      calculatorPreferences, setCalculatorPreferences,
      sidebarCollapsed, setSidebarCollapsed,
      theme, setTheme,
      itemOverrides, setItemOverrides,
      allManualSellPrices, setAllManualSellPrices,
      allMarketPrices, setAllMarketPrices,
      marketPriceMetadata, setMarketPriceMetadata,
      allMarketQualityPrices, setAllMarketQualityPrices,
      marketQuotes, setMarketQuotes,
    }}>
      {children}
    </AppContext.Provider>
  );
}

export function useApp() {
  return useContext(AppContext);
}
