import { FormEvent, useMemo, useState } from 'react';
import { isAxiosError } from 'axios';
import { getAdminAuditLog, type AdminAuditLogEntry } from '../../api/admin.api';
import './admin.css';

function formatActionLabel(value: string | null): string {
  if (!value) return 'Прочее действие';
  return value
    .replace(/^admin\./, '')
    .replace(/\./g, ' / ')
    .replace(/_/g, ' ');
}

function formatEntityLabel(entry: AdminAuditLogEntry): string {
  const base = entry.entityType ? `Сущность: ${entry.entityType}` : 'Сущность: —';
  const id = entry.entityId ? `, ID ${entry.entityId}` : '';
  const label = entry.entityLabel ? `, ${entry.entityLabel}` : '';
  return `${base}${id}${label}`;
}

export default function AdminAuditLog() {
  const [filters, setFilters] = useState({
    actionType: '',
    entityType: '',
    from: '',
    to: '',
    q: '',
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [entries, setEntries] = useState<AdminAuditLogEntry[]>([]);

  const actionOptions = useMemo(
    () => [
      '',
      'admin.catalog.category.create',
      'admin.catalog.category.update',
      'admin.catalog.category.delete',
      'admin.catalog.category.reorder',
      'admin.catalog.product.create',
      'admin.catalog.product.update',
      'admin.catalog.product.delete',
      'admin.catalog.product.reorder',
      'admin.promocodes.create',
      'admin.promocodes.update',
      'admin.promocodes.delete',
      'admin.export.csv',
      'admin.export.period',
      'admin.export.users-report',
    ],
    []
  );

  const runSearch = async (e?: FormEvent) => {
    e?.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const data = await getAdminAuditLog({
        actionType: filters.actionType || undefined,
        entityType: filters.entityType || undefined,
        from: filters.from ? new Date(filters.from).toISOString() : undefined,
        to: filters.to ? new Date(filters.to).toISOString() : undefined,
        q: filters.q || undefined,
        limit: 100,
      });
      setEntries(data);
    } catch (err) {
      const apiMessage = isAxiosError(err)
        ? (err.response?.data as { error?: { message?: string } } | undefined)?.error?.message
        : undefined;
      setError(apiMessage || 'Не удалось загрузить журнал действий');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="admin-page">
      <div className="admin-section-header">
        <h2 className="admin-card-title">Журнал действий</h2>
        <button type="button" className="admin-btn admin-btn-secondary" onClick={() => runSearch()} disabled={loading}>
          {loading ? 'Обновление...' : 'Обновить'}
        </button>
      </div>

      <form className="admin-card admin-filters-grid" onSubmit={runSearch}>
        <label className="admin-field">
          <span className="admin-field-label">Тип действия</span>
          <select
            className="admin-input"
            value={filters.actionType}
            onChange={(e) => setFilters((prev) => ({ ...prev, actionType: e.target.value }))}
          >
            {actionOptions.map((item) => (
              <option key={item || 'all'} value={item}>
                {item ? formatActionLabel(item) : 'Все действия'}
              </option>
            ))}
          </select>
        </label>
        <label className="admin-field">
          <span className="admin-field-label">Сущность</span>
          <input
            className="admin-input"
            placeholder="category / product / promocode"
            value={filters.entityType}
            onChange={(e) => setFilters((prev) => ({ ...prev, entityType: e.target.value }))}
          />
        </label>
        <label className="admin-field">
          <span className="admin-field-label">С даты</span>
          <input className="admin-input" type="date" value={filters.from} onChange={(e) => setFilters((prev) => ({ ...prev, from: e.target.value }))} />
        </label>
        <label className="admin-field">
          <span className="admin-field-label">По дату</span>
          <input className="admin-input" type="date" value={filters.to} onChange={(e) => setFilters((prev) => ({ ...prev, to: e.target.value }))} />
        </label>
        <label className="admin-field admin-field-wide">
          <span className="admin-field-label">Поиск (ID, actor, причина, метка)</span>
          <input
            className="admin-input"
            placeholder="Например: 123456789 или rose"
            value={filters.q}
            onChange={(e) => setFilters((prev) => ({ ...prev, q: e.target.value }))}
          />
        </label>
        <div>
          <button type="submit" className="admin-btn admin-btn-primary" disabled={loading}>
            {loading ? 'Поиск...' : 'Применить фильтры'}
          </button>
        </div>
      </form>

      {error && <div className="admin-error">{error}</div>}

      <div className="admin-card">
        {entries.length === 0 ? (
          <div className="admin-field-hint">Нет записей. Примените фильтры или выполните действия в админке.</div>
        ) : (
          <div style={{ display: 'grid', gap: 10 }}>
            {entries.map((entry) => (
              <div key={entry.id} className="admin-card">
                <div style={{ fontWeight: 700 }}>{formatActionLabel(entry.actionType)}</div>
                <div>{formatEntityLabel(entry)}</div>
                <div>Админ: {entry.actorTelegramId || '—'}</div>
                <div>Статус: {entry.status === 'success' ? 'Успешно' : 'Ошибка'} ({entry.statusCode})</div>
                {entry.reason && <div>Причина: {entry.reason}</div>}
                <div>Когда: {new Date(entry.createdAt).toLocaleString('ru-RU')}</div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

