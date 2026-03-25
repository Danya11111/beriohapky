import { config } from '../src/config';
import { customerData } from '../src/config/customer-data';
import { buildAttributionOperationalSummary } from '../src/services/attribution-operational-summary.service';

function main(): void {
  const summary = buildAttributionOperationalSummary({
    apiUrl: config.apiUrl,
    webappUrl: config.telegram.webappUrl,
    botUsername: (customerData as any)?.trafficSources?.botUsername ?? '',
    nodeEnv: config.nodeEnv,
    corsOrigins: config.cors.origin,
  });

  const output = {
    status: summary.driftSummary.errorsCount > 0 ? 'degraded' : 'ok',
    driftSummary: summary.driftSummary,
    envSanityFlags: summary.sanityFlags,
    externalEntryPointsManualCheckRequired: true,
    operatorChecksRequired: [
      'verify_botfather_menu_button_url_matches_WEBAPP_URL',
      'verify_setChatMenuButton_sync_success_in_logs',
      'verify_admin_diagnostics_source_attribution_endpoint_returns_pending_table_exists_true',
    ],
  };

  console.log(JSON.stringify(output, null, 2));
  if (summary.driftSummary.errorsCount > 0) {
    process.exitCode = 1;
  }
}

main();
