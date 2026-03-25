import { useState, useRef, useEffect } from 'react';
import { useVirtualizer, type VirtualItem } from '@tanstack/react-virtual';
import { useAdminUsers, AdminUsersSortBy } from '../../hooks/useAdminUsers';
import type { AdminUser } from '../../api/admin.api';

const VIRTUAL_THRESHOLD = 500;
const ROW_HEIGHT = 44;

function maskPhone(phone: string | null): string {
  if (!phone || !phone.trim()) return '—';
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 4) return '***';
  return `***${digits.slice(-4)}`;
}

function UserTableRow({ u, mask, style }: { u: AdminUser; mask: boolean; style?: React.CSSProperties }) {
  const [hover, setHover] = useState(false);
  const phoneDisplay = !u.phone ? '—' : (mask && !hover ? maskPhone(u.phone) : u.phone);

  return (
    <tr
      style={style}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      className="admin-table-row"
    >
      <td className="admin-td">{u.name ?? '—'}</td>
      <td className="admin-td admin-phone" title={mask ? 'Наведите для показа' : undefined}>
        {phoneDisplay}
      </td>
      <td className="admin-td">
        {u.telegramUsername ? (
          <a href={`https://t.me/${u.telegramUsername}`} target="_blank" rel="noopener noreferrer" className="admin-link">
            @{u.telegramUsername}
          </a>
        ) : (
          '—'
        )}
      </td>
      <td className="admin-td admin-mono">{u.telegramId}</td>
      <td className="admin-td">{u.createdAt.slice(0, 10)}</td>
      <td className="admin-td admin-num">{u.orderCount}</td>
      <td className="admin-td admin-num">{u.totalSum.toLocaleString('ru-RU')} ₽</td>
      <td className="admin-td admin-num">{u.bonusBalance.toLocaleString('ru-RU')}</td>
    </tr>
  );
}

function TableSkeleton() {
  return (
    <div className="admin-skeleton-table">
      {[1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
        <div key={i} className="admin-skeleton-row">
          <div className="admin-skeleton-cell" style={{ width: '14%' }} />
          <div className="admin-skeleton-cell" style={{ width: '12%' }} />
          <div className="admin-skeleton-cell" style={{ width: '12%' }} />
          <div className="admin-skeleton-cell" style={{ width: '12%' }} />
          <div className="admin-skeleton-cell" style={{ width: '10%' }} />
          <div className="admin-skeleton-cell" style={{ width: '10%' }} />
          <div className="admin-skeleton-cell" style={{ width: '12%' }} />
          <div className="admin-skeleton-cell" style={{ width: '10%' }} />
        </div>
      ))}
    </div>
  );
}

export default function AdminUsers() {
  const {
    users,
    pagination,
    loading,
    error,
    from,
    to,
    source,
    search,
    page,
    sortBy,
    sortOrder,
    setFrom,
    setTo,
    setSource,
    setSearch,
    setPage,
    setSort,
    resetFilters,
  } = useAdminUsers();
  const [compactView, setCompactView] = useState<boolean>(() => window.innerWidth <= 900);
  useEffect(() => {
    const onResize = () => setCompactView(window.innerWidth <= 900);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const hasFilters = Boolean(from || to || source || search);
  const empty = !loading && users.length === 0;
  const parentRef = useRef<HTMLDivElement>(null);
  const virtualizer = useVirtualizer({
    count: users.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 5,
  });

  const handleSort = (key: AdminUsersSortBy) => {
    const nextOrder = sortBy === key && sortOrder === 'desc' ? 'asc' : 'desc';
    setSort(key, nextOrder);
  };

  return (
    <div className="admin-page">
      <div className="admin-filters admin-filters-sticky">
        <input
          type="date"
          placeholder="От"
          value={from}
          onChange={(e) => setFrom(e.target.value)}
          className="admin-input admin-input-date"
        />
        <input
          type="date"
          placeholder="До"
          value={to}
          onChange={(e) => setTo(e.target.value)}
          className="admin-input admin-input-date"
        />
        <input
          type="text"
          placeholder="Источник"
          value={source}
          onChange={(e) => setSource(e.target.value)}
          className="admin-input admin-input-source"
        />
        <input
          type="text"
          placeholder="Поиск: телефон, @username"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="admin-input admin-input-search"
        />
        <button type="button" onClick={resetFilters} className="admin-btn admin-btn-secondary" disabled={!hasFilters} title="Сбросить фильтры">
          Сбросить
        </button>
      </div>

      {error && (
        <div className="admin-error">
          {error}
        </div>
      )}

      {loading && !users.length ? (
        <TableSkeleton />
      ) : empty ? (
        <div className="admin-empty">
          <p>Нет пользователей по заданным фильтрам</p>
          <p className="admin-empty-hint">Измените период, источник или поиск, либо сбросьте фильтры.</p>
          <button type="button" onClick={resetFilters} className="admin-btn admin-btn-primary">
            Сбросить фильтры
          </button>
        </div>
      ) : compactView ? (
        <div style={{ display: 'grid', gap: 10 }}>
          {users.map((u) => (
            <div key={u.id} className="admin-card">
              <div><strong>{u.name ?? '—'}</strong></div>
              <div>Телефон: {maskPhone(u.phone)}</div>
              <div>Telegram: {u.telegramUsername ? `@${u.telegramUsername}` : '—'}</div>
              <div>ID: {u.telegramId}</div>
              <div>Регистрация: {u.createdAt.slice(0, 10)}</div>
              <div>Заказов: {u.orderCount}</div>
              <div>Сумма: {u.totalSum.toLocaleString('ru-RU')} ₽</div>
              <div>Бонусы: {u.bonusBalance.toLocaleString('ru-RU')}</div>
            </div>
          ))}
        </div>
      ) : (
        <>
          <div
            ref={parentRef}
            className="admin-table-wrap"
            style={users.length > VIRTUAL_THRESHOLD ? { maxHeight: '70vh', overflow: 'auto' } : undefined}
          >
            <table className="admin-table">
              <thead>
                <tr>
                  <th className="admin-th">ФИО</th>
                  <th className="admin-th">Телефон</th>
                  <th className="admin-th">Telegram</th>
                  <th className="admin-th">telegram_id</th>
                  <th className="admin-th admin-th-sort" onClick={() => handleSort('created_at')}>
                    Регистрация {sortBy === 'created_at' && (sortOrder === 'desc' ? '↓' : '↑')}
                  </th>
                  <th className="admin-th admin-th-sort" onClick={() => handleSort('order_count')}>
                    Заказов {sortBy === 'order_count' && (sortOrder === 'desc' ? '↓' : '↑')}
                  </th>
                  <th className="admin-th admin-th-sort" onClick={() => handleSort('total_sum')}>
                    Сумма {sortBy === 'total_sum' && (sortOrder === 'desc' ? '↓' : '↑')}
                  </th>
                  <th className="admin-th admin-th-sort" onClick={() => handleSort('bonus_balance')}>
                    Бонусы {sortBy === 'bonus_balance' && (sortOrder === 'desc' ? '↓' : '↑')}
                  </th>
                </tr>
              </thead>
              <tbody
                style={
                  users.length > VIRTUAL_THRESHOLD
                    ? { height: `${virtualizer.getTotalSize()}px`, position: 'relative' }
                    : undefined
                }
              >
                {users.length > VIRTUAL_THRESHOLD
                  ? virtualizer.getVirtualItems().map((virtualRow: VirtualItem) => {
                      const u = users[virtualRow.index];
                      return (
                        <UserTableRow
                          key={u.id}
                          u={u}
                          mask
                          style={{
                            position: 'absolute',
                            top: 0,
                            left: 0,
                            width: '100%',
                            transform: `translateY(${virtualRow.start}px)`,
                            height: `${virtualRow.size}px`,
                          }}
                        />
                      );
                    })
                  : users.map((u) => (
                      <UserTableRow key={u.id} u={u} mask />
                    ))}
              </tbody>
            </table>
          </div>
          {pagination && pagination.totalPages > 1 && (
            <div className="admin-pagination">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage(page - 1)}
                className="admin-btn admin-btn-paginate"
              >
                Назад
              </button>
              <span className="admin-pagination-info">
                {page} / {pagination.totalPages} (всего {pagination.total})
              </span>
              <button
                type="button"
                disabled={page >= pagination.totalPages}
                onClick={() => setPage(page + 1)}
                className="admin-btn admin-btn-paginate"
              >
                Вперёд
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
