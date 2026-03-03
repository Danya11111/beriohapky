import { useEffect, useMemo, useState } from 'react';
import { Outlet, useNavigate, NavLink } from 'react-router-dom';
import WebApp from '@twa-dev/sdk';
import { getMe } from '../../api/users.api';
import { useAdminConfig } from '../../hooks/useAdminConfig';
import AdminErrorBoundary from './AdminErrorBoundary';
import './admin.css';

export default function AdminLayout() {
  const navigate = useNavigate();
  const { config: adminConfig } = useAdminConfig();
  const [status, setStatus] = useState<'loading' | 'forbidden' | 'ok'>('loading');

  // В Mini App при открытии админки запрашиваем полный экран (иначе может оставаться маленькое окно)
  useEffect(() => {
    try {
      if (typeof WebApp !== 'undefined' && WebApp.expand) {
        WebApp.expand();
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    getMe()
      .then((data) => {
        if (data.isAdmin) {
          setStatus('ok');
        } else {
          setStatus('forbidden');
        }
      })
      .catch(() => setStatus('forbidden'));
  }, []);

  if (status === 'loading') {
    return (
      <div style={{ padding: '24px', textAlign: 'center', color: 'var(--text-secondary)' }}>
        Загрузка…
      </div>
    );
  }

  if (status === 'forbidden') {
    return (
      <div
        style={{
          minHeight: '60vh',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '24px',
          color: 'var(--text-primary)',
        }}
      >
        <div style={{ fontSize: '18px', fontWeight: 600, marginBottom: '8px' }}>403</div>
        <div style={{ fontSize: '14px', color: 'var(--text-secondary)', marginBottom: '20px' }}>
          Доступ запрещён
        </div>
        <button
          type="button"
          onClick={() => navigate('/profile')}
          style={{
            padding: '12px 24px',
            borderRadius: '12px',
            border: 'none',
            backgroundColor: 'var(--color-accent)',
            color: 'var(--text-on-accent)',
            fontSize: '15px',
            cursor: 'pointer',
          }}
        >
          В профиль
        </button>
      </div>
    );
  }

  const isDark = typeof WebApp !== 'undefined' && WebApp.colorScheme === 'dark';

  const navItems = useMemo(
    () =>
      [
        { to: '/admin', label: 'Дашборд', icon: '◧', enabled: !!adminConfig?.access?.main && !!adminConfig?.modules?.dashboard },
        { to: '/admin/catalog', label: 'Каталог', icon: '✿', enabled: adminConfig?.access?.catalog !== false },
        { to: '/admin/users', label: 'Пользователи', icon: '◉', enabled: !!adminConfig?.access?.main && !!adminConfig?.modules?.users },
        { to: '/admin/export', label: 'Экспорт', icon: '⇩', enabled: !!adminConfig?.access?.main && !!adminConfig?.modules?.export },
        { to: '/admin/forecast', label: 'Прогноз', icon: '⌁', enabled: !!adminConfig?.access?.main && !!adminConfig?.modules?.forecast && adminConfig?.features?.forecast !== false },
      ].filter((item) => item.enabled),
    [adminConfig]
  );

  return (
    <div
      className="admin-layout-root"
      style={{ minHeight: '100vh', width: '100%', boxSizing: 'border-box', backgroundColor: 'var(--bg-main)' }}
      data-theme={isDark ? 'dark' : 'light'}
    >
      <div className="admin-topbar">
        <div style={{ display: 'flex', alignItems: 'center' }}>
          <button
            type="button"
            onClick={() => navigate('/profile')}
            aria-label="Назад в профиль"
            className="admin-back-btn"
          >
            <span aria-hidden>←</span>
          </button>
          <div>
            <div className="admin-topbar-title">Панель управления</div>
            <div className="admin-topbar-subtitle">Управление товарами и разделами</div>
          </div>
        </div>
      </div>
      <nav className="admin-nav-redesign" aria-label="Разделы админ-панели">
        {navItems.map((item) => (
          <NavLink key={item.to} to={item.to} end={item.to === '/admin'} className={({ isActive }) => `admin-nav-item ${isActive ? 'is-active' : ''}`}>
            <span className="admin-nav-item-icon" aria-hidden>
              {item.icon}
            </span>
            <span>{item.label}</span>
          </NavLink>
        ))}
      </nav>
      <main
        className="admin-content"
        style={{
          width: '100%',
          maxWidth: '100%',
          boxSizing: 'border-box',
        }}
      >
        <AdminErrorBoundary>
          <Outlet />
        </AdminErrorBoundary>
      </main>
    </div>
  );
}
