import { ReactNode } from 'react';
import { useAdminConfig } from '../../hooks/useAdminConfig';

type ModuleKey = 'dashboard' | 'users' | 'export' | 'forecast';

const moduleTitle: Record<ModuleKey, string> = {
  dashboard: 'Дашборд',
  users: 'Пользователи',
  export: 'Экспорт',
  forecast: 'Прогноз',
};

export default function AdminAccessGate({
  moduleKey,
  requireAccess,
  children,
}: {
  moduleKey?: ModuleKey;
  requireAccess?: 'catalog' | 'main';
  children: ReactNode;
}) {
  const { config, loading, error, reload } = useAdminConfig();
  if (loading) {
    return <div className="admin-card">Проверка доступа...</div>;
  }

  if (!config) {
    return (
      <div className="admin-card admin-module-locked">
        <h2 className="admin-card-title">Не удалось загрузить настройки админ-панели</h2>
        <p>{error || 'Сервер не вернул конфигурацию доступа. Проверьте backend/.env и доступ к /api/admin/config.'}</p>
        <button type="button" className="admin-btn admin-btn-secondary" onClick={reload}>
          Повторить
        </button>
      </div>
    );
  }

  if (requireAccess && config?.access?.[requireAccess] === false) {
    return (
      <div className="admin-card admin-module-locked">
        <h2 className="admin-card-title">Доступ ограничен</h2>
        <p>
          У вас нет доступа к разделу <strong>{requireAccess === 'catalog' ? 'Каталог' : 'Дашборд и аналитика'}</strong>.
        </p>
      </div>
    );
  }

  if (!moduleKey) {
    return <>{children}</>;
  }

  if (!config?.modules?.[moduleKey]) {
    return (
      <div className="admin-card admin-module-locked">
        <h2 className="admin-card-title">Модуль недоступен</h2>
        <p>
          Раздел <strong>{moduleTitle[moduleKey]}</strong> отключен. Включите модуль в переменных окружения
          бэкенда (`ADMIN_MODULE_*`) после оплаты тарифа.
        </p>
      </div>
    );
  }

  return <>{children}</>;
}
