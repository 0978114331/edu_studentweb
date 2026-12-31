import type { IncomingMessage, ServerResponse } from 'node:http';
import process from 'node:process';
import { isAnthropicConfigured } from './_lib/anthropic';
import { isGeminiConfigured } from './_lib/gemini';
import { isOpenAiConfigured } from './_lib/openai';
import {
  getBakongDiagnostics,
  getGatewayReadiness,
  resolvePayWayReturnUrl,
} from './_lib/paymentGateway';
import { hasConfiguredWebhookSecret } from './_lib/walletStore';

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  if (req.method !== 'GET') {
    res.statusCode = 405;
    res.setHeader('Allow', 'GET');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: 'Method Not Allowed' }));
    return;
  }

  const geminiConfigured = isGeminiConfigured();
  const openAiConfigured = isOpenAiConfigured();
  const anthropicConfigured = isAnthropicConfigured();
  const gatewayReadiness = getGatewayReadiness();
  const bakongDiagnostics = getBakongDiagnostics();

  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  res.end(
    JSON.stringify({
      ok: true,
      aiConfigured: geminiConfigured || openAiConfigured || anthropicConfigured,
      geminiConfigured,
      openAiConfigured,
      anthropicConfigured,
      paymentProvider: gatewayReadiness.provider,
      paymentGatewayConfigured: gatewayReadiness.configured,
      paymentMissingEnvVars: gatewayReadiness.missingEnvVars,
      paymentGatewayMessage: gatewayReadiness.message,
      bakongAccountIdValid: bakongDiagnostics.accountIdValid,
      bakongMerchantNameAscii: bakongDiagnostics.merchantNameAscii,
      bakongMerchantCityAscii: bakongDiagnostics.merchantCityAscii,
      bakongEnvironment: bakongDiagnostics.environment,
      bakongBaseUrlHost: bakongDiagnostics.baseUrlHost,
      bakongCurrency: bakongDiagnostics.currency,
      bakongCurrencyCode: bakongDiagnostics.currencyCode,
      bakongSupportedCurrencies: bakongDiagnostics.supportedCurrencies,
      bakongAccountInfoPresent: bakongDiagnostics.accountInformationPresent,
      bakongAcquiringBankPresent: bakongDiagnostics.acquiringBankPresent,
      bakongSampleQrHasTag29Sub01: bakongDiagnostics.sampleQrHasTag29Sub01,
      bakongSampleQrHasTag29Sub02: bakongDiagnostics.sampleQrHasTag29Sub02,
      bakongSampleQrHasTag99: bakongDiagnostics.sampleQrHasTag99,
      paywayCallbackPath: '/api/payments/payway/callback',
      paywayReturnUrlConfigured: Boolean(resolvePayWayReturnUrl()),
      webhookSecretConfigured: hasConfiguredWebhookSecret(),
      googleClientConfigured: Boolean((process.env.VITE_GOOGLE_CLIENT_ID || '').trim()),
    })
  );
}
