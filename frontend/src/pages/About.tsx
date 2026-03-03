import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import WebApp from '@twa-dev/sdk';
import { useCustomerConfig } from '../hooks/useCustomerConfig';
import { BottomNavigation } from '../components/BottomNavigation';
import { AppFooter } from '../components/AppFooter';

export default function AboutPage() {
  const navigate = useNavigate();
  const { config } = useCustomerConfig();

  useEffect(() => {
    WebApp.MainButton.hide();
  }, []);

  return (
    <div style={{ 
      minHeight: '100vh', 
      backgroundColor: 'var(--bg-main)',
      paddingBottom: '120px'
    }}>
      {/* Заголовок с кнопкой назад */}
      <div style={{
        backgroundColor: 'var(--bg-secondary)',
        padding: '12px 16px',
        color: 'var(--text-primary)',
        display: 'flex',
        alignItems: 'center',
        gap: '12px',
        borderBottom: '1px solid var(--border-light)'
      }}>
        <button
          onClick={(e) => {
            e.preventDefault();
            navigate('/catalog', { replace: false });
          }}
          style={{
            background: 'none',
            border: 'none',
            cursor: 'pointer',
            padding: '4px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center'
          }}
        >
          <svg 
            width="20" 
            height="20" 
            viewBox="0 0 24 24" 
            fill="none" 
            stroke="currentColor"
            strokeWidth="2.5" 
            strokeLinecap="round" 
            strokeLinejoin="round"
          >
            <path d="M19 12H5M12 19l-7-7 7-7"/>
          </svg>
        </button>
        <div style={{ fontSize: '16px', fontWeight: 'bold', flex: 1 }}>
          О нас
        </div>
      </div>

      <div className="container" style={{ paddingTop: '20px' }}>
      
      <div style={{ 
        padding: '20px',
        backgroundColor: 'var(--bg-secondary)',
        borderRadius: '12px',
        marginBottom: '20px'
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '12px' }}>
          <img
            src="/brand-logo.png"
            alt={config?.brand?.displayName || 'Бери Охапку'}
            style={{
              width: '48px',
              height: '48px',
              borderRadius: '12px',
              objectFit: 'cover',
              backgroundColor: 'var(--bg-surface)',
              border: '1px solid rgba(215, 149, 176, 0.2)'
            }}
          />
          <h2 style={{ margin: 0, fontSize: '18px', color: 'var(--text-primary)' }}>
          {config?.brand?.displayName || 'Говорящие цветы'}
          </h2>
        </div>
        <p style={{ marginBottom: '10px', lineHeight: '1.6', color: 'var(--text-secondary)' }}>
          Сервис доставки цветов в {config?.delivery?.city || 'Чебоксарах'}. Работаем по московскому времени {config?.delivery?.workingHours || '09:00–21:00'}. Доставляем в течение {config?.delivery?.avgTime || '1–2 часов'} после готовности заказа по городу и ближайшим районам.
        </p>
        <p style={{ margin: 0, color: 'var(--text-primary)', fontWeight: 500 }}>
          Оформляйте заказы в боте {config?.brand?.botName || 'BeriOhapkuBot'} — отвечаем быстро.
        </p>
      </div>

      <div style={{ marginTop: '24px' }}>
        <h2 style={{ marginBottom: '12px', fontSize: '18px', color: 'var(--text-primary)' }}>Контакты</h2>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', color: 'var(--text-primary)', fontSize: '14px' }}>
          <div><strong>Телефон:</strong> <a href={`tel:${config?.contacts?.phone || '+79603068713'}`} style={{ color: 'var(--text-primary)' }}>{config?.contacts?.phone || '8-960-306-87-13'}</a></div>
          {config?.contacts?.email && <div><strong>Email:</strong> <a href={`mailto:${config?.contacts?.email}`} style={{ color: 'var(--text-primary)' }}>{config?.contacts?.email}</a></div>}
          <div><strong>Адрес:</strong> {config?.contacts?.address || 'г. Чебоксары, ул. Университетская, 38/3'}</div>
          <div><strong>График:</strong> {config?.contacts?.workHours || 'ежедневно 09:00–21:00'}</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', marginTop: '4px' }}>
            <span style={{ fontWeight: 600 }}>Социальные сети:</span>
            {config?.contacts?.social?.telegram && (
              <a href={config.contacts.social.telegram} target="_blank" rel="noreferrer" style={{ color: 'var(--text-secondary)' }}>Telegram</a>
            )}
            {config?.contacts?.social?.instagram && (
              <a href={config.contacts.social.instagram} target="_blank" rel="noreferrer" style={{ color: 'var(--text-secondary)' }}>Instagram</a>
            )}
            {config?.contacts?.social?.vk && (
              <a href={config.contacts.social.vk} target="_blank" rel="noreferrer" style={{ color: 'var(--text-secondary)' }}>VK</a>
            )}
          </div>
          {config?.contacts?.links?.yandexMaps && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', marginTop: '4px' }}>
              <span style={{ fontWeight: 600 }}>Ссылки:</span>
              <a href={config.contacts.links.yandexMaps} target="_blank" rel="noreferrer" style={{ color: 'var(--text-secondary)' }}>Яндекс.Карты</a>
            </div>
          )}
        </div>
      </div>

      <div style={{ marginTop: '24px' }}>
        <h2 style={{ marginBottom: '12px', fontSize: '18px', color: 'var(--text-primary)' }}>Доставка</h2>
        <div style={{ backgroundColor: 'var(--bg-secondary)', borderRadius: '12px', padding: '16px', border: '1px solid var(--color-accent-transparent)' }}>
          <div style={{ marginBottom: '8px', fontWeight: 600, color: 'var(--text-primary)' }}>
            Стоимость по зонам (все времена указаны по Москве):
          </div>
          <ul style={{ margin: '0 0 12px 16px', padding: 0, color: 'var(--text-primary)', lineHeight: 1.5 }}>
            {(config?.delivery?.zones || [
              { name: 'Чебоксары', price: 'бесплатно' },
              { name: 'Новый город', price: '300 ₽' },
              { name: 'Новочебоксарск', price: '400 ₽' },
              { name: 'Кугеси', price: '400 ₽' },
              { name: 'Лапсары', price: '400 ₽' },
              { name: 'Другие районы', price: 'по договорённости с менеджером' },
            ]).map((zone) => (
              <li key={`${zone.name}-${zone.price}`}>{zone.name} — {zone.price}</li>
            ))}
          </ul>
          <div style={{ color: 'var(--text-secondary)', fontSize: '14px' }}>
            • Рабочие часы доставки по московскому времени: {config?.delivery?.workingHours || '09:00–21:00'}.<br/>
            • Доставка вне этих часов (после {config?.delivery?.afterHoursStart || '21:00'} МСК): доплата {config?.delivery?.afterHoursFee || '500 ₽'}, возможность и время согласовываются с менеджером. Заказ не отклоняется.<br/>
            • Среднее время доставки после готовности заказа: {config?.delivery?.avgTime || '1–2 часа'}.<br/>
            {(config?.delivery?.notes || ['Заказы с доставкой в ночные часы оформляйте до 21:00 по московскому времени.', 'Минимальной суммы заказа нет.']).map((note) => (
              <span key={note}>• {note}<br/></span>
            ))}
          </div>
        </div>
      </div>

      <div style={{ marginTop: '24px' }}>
        <h2 style={{ marginBottom: '12px', fontSize: '18px', color: 'var(--text-primary)' }}>Самовывоз</h2>
        <div style={{ backgroundColor: 'var(--bg-secondary)', borderRadius: '12px', padding: '16px', border: '1px solid var(--border-light)', color: 'var(--text-primary)' }}>
          <div style={{ marginBottom: '8px' }}><strong>Адрес:</strong> {config?.pickup?.address || 'ул. Университетская, 38 к. 3, Чебоксары, 428034'}</div>
          <div style={{ marginBottom: '8px' }}><strong>Время работы точки:</strong> {config?.pickup?.hours || '09:00–21:00'}</div>
          <div style={{ color: 'var(--text-secondary)', fontSize: '14px' }}>
            {config?.pickup?.note || 'Подробные инструкции по самовывозу уточняются — менеджер напишет после оформления заказа.'}
          </div>
        </div>
      </div>

      <div style={{ marginTop: '24px' }}>
        <h2 style={{ marginBottom: '12px', fontSize: '18px', color: 'var(--text-primary)' }}>Бонусы и оплата</h2>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div style={{ backgroundColor: 'var(--bg-secondary)', borderRadius: '12px', padding: '14px', border: '1px solid var(--color-accent-transparent)', color: 'var(--text-primary)' }}>
            <div style={{ fontWeight: 600, marginBottom: '6px' }}>{config?.bonuses?.title || 'Бонусная программа'}</div>
            <ul style={{ margin: '0 0 0 16px', padding: 0, color: 'var(--text-primary)', lineHeight: 1.5 }}>
              {(config?.bonuses?.rules || [
                'Начисляем 5% от суммы заказа.',
                'Начисление не распространяется на оплату доставки.',
                'Списание до 10% от суммы заказа (не действует на акции).',
                'Списывать можно только на товары, доставку бонусами не оплачиваем.',
                'Минимальной суммы для начисления/списания нет.',
                'Округляем начисление вверх до целого рубля.',
              ]).map((rule) => (
                <li key={rule}>{rule}</li>
              ))}
            </ul>
            {typeof config?.bonuses?.welcomeBonus === 'number' && (
              <div style={{ marginTop: '10px', fontSize: '13px', color: 'var(--text-secondary)' }}>
                Приветственный бонус: <strong style={{ color: 'var(--text-primary)' }}>{config.bonuses.welcomeBonus} ₽</strong> (начисляется один раз).
              </div>
            )}
            {Array.isArray(config?.bonuses?.tiers) && config.bonuses.tiers.length > 0 && (
              <div style={{ marginTop: '12px' }}>
                <div style={{ fontWeight: 600, marginBottom: '6px' }}>Категории клиентов</div>
                <ul style={{ margin: '0 0 0 16px', padding: 0, color: 'var(--text-primary)', lineHeight: 1.5 }}>
                  {config.bonuses.tiers.map((tier) => (
                    <li key={`${tier.title}-${tier.fromTotalSpent}`}>
                      {tier.title}: кэшбек {tier.cashbackPercent}% (от {tier.fromTotalSpent.toLocaleString('ru-RU')} ₽)
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
          <div style={{ backgroundColor: 'var(--bg-secondary)', borderRadius: '12px', padding: '14px', border: '1px solid var(--border-light)', color: 'var(--text-primary)' }}>
            <div style={{ fontWeight: 600, marginBottom: '6px' }}>{config?.payments?.title || 'Способы оплаты'}</div>
            <ul style={{ margin: '0 0 0 16px', padding: 0, color: 'var(--text-primary)', lineHeight: 1.5 }}>
              {(config?.payments?.methods || [
                'Наличные при получении.',
                'Оплата по реквизитам карты.',
              ]).map((method) => (
                <li key={method}>{method}</li>
              ))}
            </ul>
          </div>
        </div>

        <div style={{ marginTop: '20px', textAlign: 'center' }}>
          <button
            type="button"
            onClick={() => navigate('/rules')}
            style={{
              background: 'none',
              border: 'none',
              color: 'var(--color-accent)',
              fontSize: '14px',
              cursor: 'pointer',
              textDecoration: 'underline',
            }}
          >
            📄 Правила и политика конфиденциальности
          </button>
        </div>
      </div>
      </div>

      <AppFooter />
      <BottomNavigation />
    </div>
  );
}
