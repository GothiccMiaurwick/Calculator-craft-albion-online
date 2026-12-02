'use client';

import type { ReactNode } from 'react';
import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { CATEGORIES, TreeItem, Subcategory } from '@/lib/items';
import { AppView, useApp } from '@/lib/AppContext';
import { getCategoryName, getSubcategoryName, getTreeItemName, t } from '@/lib/i18n';
import {
  SwordIcon,
  HelmetIcon,
  ChestIcon,
  BootIcon,
  ShieldIcon,
  BagIcon,
  DatabaseIcon,
  SettingsIcon,
  PanelIcon,
  LangIcon,
  SearchIcon,
  CloseIcon,
  ShirtIcon,
} from './Icons';
import clsx from 'clsx';
import styles from './Sidebar.module.css';

const ICON_MAP: Record<string, ReactNode> = {
  Sword: <SwordIcon size={18} />,
  CircleUser: <HelmetIcon size={18} />,
  Layers: <ChestIcon size={18} />,
  Wind: <BootIcon size={18} />,
  Shield: <ShieldIcon size={18} />,
  ShoppingBag: <BagIcon size={18} />,
  Shirt: <ShirtIcon size={18} />,
};

const normalizeSearch = (value: string) =>
  value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

export default function Sidebar() {
  const {
    hasHydratedStorage,
    setSelectedItem,
    setSelectedTreeItem,
    selectedTreeItem,
    currentView,
    selectedItem,
    setCurrentView,
    calculatorPreferences,
    setCalculatorPreferences,
    sidebarCollapsed,
    setSidebarCollapsed,
    theme,
    setTheme,
  } = useApp();
  const router = useRouter();
  const [expandedCat, setExpandedCat] = useState<string | null>(null);
  const [expandedSub, setExpandedSub] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [initialMobileCollapseApplied, setInitialMobileCollapseApplied] = useState(false);

  const locale = calculatorPreferences.locale;
  const searchPlaceholder = locale === 'es' ? 'Buscar objeto...' : 'Search item...';
  const noSearchResults = locale === 'es' ? 'SIN RESULTADOS' : 'NO RESULTS';

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (initialMobileCollapseApplied) return;
    if (!hasHydratedStorage) return;

    if (window.innerWidth <= 768 && !sidebarCollapsed) {
      setSidebarCollapsed(true);
    }
    setInitialMobileCollapseApplied(true);
  }, [hasHydratedStorage, initialMobileCollapseApplied, setSidebarCollapsed, sidebarCollapsed]);

  useEffect(() => {
    if (!selectedTreeItem) return;
    for (const category of CATEGORIES) {
      const subcategory = category.subcategories.find((entry) => entry.items.some((item) => item.id === selectedTreeItem.id));
      if (subcategory) {
        setExpandedCat(category.id);
        setExpandedSub(subcategory.id);
        break;
      }
    }
  }, [selectedTreeItem]);

  const searchableItems = useMemo(() => (
    CATEGORIES.flatMap((cat) => (
      cat.subcategories.flatMap((sub) => (
        sub.items.map((item) => {
          const localizedName = getTreeItemName(item, locale);
          const categoryName = getCategoryName(cat, locale);
          const subcategoryName = getSubcategoryName(sub, locale);

          return {
            item,
            categoryId: cat.id,
            subcategoryId: sub.id,
            name: localizedName,
            categoryName,
            subcategoryName,
            searchText: normalizeSearch([
              localizedName,
              item.name,
              item.id,
              item.tiers[4][0].baseId,
              categoryName,
              subcategoryName,
            ].join(' ')),
          };
        })
      ))
    ))
  ), [locale]);

  const searchResults = useMemo(() => {
    const query = normalizeSearch(searchQuery);
    if (!query) return [];

    return searchableItems
      .filter((entry) => entry.searchText.includes(query))
      .slice(0, 8);
  }, [searchQuery, searchableItems]);

  const toggleCat = (id: string) => {
    setExpandedCat(expandedCat === id ? null : id);
    setExpandedSub(null);
  };

  const toggleSub = (id: string) => {
    setExpandedSub(expandedSub === id ? null : id);
  };

  const selectItem = (item: TreeItem) => {
    setSelectedTreeItem(item);
    setSelectedItem(item.tiers[4][0]);
    setCurrentView('calculator');
    if (typeof window !== 'undefined' && window.innerWidth <= 768) {
      setSidebarCollapsed(true);
    }
  };

  const selectSearchResult = (entry: (typeof searchableItems)[number]) => {
    setExpandedCat(entry.categoryId);
    setExpandedSub(entry.subcategoryId);
    setSearchQuery('');
    selectItem(entry.item);
  };

  const navigateTo = (view: AppView) => {
    setCurrentView(view);
    if (typeof window !== 'undefined' && window.innerWidth <= 768) {
      setSidebarCollapsed(true);
    }
    if (window.location.pathname !== '/') {
      router.push('/');
    }
  };

  const goHome = () => {
    setSelectedItem(null);
    setCurrentView('calculator');
    setExpandedCat(null);
    setExpandedSub(null);
    if (window.location.pathname !== '/') router.push('/');
  };

  return (
    <aside className={clsx(styles.sidebar, sidebarCollapsed && styles.sidebarCollapsed, !initialMobileCollapseApplied && styles.mobileCollapsePending)}>
      {sidebarCollapsed ? (
        <button type="button" className={styles.brandIcon} onClick={() => setSidebarCollapsed(false)} aria-label={t(locale, 'expandSidebar')} title={t(locale, 'expandSidebar')}>
          <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 2L15.09 8.26L22 9.27L17 14.14L18.18 21.02L12 17.77L5.82 21.02L7 14.14L2 9.27L8.91 8.26L12 2Z" fill="currentColor" />
          </svg>
        </button>
      ) : (
      <>
      <div className={styles.brand}>
        <span className={styles.brandMark} aria-hidden="true">
          <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 2L15.09 8.26L22 9.27L17 14.14L18.18 21.02L12 17.77L5.82 21.02L7 14.14L2 9.27L8.91 8.26L12 2Z" fill="currentColor" />
          </svg>
        </span>
        <button type="button" className={styles.brandText} onClick={goHome} aria-label="Ir al inicio de Hearthforge">
          <span className={styles.brandName}>HEARTHFORGE</span>
          <span className={styles.brandVersion}>✦ BETA ✦</span>
        </button>
        <button
          className={styles.headerAction}
          onClick={() => setSidebarCollapsed(true)}
          aria-label={t(locale, 'collapseSidebar')}
          title={t(locale, 'collapseSidebar')}
        >
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 2L15.09 8.26L22 9.27L17 14.14L18.18 21.02L12 17.77L5.82 21.02L7 14.14L2 9.27L8.91 8.26L12 2Z" fill="currentColor" />
          </svg>
        </button>
      </div>

      <div className={styles.tabs}>
        <button
          className={clsx(styles.tab, currentView === 'calculator' && !selectedItem && styles.tabActive)}
          onClick={goHome}
        >
          {locale === 'es' ? 'BENEFICIOS' : 'PROFITS'}
        </button>
        <button
          className={clsx(styles.tab, currentView === 'planner' && styles.tabActive)}
          onClick={() => navigateTo('planner')}
        >
          {t(locale, 'taller')}
          </button>
        </div>

      <div className={styles.searchWrap}>
        <div className={styles.searchInputShell}>
          <SearchIcon size={15} />
          <input
            className={styles.searchInput}
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            placeholder={selectedTreeItem ? '' : searchPlaceholder}
          />
          {searchQuery && (
            <button
              type="button"
              className={styles.searchClear}
              onClick={() => setSearchQuery('')}
              aria-label={locale === 'es' ? 'Limpiar busqueda' : 'Clear search'}
              title={locale === 'es' ? 'Limpiar busqueda' : 'Clear search'}
            >
              <CloseIcon size={13} />
            </button>
          )}
        </div>

        {searchQuery && (
          <div className={styles.searchResults}>
            {searchResults.length > 0 ? searchResults.map((entry) => (
              <button
                key={entry.item.id}
                type="button"
                className={styles.searchResult}
                onClick={() => selectSearchResult(entry)}
              >
                <span className={styles.searchResultName}>{entry.name}</span>
                <span className={styles.searchResultMeta}>
                  {entry.categoryName} / {entry.subcategoryName}
                </span>
              </button>
            )) : (
              <div className={styles.searchEmpty}>{noSearchResults}</div>
            )}
          </div>
        )}
      </div>

      <div className={styles.categoryLabel}>{t(locale, 'chooseItemToCraft')}</div>

      <div className={styles.categoryList}>
        {CATEGORIES.map((cat) => {
          const isExpanded = expandedCat === cat.id;
          return (
            <div key={cat.id} className={styles.catWrapper}>
              <button
                type="button"
                className={clsx(styles.catRow, isExpanded && styles.catRowActive)}
                onClick={() => toggleCat(cat.id)}
                aria-expanded={isExpanded}
              >
                <div className={styles.catLeft}>
                  <span className={styles.catIcon}>{ICON_MAP[cat.icon] || cat.icon}</span>
                  <span className={styles.catName}>{getCategoryName(cat, locale)}</span>
                </div>
                <span className={styles.catArrow}>{isExpanded ? 'v' : '>'}</span>
              </button>

              {isExpanded && (
                <div className={styles.subcategoryList}>
                  {cat.subcategories.map((sub: Subcategory) => {
                    const isSubExpanded = expandedSub === sub.id;
                    return (
                      <div key={sub.id} className={styles.subWrapper}>
                        <button
                          type="button"
                          className={clsx(styles.subRow, isSubExpanded && styles.subRowActive)}
                          onClick={() => toggleSub(sub.id)}
                          aria-expanded={isSubExpanded}
                        >
                          <span>{getSubcategoryName(sub, locale)}</span>
                          <span className={styles.catArrow}>{isSubExpanded ? 'v' : '>'}</span>
                        </button>

                        {isSubExpanded && sub.items.map((item: TreeItem) => (
                          <button
                            type="button"
                            key={item.id}
                            className={clsx(styles.itemRow, selectedTreeItem?.id === item.id && styles.itemRowActive)}
                            onClick={() => selectItem(item)}
                            aria-current={selectedTreeItem?.id === item.id ? 'page' : undefined}
                          >
                            {getTreeItemName(item, locale)}
                          </button>
                        ))}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className={styles.footer}>
        <button
          className={styles.footerBtnMain}
          onClick={() => {
            if (typeof window !== 'undefined' && window.innerWidth <= 768) {
              setSidebarCollapsed(true);
            }
            router.push('/database');
          }}
        >
          <DatabaseIcon size={18} /> {t(locale, 'database')}
        </button>
        <button className={styles.footerBtnGray} onClick={() => setSettingsOpen(prev => !prev)}>
          <SettingsIcon size={18} /> {t(locale, 'settings')}
        </button>

        {settingsOpen && (
          <div className={styles.settingsPanel}>
            <div className={styles.settingsHeader}>{t(locale, 'calculatorSettings')}</div>

            <div className={styles.settingsBlock}>
              <div className={styles.settingsLabel}>
                <LangIcon size={14} />
                <span>{t(locale, 'interfaceLanguage')}</span>
              </div>
              <div className={styles.modeSwitch}>
                <button
                  className={clsx(styles.modeBtn, locale === 'es' && styles.modeBtnActive)}
                  onClick={() => setCalculatorPreferences(prev => ({ ...prev, locale: 'es' }))}
                >
                  {t(locale, 'spanish')}
                </button>
                <button
                  className={clsx(styles.modeBtn, locale === 'en' && styles.modeBtnActive)}
                  onClick={() => setCalculatorPreferences(prev => ({ ...prev, locale: 'en' }))}
                >
                  {t(locale, 'english')}
                </button>
              </div>
            </div>

            <div className={styles.settingsBlock}>
              <div className={styles.settingsLabel}>
                <span>{t(locale, 'theme')}</span>
              </div>
              <div className={styles.themeRow}>
                {(['mochi', 'midnight', 'matcha', 'sakura'] as const).map((tName) => (
                  <button
                    key={tName}
                    className={clsx(styles.themeBtn, theme === tName && styles.themeBtnActive, tName === 'sakura' && 'btn-sakura')}
                    onClick={() => setTheme(tName)}
                  >
                    <span className={styles.themeSwatch} data-theme={tName} />
                    {t(locale, tName)}
                  </button>
                ))}
              </div>
            </div>

            <div className={styles.settingsBlock}>
              <div className={styles.settingsLabel}>
                <PanelIcon size={14} side="left" />
                <span>{t(locale, 'navigationMode')}</span>
              </div>
              <div className={styles.modeSwitch}>
                <button
                  className={clsx(styles.modeBtn, !sidebarCollapsed && styles.modeBtnActive)}
                  onClick={() => setSidebarCollapsed(false)}
                >
                  {t(locale, 'expandedSidebar')}
                </button>
                <button
                  className={styles.modeBtn}
                  onClick={() => setSidebarCollapsed(true)}
                >
                  {t(locale, 'compactSidebar')}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
      </>
      )}
    </aside>
  );
}
