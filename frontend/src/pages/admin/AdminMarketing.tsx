import { useEffect, useState, useCallback } from 'react';
import { getAdminAnalytics } from '../../api/admin.api';
import type { AdminAnalyticsData } from '../../api/admin.api';
import { useAdminConfig } from '../../hooks/useAdminConfig';

function copyToClipboard(text: string): boolean {
  try {
    navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export default function AdminMarketing() {
  const { features, config } = useAdminConfig();
  const [data, setData] = useState<AdminAnalyticsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    getAdminAnalytics({})
      .then(setData)
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Ошибка загрузки');
        setData(null);
      })
      .finally(() => setLoading(false));
  }, []);

  if (loading && !data) {
    return <div style={{ color: 'var(--text-secondary)' }}>Загрузка…</div>;
  }
  if (error) {
    return <div className="admin-error">{error}</div>;
  }

  const marketing = data?.marketing;
  if (!marketing) {
    return <div style={{ color: 'var(--text-secondary)' }}>Нет данных. All marketing metrics calculated server-side.</div>;
  }

  const cohort = marketing.cohortAnalysis ?? [];
  const funnel = marketing.funnel ?? [];
  const noOrdersPercent = marketing.clientsWithoutOrdersPercent ?? 0;
  const cac = marketing.cacPlaceholder;

  const trafficLinks = config?.trafficLinks ?? [];
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const handleCopy = useCallback((code: string, url: string) => {
    if (copyToClipboard(url)) {
      setCopiedId(code);
      setTimeout(() => setCopiedId(null), 1500);
    }
  }, []);

  return (
    <div className="admin-page">
      <div style={{ fontSize: '13px', color: 'var(--text-secondary)', marginBottom: '12px' }}>
        Все показатели (LTV, воронка, когорты) считаются на сервере по заказам и пользователям.
      </div>

      {trafficLinks.length > 0 && (
        <div className="admin-card" style={{ marginBottom: '20px' }}>
          <div className="admin-card-title">Ссылки для каналов</div>
          <p style={{ fontSize: '12px', color: 'var(--text-tertiary)', marginTop: 0, marginBottom: '12px' }}>
            Используйте эти ссылки в постах, рекламе и QR-кодах. Источник сохранится при первом заказе и будет виден в отчётах.
          </p>
          <div className="admin-traffic-links">
            {trafficLinks.map((link) => (
              <div key={link.code} className="admin-traffic-link-row">
                <div className="admin-traffic-link-info">
                  <span className="admin-traffic-link-label">{link.label}</span>
                  {link.hint && <span className="admin-traffic-link-hint">{link.hint}</span>}
                </div>
                <div className="admin-traffic-link-url-wrap">
                  <code className="admin-traffic-link-url">{link.url}</code>
                  <button
                    type="button"
                    className="admin-btn admin-btn-secondary admin-btn-sm"
                    onClick={() => handleCopy(link.code, link.url)}
                    title="Копировать"
                  >
                    {copiedId === link.code ? '✓ Скопировано' : 'Копировать'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))', gap: '12px', marginBottom: '20px' }}>
        <div className="admin-card">
          <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '4px' }}>Повторные покупки</div>
          <div style={{ fontSize: '20px', fontWeight: 600 }}>{marketing.repeatPurchasesPercent.toFixed(1)}%</div>
        </div>
        <div className="admin-card">
          <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '4px' }}>Ср. заказов на клиента</div>
          <div style={{ fontSize: '20px', fontWeight: 600 }}>{marketing.avgOrdersPerClient.toFixed(2)}</div>
        </div>
        <div className="admin-card">
          <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '4px' }}>LTV</div>
          <div style={{ fontSize: '20px', fontWeight: 600 }}>{marketing.ltv.toLocaleString('ru-RU')} ₽</div>
        </div>
        <div className="admin-card">
          <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '4px' }}>% без заказов</div>
          <div style={{ fontSize: '11px', color: 'var(--text-tertiary)', marginBottom: '4px' }}>Доля зарегистрированных, кто ни разу не оформил заказ</div>
          <div style={{ fontSize: '20px', fontWeight: 600 }}>{noOrdersPercent.toFixed(1)}%</div>
        </div>
        {cac != null && (
          <div className="admin-card">
            <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '4px' }}>CAC (расходы)</div>
            <div style={{ fontSize: '20px', fontWeight: 600 }}>{cac > 0 ? `${cac.toLocaleString('ru-RU')} ₽` : '—'}</div>
          </div>
        )}
      </div>

      {features?.funnel !== false && funnel.length > 0 && (
        <div className="admin-card" style={{ marginBottom: '16px' }}>
          <div className="admin-card-title">Воронка</div>
          <p style={{ fontSize: '12px', color: 'var(--text-tertiary)', marginBottom: '10px', marginTop: '0' }}>
            Доля пользователей на каждом этапе пути до заказа.
          </p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            {funnel.map((step) => (
              <div key={step.label} style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                <span style={{ width: '140px', fontSize: '13px' }}>{step.label}</span>
                <div
                  style={{
                    flex: 1,
                    height: '24px',
                    borderRadius: '6px',
                    backgroundColor: 'var(--color-accent-light)',
                    width: `${step.percent}%`,
                    minWidth: step.percent > 0 ? '24px' : '0',
                  }}
                />
                <span style={{ fontSize: '13px', color: 'var(--text-secondary)', minWidth: '80px' }}>
                  {step.count} ({step.percent.toFixed(1)}%)
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {features?.cohorts !== false && cohort.length > 0 && (
        <div className="admin-card" style={{ marginBottom: '16px' }}>
          <div className="admin-card-title">Когортный анализ (% повторный заказ по месяцу регистрации)</div>
          <p style={{ fontSize: '12px', color: 'var(--text-tertiary)', marginBottom: '10px', marginTop: '0' }}>
            Доля клиентов, сделавших повторный заказ, по месяцу первой регистрации.
          </p>
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th className="admin-th">Месяц</th>
                  <th className="admin-th admin-num">Регистраций</th>
                  <th className="admin-th admin-num">Повторных</th>
                  <th className="admin-th admin-num">%</th>
                </tr>
              </thead>
              <tbody>
                {cohort.map((row) => (
                  <tr key={row.cohortMonth}>
                    <td className="admin-td">{row.cohortMonth}</td>
                    <td className="admin-td admin-num">{row.cohortSize}</td>
                    <td className="admin-td admin-num">{row.repeatCount}</td>
                    <td className="admin-td admin-num">{row.repeatPercent.toFixed(1)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {marketing.usersBySourcePercent?.length ? (
        <div className="admin-card">
          <div className="admin-card-title">% пользователей по источникам</div>
          <p style={{ fontSize: '12px', color: 'var(--text-tertiary)', marginTop: '0', marginBottom: '10px' }}>
            Источник берётся из первого заказа или из start_param при переходе в бота (например <code style={{ fontSize: '11px' }}>t.me/YourBot?start=rsya</code>, <code style={{ fontSize: '11px' }}>start=vk</code>, <code style={{ fontSize: '11px' }}>start=qr</code>). Чтобы видеть РСЯ, ВК, QR и др., используйте разные start-параметры в ссылках.
          </p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {marketing.usersBySourcePercent.map((s) => (
              <div key={s.source} style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                <span style={{ width: '120px', fontSize: '13px' }}>{s.source}</span>
                <div
                  style={{
                    flex: 1,
                    height: '20px',
                    borderRadius: '4px',
                    backgroundColor: 'var(--color-accent-light)',
                    width: `${s.percent}%`,
                    minWidth: s.percent > 0 ? '20px' : '0',
                  }}
                />
                <span style={{ fontSize: '13px', color: 'var(--text-secondary)' }}>
                  {s.count} ({s.percent.toFixed(1)}%)
                </span>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
