'use client';

import { useEffect, useState } from 'react';
import { formatPriceAge, getPriceFreshness } from '@/lib/api';
import styles from './PriceAge.module.css';

const clockListeners = new Set<() => void>();
let clockInterval: ReturnType<typeof setInterval> | undefined;

function subscribeToAgeClock(listener: () => void) {
  clockListeners.add(listener);
  if (!clockInterval) {
    clockInterval = setInterval(() => clockListeners.forEach((notify) => notify()), 30_000);
  }
  return () => {
    clockListeners.delete(listener);
    if (clockListeners.size === 0 && clockInterval) {
      clearInterval(clockInterval);
      clockInterval = undefined;
    }
  };
}

type Props = {
  timestamp?: string;
  locale: 'es' | 'en';
  prefix?: string;
  city?: string;
  source?: string;
  region?: string;
};

export default function PriceAge({ timestamp, locale, prefix, city, source, region }: Props) {
  const [, setClock] = useState(0);
  useEffect(() => {
    return subscribeToAgeClock(() => setClock((value) => value + 1));
  }, []);

  const freshness = getPriceFreshness(timestamp);
  const age = formatPriceAge(timestamp, locale);
  return (
    <span className={`${styles.age} ${styles[freshness]}`} title={timestamp || undefined}>
      {prefix ? `${prefix} · ` : ''}{age}{city ? ` · ${city}` : ''}{source ? ` · ${source}` : ''}{region ? ` · ${region.toUpperCase()}` : ''}
    </span>
  );
}
