'use client';

import dynamic from 'next/dynamic';
import { useApp } from '@/lib/AppContext';

const Calculator = dynamic(() => import('@/components/Calculator'));
const Planner = dynamic(() => import('@/components/Planner'));
const ProfitFinder = dynamic(() => import('@/components/ProfitFinder'));

export default function Home() {
  const { hasHydratedStorage, selectedItem, currentView } = useApp();

  if (!hasHydratedStorage) {
    return (
      <main className="appHydrationShell" aria-busy="true">
        <h1>HEARTHFORGE</h1>
        <div className="appHydrationTable" aria-hidden="true">
          <div className="appHydrationHeader"><i /><i /><i /><i /></div>
          {Array.from({ length: 7 }, (_, index) => (
            <div className="appHydrationRow" key={index}>
              <i className="appHydrationItem" /><i /><i /><i />
            </div>
          ))}
        </div>
      </main>
    );
  }
  if (currentView === 'planner') return <Planner />;
  if (selectedItem && currentView === 'calculator') return <Calculator />;
  return <ProfitFinder />;
}
