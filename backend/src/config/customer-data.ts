/**
 * Конфиг бренда и контактов. В production переопределяйте чувствительные значения через ENV:
 * ORDERS_GROUP_CHAT_ID, MANAGER_GROUP_CHAT_ID, MANAGER_TELEGRAM_IDS — не коммитьте реальные ID в публичный репозиторий.
 */
export const customerData = {
  // Используется: backend/bot (уведомления менеджеров, подтверждение оплаты). В prod задавайте ORDERS_GROUP_CHAT_ID / MANAGER_GROUP_CHAT_ID.
  managerGroupChatId: '-5219963496',

  // Используется: backend/bot (сообщение клиенту при отказе оплаты), frontend/Checkout
  managerPhone: '+7 951 998-29-98',

  // Используется: frontend/Home, frontend/About
  brand: {
    displayName: 'Бери Охапку',
    botName: 'BeriOhapkuBot',
    tagline: 'Свежие охапки цветов',
  },

  /** Ссылки для отслеживания источников трафика. Формат: https://t.me/<botUsername>?start=<code> */
  trafficSources: {
    /** Имя бота в Telegram (без @). Переопределяется через BOT_USERNAME в .env */
    botUsername: (typeof process !== 'undefined' && process.env?.BOT_USERNAME) || 'beriohapkubot',
    sources: [
      { code: 'vk', label: 'ВКонтакте', hint: 'Посты, реклама, группа' },
      { code: 'tg', label: 'TG-канал', hint: 'Посты в канале, закреплённая ссылка' },
      { code: 'site', label: 'Сайт', hint: 'Сайт, лендинг' },
      { code: 'qr', label: 'Офлайн QR', hint: 'QR-коды на витрине, флаерах' },
      { code: 'rsya', label: 'РСЯ', hint: 'Рекламная сеть Яндекса' },
      { code: 'direct', label: 'Яндекс.Директ', hint: 'Контекстная реклама' },
      { code: 'instagram', label: 'Instagram', hint: 'Профиль, сторис' },
      { code: 'referral', label: 'Сарафан', hint: 'Переход по рекомендации' },
      { code: 'other', label: 'Другое', hint: 'Прочие источники' },
    ] as const,
  },

  // Используется: frontend/About, backend/bot (тексты сообщений)
  contacts: {
    phone: '+7 951 998-29-98',
    email: '',
    address: 'г. Чебоксары, ул. Калинина, 86',
    workHours: 'ежедневно 09:00–20:00',
    social: {
      telegram: 'https://t.me/beriohapky',
      instagram: 'https://www.instagram.com/beriohapky?igsh=MWx0anFyMG12bXd1Yw==',
      vk: '',
    },
    links: {
      yandexMaps: '',
    },
  },

  // Используется: frontend/Checkout, frontend/About, backend/bot (тексты)
  delivery: {
    city: 'Чебоксары',
    /** Ссылка на канал для кнопки «Перейти в канал» */
    channelUrl: 'https://t.me/beriohapky',
    zones: [
      { name: 'Чебоксары', price: '350 ₽', priceRub: 350 },
      { name: 'Новочебоксарск', price: '400 ₽', priceRub: 400 },
    ],
    workingHours: '09:00–20:00',
    afterHoursStart: '20:00',
    afterHoursFee: '500 ₽',
    avgTime: 'Срочная доставка',
    notes: [
      'Работаем без выходных и круглосуточно.',
      'Чтобы получить букет сегодня, успевайте подтвердить заказ до 19:30.',
    ],
  },

  // Используется: frontend/About
  pickup: {
    address: 'г. Чебоксары, ул. Калинина, 86 (на калитке 303)',
    hours: '09:00–20:00',
    note: 'Без выходных с пн по вс',
  },

  // Используется: frontend/About
  bonuses: {
    title: 'Бонусная программа',
    // Welcome bonus is added once per Telegram user
    welcomeBonus: 500,
    // Cashback percent (bonuses accrued after successful payment)
    defaultCashbackPercent: 5,
    // Max share of order subtotal that can be paid by bonuses
    maxSpendPercent: 10,
    // Customer tiers (shown in Profile/About)
    tiers: [
      { title: 'Стандарт', cashbackPercent: 5, fromTotalSpent: 0 },
      { title: 'Серебро', cashbackPercent: 7, fromTotalSpent: 20000 },
      { title: 'Золото', cashbackPercent: 10, fromTotalSpent: 50000 },
    ],
    rules: [
      'Начисляем 5% от суммы заказа.',
      'Начисление действует на любые покупки, кроме оплаты доставки.',
      'Списывать можно до 10% от суммы заказа (не действует на акции).',
    ],
  },

  // Используется: frontend/About
  payments: {
    title: 'Способы оплаты',
    methods: [
      'Оплата по ссылке или QR-коду (Яндекс Пэй / Альфа-Банк).',
    ],
  },

  // Используется: frontend/Checkout, backend/bot (ожидание оплаты)
  cardRequisites: {
    title: 'Оплата по реквизитам',
    details: [
      'Получатель: ИП Алексеева О.А.',
    ],
    note: 'После оплаты пришлите чек, пожалуйста.',
  },

  // Используется: frontend/Checkout
  yandexPayUrl: 'https://pay.yandex.ru/', // placeholder
  alfaBankUrl: 'https://alfabank.ru/', // placeholder

  // Используется: frontend/Checkout — ссылка открывает страницу с QR (NSPK СБП). К сумме подставляется &sum= в копейках.
  sbpQr: {
    enabled: true,
    paymentUrl: 'https://qr.nspk.ru/BS2A0007F51PLDJF8J9AH8RBMBEG5VUG?type=01&bank=100000000008&crc=BC59',
    note: 'Нажмите кнопку ниже — откроется страница оплаты СБП с подставленной суммой. После оплаты загрузите чек.',
  },

  // Используется: backend/bot (сообщения)
  botMessages: {
    newUserIntro: [
      'Добро пожаловать в Бери Охапку! 🤍',
      '',
      'Здесь вы можете заказать свежую охапку цветов с доставкой.',
      '',
      'Готовы порадовать близких? Нажмите «СТАРТ», чтобы открыть каталог.',
      '',
      'Есть вопросы? Менеджер на связи и поможет выбрать идеальный вариант 💬',
      '',
      '✨ Подписывайтесь на наш TG-канал {channelUrl} — там публикуем актуальные новости, скидки и акции.',
    ],
    /** Приветствие после /start (и для новых, и для вернувшихся). */
    existingUserWelcome: [
      'Добро пожаловать в Бери Охапку! 🤍',
      '',
      'Здесь вы можете заказать свежую охапку цветов с доставкой.',
      '',
      'Готовы порадовать близких? Нажмите «СТАРТ», чтобы открыть каталог.',
      '',
      'Есть вопросы? Менеджер на связи и поможет выбрать идеальный вариант 💬',
      '',
      '✨ Подписывайтесь на наш TG-канал {channelUrl} — там публикуем актуальные новости, скидки и акции.',
    ],
    aboutShort: [
      'Бери Охапку — свежие цветы и внимательный сервис.',
      '',
      'Оформляйте заказ в мини‑приложении или свяжитесь с нами напрямую — мы всегда на связи.',
    ],
    help: [
      'Если возникли вопросы, вы можете:',
      '',
      '• Открыть каталог и выбрать букет',
      '• Написать нам в поддержку',
      '• Позвонить по телефону: {phone}',
    ],
    /** Сообщение с кнопкой «Позвать менеджера» (отправляется при запросе поддержки и закрепляется в группе). */
    supportCallManager:
      '💬 Или у Вас возникли вопросы или нужна помощь? Мы здесь, чтобы помочь Вам! Нажмите «Позвать менеджера 👩‍💻»',
    supportPrompt: 'Напишите ваш запрос в этот чат.\nПервый свободный менеджер ответит вам здесь.',
  },
};
