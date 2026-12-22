import { createV0Demo } from '@/lib/v0';
import type { AppSettings, DemoProvider, DemoQuality, Lead, V0DemoResult } from '@/lib/types';

interface DemoEngineOptions {
  settings?: AppSettings;
  quality?: DemoQuality;
  provider?: DemoProvider;
  baseUrl?: string;
}

export async function createDemoForLead(
  lead: Lead,
  options: DemoEngineOptions
): Promise<V0DemoResult> {
  const quality = options.quality || lead.demo_quality || options.settings?.defaultDemoQuality || 'high';
  const useChatGptPlan =
    options.settings?.v0UseChatGptPlan ?? process.env.V0_USE_CHATGPT_PLAN !== 'false';
  const configuredModel = options.settings?.v0Model || process.env.V0_MODEL;
  const resolvedModel =
    useChatGptPlan && configuredModel === 'v0-max-fast'
      ? 'v0-pro'
      : configuredModel || (quality === 'high' ? 'v0-pro' : 'v0-mini');

  return createV0Demo(
    { ...lead, demo_provider: 'v0', demo_quality: quality },
    options.settings?.v0ApiKey || process.env.V0_API_KEY,
    resolvedModel,
    quality,
    options.settings
  );
}

// The agentic/hybrid engines were retired; v0 is the only demo provider.
export function resolveDemoProvider(_provider?: DemoProvider, _settings?: AppSettings): DemoProvider {
  void _provider;
  void _settings;
  return 'v0';
}
