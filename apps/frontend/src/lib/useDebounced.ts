'use client';

import { useEffect, useState } from 'react';

/** Returns `value` once it has stopped changing for `ms` milliseconds (search-as-you-type). */
export function useDebounced<T>(value: T, ms = 300) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}
