export type AdminRole = 'owner' | 'manager' | 'viewer';

export const ADMIN_PERMISSIONS = {
  DASHBOARD_VIEW: 'admin.dashboard.view',
  USERS_VIEW: 'admin.users.view',
  USERS_EXPORT_CSV: 'admin.users.export.csv',
  USERS_EXPORT_XLSX: 'admin.users.export.xlsx',
  CATALOG_VIEW: 'admin.catalog.view',
  CATALOG_CREATE: 'admin.catalog.create',
  CATALOG_UPDATE: 'admin.catalog.update',
  CATALOG_DELETE: 'admin.catalog.delete',
  CATALOG_REORDER: 'admin.catalog.reorder',
  PROMOCODES_VIEW: 'admin.promocodes.view',
  PROMOCODES_CREATE: 'admin.promocodes.create',
  PROMOCODES_UPDATE: 'admin.promocodes.update',
  PROMOCODES_DELETE: 'admin.promocodes.delete',
  MARKETING_VIEW: 'admin.marketing.view',
  EXPORT_VIEW: 'admin.export.view',
  EXPORT_CSV: 'admin.export.csv',
  EXPORT_XLSX: 'admin.export.xlsx',
  FORECAST_VIEW: 'admin.forecast.view',
  AUDIT_VIEW: 'admin.audit.view',
  SETTINGS_VIEW: 'admin.settings.view',
} as const;

export type AdminPermission = (typeof ADMIN_PERMISSIONS)[keyof typeof ADMIN_PERMISSIONS];

const OWNER_PERMISSIONS: AdminPermission[] = Object.values(ADMIN_PERMISSIONS);
const MANAGER_PERMISSIONS: AdminPermission[] = [
  ADMIN_PERMISSIONS.DASHBOARD_VIEW,
  ADMIN_PERMISSIONS.USERS_VIEW,
  ADMIN_PERMISSIONS.USERS_EXPORT_CSV,
  ADMIN_PERMISSIONS.CATALOG_VIEW,
  ADMIN_PERMISSIONS.CATALOG_CREATE,
  ADMIN_PERMISSIONS.CATALOG_UPDATE,
  ADMIN_PERMISSIONS.CATALOG_DELETE,
  ADMIN_PERMISSIONS.CATALOG_REORDER,
  ADMIN_PERMISSIONS.PROMOCODES_VIEW,
  ADMIN_PERMISSIONS.PROMOCODES_CREATE,
  ADMIN_PERMISSIONS.PROMOCODES_UPDATE,
  ADMIN_PERMISSIONS.PROMOCODES_DELETE,
  ADMIN_PERMISSIONS.MARKETING_VIEW,
  ADMIN_PERMISSIONS.EXPORT_VIEW,
  ADMIN_PERMISSIONS.EXPORT_CSV,
  ADMIN_PERMISSIONS.FORECAST_VIEW,
];
const VIEWER_PERMISSIONS: AdminPermission[] = [
  ADMIN_PERMISSIONS.DASHBOARD_VIEW,
  ADMIN_PERMISSIONS.USERS_VIEW,
  ADMIN_PERMISSIONS.CATALOG_VIEW,
  ADMIN_PERMISSIONS.PROMOCODES_VIEW,
  ADMIN_PERMISSIONS.MARKETING_VIEW,
  ADMIN_PERMISSIONS.EXPORT_VIEW,
  ADMIN_PERMISSIONS.FORECAST_VIEW,
];

export const ROLE_PERMISSION_MATRIX: Record<AdminRole, AdminPermission[]> = {
  owner: OWNER_PERMISSIONS,
  manager: MANAGER_PERMISSIONS,
  viewer: VIEWER_PERMISSIONS,
};

export function getRolePermissions(role: AdminRole): AdminPermission[] {
  return ROLE_PERMISSION_MATRIX[role] ?? [];
}
