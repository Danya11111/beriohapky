import fs from 'fs';
import path from 'path';
import winston from 'winston';
import { config } from '../config';
import { getRequestId } from './request-context';

const logsDir = path.resolve(process.cwd(), 'logs');
try {
  fs.mkdirSync(logsDir, { recursive: true });
} catch {
  // if we can't create logs dir, file transports may fail later
}

// SECURITY: prevent PII leakage via logs (152-FZ, assumed breach). Do not log callback_query.data, initData hash, or stack in prod.
// Список полей и ключей, которые скрываем в логах.
const sensitiveFields = [
  'password',
  'token',
  'initData',
  'cardNumber',
  'botToken',
  'apiKey',
  'secret',
  'authorization',
  'x-telegram-init-data',
  'body',
  'bodyPreview',
  'callbackData',
  'callback_data',
  'hash',
  // ПДн (персональные данные)
  'phone',
  'email',
  'address',
  'name',
  'first_name',
  'last_name',
  'full_name',
  'customer_name',
  'customer_phone',
  'recipient_name',
  'recipient_phone',
  'delivery_address',
  'imageDataUrl',
];

// Функция для очистки чувствительных данных из объектов
function sanitizeLogData(data: any): any {
  if (data === null || data === undefined) {
    return data;
  }

  if (typeof data === 'string') {
    // Проверяем, не содержит ли строка чувствительные данные
    for (const field of sensitiveFields) {
      if (data.toLowerCase().includes(field.toLowerCase())) {
        return '***REDACTED***';
      }
    }
    return data;
  }

  if (Array.isArray(data)) {
    return data.map((item) => sanitizeLogData(item));
  }

  if (typeof data === 'object') {
    const sanitized: any = {};
    for (const [key, value] of Object.entries(data)) {
      const lowerKey = key.toLowerCase();
      const isSensitive = sensitiveFields.some((field) => lowerKey.includes(field.toLowerCase()));
      
      if (isSensitive) {
        sanitized[key] = '***REDACTED***';
      } else {
        sanitized[key] = sanitizeLogData(value);
      }
    }
    return sanitized;
  }

  return data;
}

// Request traceability: inject request_id into every log entry
const requestIdFormat = winston.format((info) => {
  const rid = getRequestId();
  if (rid) info.request_id = rid;
  return info;
});

// Форматтер для очистки чувствительных данных
const sanitizeFormat = winston.format((info) => {
  if (info.meta) {
    info.meta = sanitizeLogData(info.meta);
  }
  if (info.message && typeof info.message === 'object') {
    info.message = sanitizeLogData(info.message);
  }
  return info;
});

const logFormat = winston.format.combine(
  requestIdFormat(),
  sanitizeFormat(),
  winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
  winston.format.errors({ stack: true }),
  winston.format.splat(),
  winston.format.json()
);

const consoleFormat = winston.format.combine(
  requestIdFormat(),
  sanitizeFormat(),
  winston.format.colorize(),
  winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
  winston.format.printf(({ timestamp, level, message, ...meta }) => {
    let msg = `${timestamp} [${level}]: ${message}`;
    if (Object.keys(meta).length > 0) {
      const sanitizedMeta = sanitizeLogData(meta);
      msg += ` ${JSON.stringify(sanitizedMeta)}`;
    }
    return msg;
  })
);

export const logger = winston.createLogger({
  level: config.nodeEnv === 'production' ? 'info' : 'debug',
  format: logFormat,
  defaultMeta: { service: 'chvetyk-backend' },
  transports: [
    new winston.transports.File({ filename: path.join(logsDir, 'error.log'), level: 'error' }),
    new winston.transports.File({ filename: path.join(logsDir, 'combined.log') }),
  ],
});

// В production тоже выводим в консоль для Docker логов
logger.add(
  new winston.transports.Console({
    format: consoleFormat,
  })
);
