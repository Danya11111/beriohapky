import { URL } from 'url';
import { isValidBotUsername, normalizeBotUsername } from '../utils/telegram-links';

export interface AttributionOperationalSummaryInput {
  apiUrl: string;
  webappUrl: string;
  botUsername: string;
  nodeEnv: string;
  corsOrigins: Array<string | RegExp>;
}

export interface AttributionOperationalSummary {
  driftSummary: {
    errors: string[];
    warnings: string[];
    errorsCount: number;
    warningsCount: number;
    manualActionRequired: boolean;
  };
  sanityFlags: {
    apiUrlValid: boolean;
    webappUrlValid: boolean;
    webappUrlIsHttps: boolean;
    apiAndWebappShareHost: boolean;
    webappOriginAllowedByCors: boolean;
    botUsernameValid: boolean;
    botUsernameMissing: boolean;
  };
}

export function buildAttributionOperationalSummary(
  input: AttributionOperationalSummaryInput
): AttributionOperationalSummary {
  const errors: string[] = [];
  const warnings: string[] = [];
  const botUsernameRaw = String(input.botUsername || '').trim();
  const botUsername = normalizeBotUsername(botUsernameRaw);
  const botUsernameMissing = botUsername.length === 0;
  const botUsernameValid = isValidBotUsername(botUsername);

  let apiUrlValid = false;
  let webappUrlValid = false;
  let webappUrlIsHttps = false;
  let apiAndWebappShareHost = false;
  let webappOriginAllowedByCors = false;
  let webOrigin = '';

  try {
    const api = new URL(String(input.apiUrl || '').trim());
    apiUrlValid = true;
    const web = new URL(String(input.webappUrl || '').trim());
    webappUrlValid = true;
    webappUrlIsHttps = web.protocol === 'https:';
    apiAndWebappShareHost = api.host === web.host;
    webOrigin = web.origin;
  } catch {
    errors.push('API_URL or WEBAPP_URL is not a valid absolute URL.');
  }

  if (input.nodeEnv === 'production' && webappUrlValid && !webappUrlIsHttps) {
    errors.push('WEBAPP_URL is not HTTPS in production.');
  }
  if (apiUrlValid && webappUrlValid && !apiAndWebappShareHost) {
    warnings.push('API_URL and WEBAPP_URL hosts differ. Verify proxy/CORS and Telegram menu button settings.');
  }
  if (botUsernameMissing) {
    errors.push('BOT_USERNAME is missing.');
  } else if (!botUsernameValid) {
    errors.push('BOT_USERNAME format is invalid for Telegram.');
  }
  if (botUsernameRaw.startsWith('@')) {
    warnings.push('BOT_USERNAME contains "@". It is normalized, but configuration should be corrected.');
  }

  if (webOrigin) {
    webappOriginAllowedByCors = input.corsOrigins.some((allowed) =>
      typeof allowed === 'string' ? allowed === webOrigin : allowed.test(webOrigin)
    );
    if (!webappOriginAllowedByCors) {
      errors.push('WEBAPP_URL origin is not present in CORS_ORIGIN allowlist.');
    }
  }

  return {
    driftSummary: {
      errors,
      warnings,
      errorsCount: errors.length,
      warningsCount: warnings.length,
      manualActionRequired: errors.length > 0,
    },
    sanityFlags: {
      apiUrlValid,
      webappUrlValid,
      webappUrlIsHttps,
      apiAndWebappShareHost,
      webappOriginAllowedByCors,
      botUsernameValid,
      botUsernameMissing,
    },
  };
}
