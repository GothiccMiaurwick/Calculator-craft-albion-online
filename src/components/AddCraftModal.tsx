'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { X, Hash, LineChart, Zap, ChevronDown, MoonStar, Search } from 'lucide-react';
import { useApp } from '@/lib/AppContext';
import { CATEGORIES, TIERS, ENCHANTS, TreeItem } from '@/lib/items';
import { getFallbackRecipe } from '@/lib/fallbacks';
import { resolvePrice } from '@/lib/calcEngine';
import { getConfiguredReturnRate } from '@/lib/returnRates';
import { getTreeItemName, t } from '@/lib/i18n';
import clsx from 'clsx';
import styles from './AddCraftModal.module.css';
import type { PlannerMaterialSnapshot, PlannerPriceSnapshot } from '@/lib/AppContext';

interface AddCraftModalProps {
  onClose: () => void;
  initialTreeItem?: TreeItem | null;
  initialTier?: number;
  initialEnchant?: number;
  initialSalePrice?: number;
  initialMaterialsSnapshot?: PlannerMaterialSnapshot[];
  initialMaterialPricesSnapshot?: PlannerPriceSnapshot;
  onAdded?: () => void;
}

export default function AddCraftModal({
  onClose,
  initialTreeItem,
  initialTier,
  initialEnchant,
  initialSalePrice,
  initialMaterialsSnapshot,
  initialMaterialPricesSnapshot,
  onAdded,
}: AddCraftModalProps) {
  const { addPlannerItem, selectedItem: contextItem, calculatorPreferences, resources, artifactPrices } = useApp();
  const locale = calculatorPreferences.locale;

  function deriveDefaultTier(): number {
    if (initialTier !== undefined) return initialTier;
    if (contextItem) {
      const m = contextItem.id.match(/T(\d)/);
      if (m) return parseInt(m[1], 10);
    }
    return 4;
  }

  function deriveDefaultEnchant(): number {
    if (initialEnchant !== undefined) return initialEnchant;
    if (contextItem) {
      const m = contextItem.id.match(/@(\d)/);
      if (m) return parseInt(m[1], 10);
    }
    return 0;
  }

  const allItems: TreeItem[] = useMemo(
    () => CATEGORIES.flatMap(cat => cat.subcategories.flatMap(sub => sub.items)),
    []
  );

  const activeCalculatorItem = contextItem
    ? allItems.find((item) => Object.values(item.tiers).some((tierItems) => Object.values(tierItems).some((variant) => variant.id === contextItem.id))) ?? null
    : null;
  const initialSelectedTreeItem = initialTreeItem ?? activeCalculatorItem;
  const [selectedItem, setSelectedItem] = useState<TreeItem | null>(initialSelectedTreeItem);
  const [tier, setTier] = useState(deriveDefaultTier());
  const [enchant, setEnchant] = useState(deriveDefaultEnchant());
  const [quantityInput, setQuantityInput] = useState('');
  const [useFocus, setUseFocus] = useState(calculatorPreferences.useFocus);
  const [blackMarket, setBlackMarket] = useState(calculatorPreferences.blackMarket);
  const [showItemDropdown, setShowItemDropdown] = useState(false);
  const [itemSearch, setItemSearch] = useState('');
  const [activeItemIndex, setActiveItemIndex] = useState(0);
  const [manualCraftingLocation, setManualCraftingLocation] = useState<'city' | 'hideout' | null>(null);
  const defaultCraftingLocation = calculatorPreferences.returnRateMode === 'hideout' ? 'hideout' : 'city';
  const craftingLocation = manualCraftingLocation ?? defaultCraftingLocation;
  const getReturnRateFor = useCallback((location: 'city' | 'hideout', focus: boolean) => getConfiguredReturnRate(
    location === 'hideout' ? 'hideout' : focus ? 'cityFocus' : 'city',
    calculatorPreferences.hideoutQuality,
    calculatorPreferences.hideoutPower,
    focus,
    calculatorPreferences.dailyBonus
  ), [calculatorPreferences.hideoutQuality, calculatorPreferences.hideoutPower, calculatorPreferences.dailyBonus]);
  const [returnRate, setReturnRate] = useState(() => getReturnRateFor(defaultCraftingLocation, calculatorPreferences.useFocus));

  useEffect(() => {
    // Keep the modal aligned with the calculator while it is open. A manual
    // City/HO choice remains authoritative until the modal is closed.
    setUseFocus(calculatorPreferences.useFocus);
    setReturnRate(getReturnRateFor(manualCraftingLocation ?? defaultCraftingLocation, calculatorPreferences.useFocus));
  }, [
    calculatorPreferences.returnRateMode,
    calculatorPreferences.useFocus,
    calculatorPreferences.hideoutQuality,
    calculatorPreferences.hideoutPower,
    calculatorPreferences.hideoutFocus,
    calculatorPreferences.dailyBonus,
    defaultCraftingLocation,
    getReturnRateFor,
    manualCraftingLocation,
  ]);
  const itemSearchRef = useRef<HTMLInputElement>(null);
  const searchContainerRef = useRef<HTMLDivElement>(null);
  const filteredItems = useMemo(() => {
    const query = itemSearch.trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase();
    if (!query) return allItems;
    return allItems.filter((item) => getTreeItemName(item, locale).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase().includes(query));
  }, [allItems, itemSearch, locale]);

  const selectPlannerItem = (item: TreeItem) => {
    setSelectedItem(item);
    closeItemSearch();
  };

  const closeItemSearch = () => {
    setShowItemDropdown(false);
    setItemSearch('');
    setActiveItemIndex(0);
  };

  useEffect(() => {
    const handleOutsidePointerDown = (event: PointerEvent) => {
      if (searchContainerRef.current && !searchContainerRef.current.contains(event.target as Node)) {
        setShowItemDropdown(false);
        setItemSearch('');
        setActiveItemIndex(0);
      }
    };
    document.addEventListener('pointerdown', handleOutsidePointerDown);
    return () => document.removeEventListener('pointerdown', handleOutsidePointerDown);
  }, []);

  const handleAdd = () => {
    if (!selectedItem) return;

    const finalItem = selectedItem.tiers[tier][enchant];
    const quantity = Math.max(1, parseInt(quantityInput, 10) || 1);
    const initialItemId =
      initialTreeItem && initialTier !== undefined && initialEnchant !== undefined
        ? initialTreeItem.tiers[initialTier][initialEnchant].id
        : null;
    const useInitialSnapshots = initialItemId === finalItem.id;
    const canonicalMaterials = getFallbackRecipe(finalItem.id);
    const initialPriceById =
      useInitialSnapshots && Array.isArray(initialMaterialsSnapshot)
        ? initialMaterialsSnapshot.reduce<PlannerPriceSnapshot>((acc, mat) => {
            acc[mat.id] = initialMaterialPricesSnapshot?.[mat.id] ?? resolvePrice(mat.id, resources, artifactPrices);
            return acc;
          }, {})
        : {};
    const materialsSnapshot = canonicalMaterials;
    const materialPricesSnapshot =
      useInitialSnapshots && initialMaterialPricesSnapshot && Object.keys(initialMaterialPricesSnapshot).length > 0
        ? materialsSnapshot.reduce<PlannerPriceSnapshot>((acc, mat) => {
            acc[mat.id] = initialPriceById[mat.id] ?? resolvePrice(mat.id, resources, artifactPrices);
            return acc;
          }, {})
        : materialsSnapshot.reduce<PlannerPriceSnapshot>((acc, mat) => {
            acc[mat.id] = resolvePrice(mat.id, resources, artifactPrices);
            return acc;
          }, {});

    addPlannerItem({
      item: finalItem,
      quantity,
      tier,
      enchant,
      salePriceSnapshot: useInitialSnapshots ? (initialSalePrice ?? 0) : 0,
      returnRate,
      craftingLocation,
      useFocus,
      blackMarket,
      taxRate: calculatorPreferences.tax,
      materialsSnapshot,
      materialPricesSnapshot,
      isDone: false,
    });

    onAdded?.();
    onClose();
  };

  return (
    <div className={styles.overlay}>
      <div className={styles.modal} role="dialog" aria-modal="true" aria-labelledby="add-planner-title">
        <div className={styles.header}>
          <h2 className={styles.title} id="add-planner-title">{t(locale, 'addItemToPlanner')}</h2>
          <button className={styles.closeBtn} onClick={onClose} aria-label={locale === 'es' ? 'Cerrar' : 'Close'}>
            <X size={20} />
          </button>
        </div>

        <div className={styles.fieldGroup}>
          <label className={styles.label}>{t(locale, 'selectItem')}</label>
          <div className={styles.selectWrapper} ref={searchContainerRef}>
            <div className={styles.searchWrap}>
              <Search size={17} aria-hidden="true" />
              <input
                ref={itemSearchRef}
                className={styles.itemSearch}
                role="combobox"
                aria-expanded={showItemDropdown}
                aria-controls="planner-item-options"
                aria-autocomplete="list"
                placeholder={t(locale, 'selectItemPlaceholder')}
                aria-activedescendant={filteredItems[activeItemIndex] ? `planner-option-${filteredItems[activeItemIndex].id}` : undefined}
                value={showItemDropdown ? (itemSearch || (selectedItem ? getTreeItemName(selectedItem, locale) : '')) : selectedItem ? getTreeItemName(selectedItem, locale) : ''}
                onFocus={(event) => {
                  if (!showItemDropdown) {
                    setItemSearch(selectedItem ? getTreeItemName(selectedItem, locale) : '');
                    setShowItemDropdown(true);
                    event.currentTarget.select();
                  }
                }}
                onChange={(event) => {
                  setItemSearch(event.target.value);
                  setActiveItemIndex(0);
                  setShowItemDropdown(true);
                }}
                onKeyDown={(event) => {
                  if (event.key === 'ArrowDown') {
                    event.preventDefault();
                    setActiveItemIndex((index) => Math.min(index + 1, filteredItems.length - 1));
                  } else if (event.key === 'ArrowUp') {
                    event.preventDefault();
                    setActiveItemIndex((index) => Math.max(index - 1, 0));
                  } else if (event.key === 'Enter' && filteredItems[activeItemIndex]) {
                    event.preventDefault();
                    selectPlannerItem(filteredItems[activeItemIndex]);
                  } else if (event.key === 'Escape') {
                    event.preventDefault();
                    closeItemSearch();
                  }
                }}
              />
              <button
                type="button"
                className={styles.searchToggle}
                aria-label={showItemDropdown ? (locale === 'es' ? 'Cerrar búsqueda' : 'Close search') : (locale === 'es' ? 'Abrir búsqueda' : 'Open search')}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  if (showItemDropdown) {
                    closeItemSearch();
                    return;
                  }
                  itemSearchRef.current?.focus();
                  setShowItemDropdown(true);
                  setItemSearch(selectedItem ? getTreeItemName(selectedItem, locale) : '');
                }}
              >
                {showItemDropdown ? <X size={17} /> : <ChevronDown size={18} className={styles.chevron} />}
              </button>
            </div>
            {showItemDropdown && (
              <div className={styles.dropdown} id="planner-item-options" role="listbox">
                {filteredItems.length ? filteredItems.slice(0, 100).map((item, index) => (
                  <button
                    type="button"
                    key={item.id}
                    id={`planner-option-${item.id}`}
                    role="option"
                    aria-selected={index === activeItemIndex}
                    className={clsx(styles.dropdownItem, index === activeItemIndex && styles.dropdownItemActive)}
                    onMouseEnter={() => setActiveItemIndex(index)}
                    onClick={() => selectPlannerItem(item)}
                  >
                    {getTreeItemName(item, locale)}
                  </button>
                )) : <div className={styles.noResults}>{locale === 'es' ? 'Sin resultados' : 'No results'}</div>}
              </div>
            )}
            {!selectedItem && !itemSearch && (
              <div className={styles.noResults} role="status">
                {locale === 'es' ? 'No hay un ítem activo en la calculadora. Busca y selecciona uno para continuar.' : 'No active calculator item. Search and select one to continue.'}
              </div>
            )}
          </div>
        </div>

        <div className={styles.row}>
          <div className={styles.col}>
            <label className={styles.label}>{t(locale, 'tier')}</label>
            <div className={styles.pills}>
              {TIERS.map(tierValue => (
                <button
                  key={tierValue}
                  className={clsx(styles.pill, tier === tierValue && styles.pillActive)}
                  onClick={() => setTier(tierValue)}
                >
                  {tierValue}
                </button>
              ))}
            </div>
          </div>
          <div className={styles.col}>
            <label className={styles.label}>{t(locale, 'enchant')}</label>
            <div className={styles.pills}>
              {ENCHANTS.map(enchantValue => (
                <button
                  key={enchantValue}
                  className={clsx(styles.pill, enchant === enchantValue && styles.pillActive)}
                  onClick={() => setEnchant(enchantValue)}
                >
                  {enchantValue}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className={styles.row}>
          <div className={styles.col}>
            <label className={styles.label}>{t(locale, 'quantity')}</label>
            <div className={styles.inputWrap}>
              <Hash size={16} className={styles.inputIcon} />
              <input
                type="text"
                inputMode="numeric"
                className={styles.input}
                value={quantityInput}
                placeholder="1"
                onChange={(e) => {
                  const raw = e.target.value;
                  if (raw === '' || /^\d+$/.test(raw)) {
                    setQuantityInput(raw);
                  }
                }}
              />
            </div>
          </div>
          <div className={styles.col}>
            <label className={styles.label}>{t(locale, 'returnRate')} %</label>
            <div className={styles.inputWrap}>
              <LineChart size={16} className={styles.inputIcon} />
              <input
                type="number"
                className={styles.input}
                value={returnRate}
                step="0.1"
                onChange={(e) => setReturnRate(parseFloat(e.target.value) || 0)}
              />
            </div>
          </div>
        </div>

        <div className={styles.focusCard}>
          <div className={styles.focusLeft}>
            <div className={styles.focusIconWrap}>
              <Zap size={20} />
            </div>
            <div>
              <div className={styles.focusTitle}>{t(locale, 'useFocus')}</div>
              <div className={styles.focusSub}>{t(locale, 'useSavedConfiguration')}</div>
            </div>
          </div>
          <div
            className={clsx(styles.toggle, useFocus && styles.toggleOn)}
            role="switch"
            aria-checked={useFocus}
            tabIndex={0}
            onClick={() => {
              const next = !useFocus;
              setUseFocus(next);
              setReturnRate(getReturnRateFor(craftingLocation, next));
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                const next = !useFocus;
                setUseFocus(next);
                setReturnRate(getReturnRateFor(craftingLocation, next));
              }
            }}
          >
            <div className={styles.toggleCircle} />
          </div>
        </div>

        <div className={styles.focusCard}>
          <div className={styles.focusLeft}>
            <div className={styles.focusIconWrap}>
              <MoonStar size={18} />
            </div>
            <div>
              <div className={styles.focusTitle}>{t(locale, 'blackMarket')}</div>
              <div className={styles.focusSub}>{t(locale, 'markForBlackMarket')}</div>
            </div>
          </div>
          <div
            className={clsx(styles.toggle, blackMarket && styles.toggleOn)}
            role="switch"
            aria-checked={blackMarket}
            tabIndex={0}
            onClick={() => {
              const next = !blackMarket;
              setBlackMarket(next);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                const next = !blackMarket;
                setBlackMarket(next);
              }
            }}
          >
            <div className={styles.toggleCircle} />
          </div>
        </div>

        <div className={styles.cityButtons}>
          <button
            className={clsx(styles.cityBtn, craftingLocation === 'city' && styles.cityBtnActive)}
            onClick={() => {
              setManualCraftingLocation('city');
              setReturnRate(getReturnRateFor('city', useFocus));
            }}
          >
            {useFocus ? (locale === 'es' ? 'Ciudad con foco' : 'City with focus') : (locale === 'es' ? 'Ciudad' : 'City')}
          </button>
          <button
            className={clsx(styles.cityBtn, craftingLocation === 'hideout' && styles.cityBtnActive)}
            onClick={() => {
              setManualCraftingLocation('hideout');
              setReturnRate(getReturnRateFor('hideout', useFocus));
            }}
            title={locale === 'es' ? 'Configura el retorno según el bono de tu HO' : 'Set return rate based on your hideout bonus'}
          >
            {useFocus ? (locale === 'es' ? 'HO con foco' : 'HO with focus') : 'HO'}
          </button>
        </div>
        {craftingLocation === 'hideout' && (
          <small className={styles.hideoutHint}>
            {locale === 'es' ? 'El retorno de HO depende de su nivel y poder: configura el % de retorno arriba.' : 'Hideout return depends on its level and power: set the return rate above.'}
          </small>
        )}

        <button
          className={`${styles.submitBtn} btn-sakura`}
          onClick={handleAdd}
          disabled={!selectedItem}
        >
          {t(locale, 'addCraft')}
        </button>
      </div>
    </div>
  );
}
