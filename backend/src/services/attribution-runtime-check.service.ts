import { buildAttributionOperationalSummary } from './attribution-operational-summary.service';
import { URL } from 'url';

export interface AttributionDriftInput {
  apiUrl: string;
  webappUrl: string;
  botUsername: string;
  nodeEnv: string;
}

export function collectAttributionDriftWarnings(input: AttributionDriftInput): string[] {
  let permissiveCors: Array<string | RegExp> = [];
  try {
    const origin = new URL(String(input.webappUrl || '').trim()).origin;
    permissiveCors = [origin];
  } catch {
    permissiveCors = [];
  }
  const summary = buildAttributionOperationalSummary({
    apiUrl: input.apiUrl,
    webappUrl: input.webappUrl,
    botUsername: input.botUsername,
    nodeEnv: input.nodeEnv,
    corsOrigins: permissiveCors,
  });
  return [...summary.driftSummary.errors, ...summary.driftSummary.warnings];
}
