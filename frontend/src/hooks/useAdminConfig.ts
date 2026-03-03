// CHANGE: feature flags and role for admin UI (from GET /api/admin/config)
import { useEffect, useState } from 'react';
import { getAdminConfig, type AdminConfig } from '../api/admin.api';

export function useAdminConfig() {
  const [config, setConfig] = useState<AdminConfig | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    getAdminConfig()
      .then(setConfig)
      .catch(() => setConfig(null))
      .finally(() => setLoading(false));
  }, []);

  return { config, loading, features: config?.features ?? null, role: config?.role ?? 'owner' };
}
