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

  return createV0Demo(
    { ...lead, demo_provider: 'v0', demo_quality: quality },
    options.settings?.v0ApiKey || process.env.V0_API_KEY,
    options.settings?.v0Model || process.env.V0_MODEL || (quality === 'high' ? 'v0-pro' : 'v0-mini'),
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
