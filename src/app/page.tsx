'use client';

import dynamic from 'next/dynamic';
import { useApp } from '@/lib/AppContext';

const Calculator = dynamic(() => import('@/components/Calculator'));
const Planner = dynamic(() => import('@/components/Planner'));
const ProfitFinder = dynamic(() => import('@/components/ProfitFinder'));

export default function Home() {
  const { hasHydratedStorage, selectedItem, currentView } = useApp();

  if (!hasHydratedStorage) return null;
  if (currentView === 'planner') return <Planner />;
  if (selectedItem && currentView === 'calculator') return <Calculator />;
  return <ProfitFinder />;
}
