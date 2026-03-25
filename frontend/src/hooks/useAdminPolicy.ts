import { useMemo } from 'react';
import { useAdminConfig } from './useAdminConfig';

export function useAdminPolicy() {
  const { config, loading, error } = useAdminConfig();
  const role = config?.role ?? null;
  const features = config?.features ?? null;

  return useMemo(() => {
    const isOwner = role === 'owner';
    const isManager = role === 'manager';
    const isViewer = role === 'viewer';
    const canViewAdmin = Boolean(config);
    const canViewForecast = canViewAdmin && (isOwner || isManager || isViewer) && features?.forecast !== false;
    const canRunFloriaSync = canViewAdmin && isOwner;
    const canExport = canViewAdmin && (isOwner || isManager);
    const canExportXlsx = canViewAdmin && isOwner && features?.exportXlsx !== false;
    const canViewDiagnostics = canViewAdmin && (isOwner || isManager);
    const canUseLegacyExports = canExport && !isViewer;

    return {
      loading,
      error,
      role,
      isOwner,
      isManager,
      isViewer,
      canViewAdmin,
      canViewForecast,
      canRunFloriaSync,
      canExport,
      canExportXlsx,
      canViewDiagnostics,
      canUseLegacyExports,
      isReadOnly: isViewer,
    };
  }, [config, loading, error, role, features, features?.forecast, features?.exportXlsx]);
}
