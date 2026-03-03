import { useState, useEffect, useCallback } from 'react';

const STORAGE_KEY = 'admin_layout_compact';

export function useAdminLayoutMode(): { compact: boolean; setCompact: (v: boolean) => void } {
  const [compact, setCompactState] = useState(() => {
    try {
      return localStorage.getItem(STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, String(compact));
    } catch {
      // ignore
    }
  }, [compact]);

  const setCompact = useCallback((v: boolean) => setCompactState(v), []);

  return { compact, setCompact };
}
