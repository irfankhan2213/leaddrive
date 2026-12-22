'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  ArrowUpRight,
  BadgeCheck,
  Bot,
  Brain,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Flame,
  FolderKanban,
  Instagram,
  Kanban,
  Loader2,
  Mail,
  MessageCircle,
  MessageSquare,
  Monitor,
  MousePointerClick,
  Pencil,
  Phone,
  Play,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  Smartphone,
  Snowflake,
  Sparkles,
  Sun,
  Tablet,
  Target,
  Trash2,
  Users,
  Wand2,
  X,
  XCircle,
  Zap
} from 'lucide-react';
import { sampleCampaign, sampleLeads } from '@/lib/mock-data';
import type { AppSettings, Campaign, CampaignInput, HotLeadRating, Lead, OutreachChannel } from '@/lib/types';
import type { PublicSettings } from '@/lib/settings';
import { defaultSettings } from '@/lib/settings';

import { Sidebar, NavTab } from '@/components/sidebar';
import { Header } from '@/components/header';
import { MetricCard } from '@/components/metric-card';
import { CampaignChart } from '@/components/campaign-chart';
import { ActivityFeed } from '@/components/activity-feed';
import { SourceTable } from '@/components/source-table';
import { CampaignComposer, type StructuredCampaignPayload } from '@/components/campaign-composer';
import { CampaignLivePanel } from '@/components/campaign-live-panel';
import { SettingsView } from '@/components/settings-view';
import { HelpView } from '@/components/help-view';
import { LeadIntelligencePanel } from '@/components/lead-intelligence-panel';

const ALL_CAMPAIGNS_ID = '__all__';

function hasLiveDemoUrl(lead?: Lead | null): boolean {
  return Boolean(lead?.demo_url && /^https?:\/\//i.test(lead.demo_url));
}

function buildAllCampaignsSummary(campaigns: Campaign[], leads: Lead[]): Campaign {
  return {
    id: ALL_CAMPAIGNS_ID,
    name: `All Campaigns (${campaigns.length})`,
    audience: 'All saved campaigns',
    locations: '',
    source: campaigns[0]?.source || 'google_maps',
    demo_type: 'website',
    channel: 'email',
    status: 'complete',
    total_prospects: leads.length,
    qualified: leads.filter((l) => l.fit_score >= 70).length,
    demos_generated: leads.filter((l) => hasLiveDemoUrl(l)).length,
    outreach_sent: leads.filter((l) => ['outreach_sent', 'replied', 'converted'].includes(l.status)).length,
    replies: leads.filter((l) => ['replied', 'converted'].includes(l.status)).length,
    conversions: leads.filter((l) => l.status === 'converted').length,
    keywords: [],
    created_at: campaigns[0]?.created_at || new Date().toISOString()
  };
}

function formatProviderLabel(provider?: string) {
  return 'v0';
}

export default function Home() {
  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [settings, setSettings] = useState<PublicSettings>({ ...defaultSettings, configured: {} });
  const [campaign, setCampaign] = useState<Campaign>({
    ...sampleCampaign,
    keywords: []
  });
  const [leads, setLeads] = useState<Lead[]>(sampleLeads);
  const [selectedId, setSelectedId] = useState<string | undefined>(sampleLeads[0]?.id);
  const [selectedDemoLeadId, setSelectedDemoLeadId] = useState<string | undefined>(sampleLeads[0]?.id);
  const [composerOpen, setComposerOpen] = useState(false);
  const [liveOpen, setLiveOpen] = useState(false);
  const [liveRequest, setLiveRequest] = useState('');
  const [liveLimit, setLiveLimit] = useState(25);
  const [allCampaigns, setAllCampaigns] = useState<Campaign[]>([]);
  const [allLeads, setAllLeads] = useState<Lead[]>([]);
  const [loading, setLoading] = useState(false);
  const [demoGeneratingId, setDemoGeneratingId] = useState<string | null>(null);
  const [batchDemoLoading, setBatchDemoLoading] = useState(false);
  const [batchOutreachLoading, setBatchOutreachLoading] = useState(false);
  const [ratingLeadId, setRatingLeadId] = useState<string | null>(null);
  const [updatingStatusLeadId, setUpdatingStatusLeadId] = useState<string | null>(null);
  const [editingEmail, setEditingEmail] = useState(false);
  const [emailDraft, setEmailDraft] = useState('');
  const [savingEmail, setSavingEmail] = useState(false);
  const [outreachSubjectDraft, setOutreachSubjectDraft] = useState('');
  const [outreachBodyDraft, setOutreachBodyDraft] = useState('');
  const [sendingSingleOutreach, setSendingSingleOutreach] = useState(false);
  const [modelRefreshTrigger, setModelRefreshTrigger] = useState(0);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedLeadIds, setSelectedLeadIds] = useState<Set<string>>(new Set());
  const [previewViewport, setPreviewViewport] = useState<'desktop' | 'tablet' | 'mobile'>('desktop');
  const [demoFilter, setDemoFilter] = useState<'all' | 'ready' | 'pending'>('all');
  const [outreachChannel, setOutreachChannel] = useState<OutreachChannel>('email');
  const [outreachNotice, setOutreachNotice] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);

  function updateCurrentLeads(updater: (prev: Lead[]) => Lead[]) {
    setLeads((prev) => {
      const next = updater(prev);
      setAllLeads((prevAll) => {
        const currentIds = new Set(prev.map((l) => l.id));
        const otherLeads = prevAll.filter((l) => !currentIds.has(l.id));
        return [...next, ...otherLeads];
      });
      return next;
    });
  }

  useEffect(() => {
    // Settings (incl. which provider credentials are configured) live
    // server-side; secrets never reach the browser.
    async function loadSettings() {
      try {
        const res = await fetch('/api/settings');
        if (res.ok) {
          const data = (await res.json()) as { settings?: PublicSettings };
          if (data.settings) setSettings(data.settings);
        }
      } catch {
        // Keep defaults until settings load.
      }
    }
    loadSettings();

    async function loadInitialData() {
      try {
        const res = await fetch('/api/campaigns');
        const data = (await res.json()) as { campaigns?: Campaign[]; leads?: Lead[] };
        const fetchedCampaigns = data.campaigns || [];
        const fetchedLeads = data.leads || [];
        if (fetchedCampaigns.length > 0 || fetchedLeads.length > 0) {
          setAllCampaigns(fetchedCampaigns);
          setAllLeads(fetchedLeads);
          setCampaign(buildAllCampaignsSummary(fetchedCampaigns, fetchedLeads));
          setLeads(fetchedLeads);
          setSelectedId(fetchedLeads[0]?.id);
          const firstReadyDemo = fetchedLeads.find((l) => hasLiveDemoUrl(l));
          setSelectedDemoLeadId(firstReadyDemo?.id || fetchedLeads[0]?.id);
        }
      } catch {
        // Keep the dashboard empty until real campaign data exists.
      }
    }
    loadInitialData();
  }, []);

  function handleSelectCampaign(campaignId: string) {
    if (campaignId === ALL_CAMPAIGNS_ID) {
      setCampaign(buildAllCampaignsSummary(allCampaigns, allLeads));
      setLeads(allLeads);
      setSelectedLeadIds(new Set());
      setSelectedId(allLeads[0]?.id);
      setSelectedDemoLeadId(allLeads.find((l) => hasLiveDemoUrl(l))?.id || allLeads[0]?.id);
      return;
    }
    const target = allCampaigns.find((c) => c.id === campaignId);
    if (!target) return;
    const nextLeads = allLeads.filter((l) => l.campaign_id === target.id);
    setCampaign(target);
    setLeads(nextLeads);
    setSelectedLeadIds(new Set());
    setSelectedId(nextLeads[0]?.id);
    setSelectedDemoLeadId(nextLeads.find((l) => hasLiveDemoUrl(l))?.id || nextLeads[0]?.id);
  }

  async function handleSaveSettings(updated: Partial<AppSettings>) {
    try {
      const res = await fetch('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updated)
      });
      const data = (await res.json()) as { settings?: PublicSettings; error?: string };
      if (!res.ok || !data.settings) throw new Error(data.error || 'Failed to save settings.');
      setSettings(data.settings);
      const providerName =
        data.settings.aiProvider === 'vertex'
          ? 'Google Cloud Vertex AI'
          : data.settings.aiProvider === 'gemini'
          ? 'Google Gemini'
          : 'Anthropic Claude';
      setNotice({
        type: 'success',
        text: `Updated settings! Active AI provider set to ${providerName} (${data.settings.aiModel || 'gemini-2.5-flash'}).`
      });
    } catch (err) {
      setNotice({ type: 'error', text: err instanceof Error ? err.message : 'Failed to save settings.' });
    }
  }

  const selectedLead = useMemo(
    () => leads.find((lead) => lead.id === selectedId) || leads[0],
    [leads, selectedId]
  );

  useEffect(() => {
    setEditingEmail(false);
    setEmailDraft(selectedLead?.email || '');
    setOutreachSubjectDraft(selectedLead?.outreach_subject || '');
    setOutreachBodyDraft(selectedLead?.outreach_body || '');
  }, [selectedLead?.id, selectedLead?.email, selectedLead?.outreach_subject, selectedLead?.outreach_body]);

  const selectedDemoLead = useMemo(
    () => leads.find((lead) => lead.id === selectedDemoLeadId) || leads.find((l) => l.demo_url) || leads[0],
    [leads, selectedDemoLeadId]
  );

  const filteredLeads = useMemo(() => {
    if (!searchQuery.trim()) return leads;
    const q = searchQuery.toLowerCase();
    return leads.filter(
      (l) =>
        l.company_name.toLowerCase().includes(q) ||
        (l.city && l.city.toLowerCase().includes(q)) ||
        (l.contact_name && l.contact_name.toLowerCase().includes(q)) ||
        (l.matched_keyword && l.matched_keyword.toLowerCase().includes(q))
    );
  }, [leads, searchQuery]);

  const demoTabLeads = useMemo(() => {
    const sorted = [...filteredLeads].sort((a, b) => {
      const aReady = hasLiveDemoUrl(a) ? 1 : 0;
      const bReady = hasLiveDemoUrl(b) ? 1 : 0;
      return bReady - aReady;
    });
    if (demoFilter === 'ready') return sorted.filter((l) => hasLiveDemoUrl(l));
    if (demoFilter === 'pending') return sorted.filter((l) => !hasLiveDemoUrl(l));
    return sorted;
  }, [filteredLeads, demoFilter]);

  const activeCampaignStats = useMemo(() => {
    const map = new Map<string, { leads: number; demos: number }>();
    for (const l of allLeads) {
      if (!l.campaign_id) continue;
      const entry = map.get(l.campaign_id) || { leads: 0, demos: 0 };
      entry.leads += 1;
      if (hasLiveDemoUrl(l)) entry.demos += 1;
      map.set(l.campaign_id, entry);
    }
    return map;
  }, [allLeads]);

  // Computed metrics from real leads & campaign state
  const computedMetrics = useMemo(() => {
    const totalProspects = leads.length;
    const qualified = leads.filter((l) => l.fit_score >= 70).length;
    const skippedCount = leads.filter((l) => l.status === 'skipped' || (!l.email && !l.phone)).length;
    const demosBuilt = leads.filter((l) => Boolean(l.demo_url && l.demo_url.startsWith('http'))).length;
    const messagesSent = leads.filter((l) => ['outreach_sent', 'replied', 'converted'].includes(l.status)).length;
    const replies = leads.filter((l) => ['replied', 'converted'].includes(l.status)).length;
    const conversions = leads.filter((l) => l.status === 'converted').length;
    const convRate = totalProspects > 0 ? ((replies / totalProspects) * 100).toFixed(1) : '0.0';

    return {
      totalProspects: totalProspects.toLocaleString(),
      demosBuilt: demosBuilt.toLocaleString(),
      messagesSent: messagesSent.toLocaleString(),
      convRate: `${convRate}%`,
      qualifiedCount: qualified,
      conversionsCount: conversions,
      skippedCount
    };
  }, [leads]);

  async function handleStartCampaign(request: string, limit: number) {
    setComposerOpen(false);
    setLiveRequest(request);
    setLiveLimit(limit);
    setLiveOpen(true);
  }

  async function handleStartStructured(payload: StructuredCampaignPayload) {
    const res = await fetch('/api/campaigns', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        source: payload.source,
        sourcePayload: payload.sourcePayload,
        audience:
          payload.audience ||
          (payload.source === 'csv' ? 'Imported CSV prospects' : 'Target website prospects'),
        locations: payload.locations || '',
        limit: payload.limit,
        demoType: 'website',
        channel: 'email'
      })
    });
    const data = (await res.json()) as { campaign?: Campaign; leads?: Lead[]; error?: string };
    if (!res.ok || !data.campaign || !data.leads) {
      throw new Error(data.error || 'Failed to create campaign.');
    }
    setComposerOpen(false);
    handleCampaignDone(data.campaign, data.leads);
  }

  function handleCampaignDone(newCampaign: Campaign, newLeads: Lead[]) {
    setCampaign(newCampaign);
    setLeads(newLeads);
    setSelectedLeadIds(new Set());
    setSelectedId(newLeads[0]?.id);
    setSelectedDemoLeadId(newLeads[0]?.id);
    setAllCampaigns((prev) => [newCampaign, ...prev.filter((c) => c.id !== newCampaign.id)]);
    setAllLeads((prev) => {
      const newIds = new Set(newLeads.map((l) => l.id));
      return [...newLeads, ...prev.filter((l) => !newIds.has(l.id))];
    });
    setModelRefreshTrigger((n) => n + 1);
    // Refresh the campaigns list in the background
    fetch('/api/campaigns')
      .then((res) => res.json())
      .then((data: { campaigns?: Campaign[]; leads?: Lead[] }) => {
        if (data.campaigns?.length) setAllCampaigns(data.campaigns);
        if (data.leads) setAllLeads(data.leads);
      })
      .catch(() => {});
    const generatedCount = newLeads.filter((l) => Boolean(l.demo_url && l.demo_url.startsWith('http'))).length;
    setNotice({
      type: 'success',
      text: `Campaign complete: ${newLeads.length} leads, ${generatedCount} live demo${generatedCount === 1 ? '' : 's'} built.`
    });
  }

  // Generate Single AI Demo
  async function handleGenerateDemo(targetLead: Lead) {
    setDemoGeneratingId(targetLead.id);
    setNotice(null);
    const demoQuality = settings.defaultDemoQuality || 'high';
    try {
      const res = await fetch('/api/demos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lead: { id: targetLead.id },
          quality: demoQuality
        })
      });
      const data = (await res.json()) as {
        demoUrl?: string;
        provider?: string;
        status?: string;
        error?: string;
      };

      if (data.error && data.status === 'failed') throw new Error(data.error);

      if (data.demoUrl) {
        updateCurrentLeads((prev) =>
          prev.map((l) =>
            l.id === targetLead.id
              ? {
                  ...l,
                  status: 'demo_ready' as const,
                  demo_url: data.demoUrl,
                  demo_quality: demoQuality,
                  demo_provider: (data.provider as Lead['demo_provider']) || 'v0'
                }
              : l
          )
        );
        setNotice({
          type: 'success',
          text: `${formatProviderLabel(data.provider)} demo generated for ${targetLead.company_name}!`
        });
      }
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Demo generation failed.'
      });
    } finally {
      setDemoGeneratingId(null);
    }
  }

  // Auto-Generate All Pending Demos (capped by settings, batched in chunks up to 25)
  async function handleAutoGenerateAllDemos() {
    const maxAutoDemos = Math.max(0, settings.maxAutoDemosPerCampaign ?? 3);
    const minDemoScore = settings.minDemoScore ?? 75;
    const demoQuality = settings.defaultDemoQuality || 'high';

    if (maxAutoDemos === 0) {
      setNotice({
        type: 'info',
        text: 'Auto-demo generation is disabled (Max Auto Demos per Campaign is 0 in Settings).'
      });
      return;
    }

    const allPending = leads.filter((l) => !l.demo_url || !l.demo_url.startsWith('http'));
    if (allPending.length === 0) {
      setNotice({ type: 'info', text: 'All leads already have demos generated!' });
      return;
    }

    const eligibleLeads = allPending
      .filter((l) => l.status !== 'skipped' && (l.fit_score ?? 0) >= minDemoScore)
      .sort((a, b) => (b.fit_score ?? 0) - (a.fit_score ?? 0))
      .slice(0, maxAutoDemos);

    if (eligibleLeads.length === 0) {
      setNotice({
        type: 'info',
        text: `No pending leads meet the minimum demo score of ${minDemoScore}.`
      });
      return;
    }

    setBatchDemoLoading(true);
    setNotice({
      type: 'info',
      text: `Generating ${formatProviderLabel('v0')} demos (${demoQuality} quality) for ${eligibleLeads.length} top lead${eligibleLeads.length === 1 ? '' : 's'} (min score ${minDemoScore}, cap ${maxAutoDemos})...`
    });

    let successCount = 0;
    let failedCount = 0;
    let lastError = '';

    const CHUNK_SIZE = 25;
    for (let i = 0; i < eligibleLeads.length; i += CHUNK_SIZE) {
      const chunk = eligibleLeads.slice(i, i + CHUNK_SIZE);
      try {
        const res = await fetch('/api/demos', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            leadIds: chunk.map((l) => l.id),
            quality: demoQuality
          })
        });
        const data = (await res.json()) as {
          results?: Array<{ leadId: string; demoUrl?: string; error?: string; status: 'ready' | 'failed' }>;
          error?: string;
        };

        if (!res.ok || data.error) {
          failedCount += chunk.length;
          lastError = data.error || `HTTP ${res.status}`;
          continue;
        }

        const readyMap = new Map<string, string>();
        const failedIds = new Set<string>();
        for (const r of data.results || []) {
          if (r.status === 'ready' && r.demoUrl && /^https?:\/\//i.test(r.demoUrl)) {
            readyMap.set(r.leadId, r.demoUrl);
          } else {
            failedIds.add(r.leadId);
            if (r.error) lastError = r.error;
          }
        }

        successCount += readyMap.size;
        failedCount += failedIds.size;

        if (readyMap.size > 0 || failedIds.size > 0) {
          updateCurrentLeads((prev) =>
            prev.map((l) => {
              const demoUrl = readyMap.get(l.id);
              if (demoUrl) {
                return {
                  ...l,
                  status: 'demo_ready' as const,
                  demo_url: demoUrl,
                  demo_provider: 'v0' as const,
                  demo_quality: demoQuality
                };
              }
              if (failedIds.has(l.id)) {
                return { ...l, status: 'demo_failed' as const };
              }
              return l;
            })
          );
        }
      } catch (err) {
        failedCount += chunk.length;
        lastError = err instanceof Error ? err.message : 'Batch demo request failed.';
      }
    }

    setBatchDemoLoading(false);
    if (successCount > 0) {
      setNotice({
        type: 'success',
        text: `Completed demo generation: ${successCount} new demo${successCount === 1 ? '' : 's'} built${failedCount > 0 ? ` (${failedCount} failed)` : ''}.`
      });
    } else {
      setNotice({
        type: 'error',
        text: lastError || 'Demo generation failed for all eligible leads.'
      });
    }
  }

  // Rate Lead (Hot / Warm / Cold) & Retrain Self-Learning Model
  async function handleRateLead(targetLead: Lead, hotRating: HotLeadRating) {
    setRatingLeadId(targetLead.id);
    try {
      const res = await fetch(`/api/leads/${targetLead.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hot_rating: hotRating })
      });
      const data = (await res.json()) as { lead?: Lead; error?: string };
      if (!res.ok) throw new Error(data.error || 'Failed to save lead rating.');

      const persistedRating = data.lead?.hot_rating ?? hotRating;
      updateCurrentLeads((prev) =>
        prev.map((l) =>
          l.id === targetLead.id
            ? { ...l, ...(data.lead || {}), hot_rating: persistedRating }
            : l
        )
      );
      setModelRefreshTrigger((n) => n + 1);
      setNotice({
        type: 'success',
        text: `Rated ${targetLead.company_name} as ${hotRating.toUpperCase()} — self-learning model updated.`
      });
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to rate lead.'
      });
    } finally {
      setRatingLeadId(null);
    }
  }

  // Save Inline Email Edit
  async function handleSaveLeadEmail(targetLead: Lead) {
    const trimmed = emailDraft.trim();
    if (trimmed && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      setNotice({ type: 'error', text: 'Please enter a valid email address.' });
      return;
    }

    setSavingEmail(true);
    try {
      const res = await fetch(`/api/leads/${targetLead.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: trimmed })
      });
      const data = (await res.json()) as { lead?: Lead; error?: string };
      if (!res.ok) throw new Error(data.error || 'Failed to update email.');

      updateCurrentLeads((prev) =>
        prev.map((l) =>
          l.id === targetLead.id
            ? { ...l, ...(data.lead || {}), email: data.lead?.email ?? (trimmed || undefined) }
            : l
        )
      );
      setEditingEmail(false);
      setNotice({
        type: 'success',
        text: trimmed
          ? `Updated email for ${targetLead.company_name} to ${trimmed}.`
          : `Cleared email for ${targetLead.company_name}.`
      });
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to update email.'
      });
    } finally {
      setSavingEmail(false);
    }
  }

  // 1-Click Mark Replied / Mark Converted
  async function handleUpdateLeadStatus(targetLead: Lead, nextStatus: 'replied' | 'converted') {
    setUpdatingStatusLeadId(targetLead.id);
    try {
      const res = await fetch(`/api/leads/${targetLead.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: nextStatus })
      });
      const data = (await res.json()) as { lead?: Lead; error?: string };
      if (!res.ok) throw new Error(data.error || 'Failed to update lead status.');

      updateCurrentLeads((prev) =>
        prev.map((l) =>
          l.id === targetLead.id
            ? { ...l, ...(data.lead || {}), status: data.lead?.status ?? nextStatus }
            : l
        )
      );
      setModelRefreshTrigger((n) => n + 1);
      setNotice({
        type: 'success',
        text: `Marked ${targetLead.company_name} as ${nextStatus.toUpperCase()} — self-learning model updated.`
      });
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to update lead status.'
      });
    } finally {
      setUpdatingStatusLeadId(null);
    }
  }

  // Export Filtered Leads to CSV
  function handleExportCsv() {
    if (filteredLeads.length === 0) {
      setNotice({ type: 'info', text: 'No leads to export for the current view.' });
      return;
    }

    const escapeCsv = (val: unknown): string => {
      const str = val === null || val === undefined ? '' : String(val);
      if (/[",\r\n]/.test(str)) {
        return `"${str.replace(/"/g, '""')}"`;
      }
      return str;
    };

    const headers = [
      'company_name',
      'contact_name',
      'email',
      'phone',
      'city',
      'niche',
      'source',
      'status',
      'hot_rating',
      'fit_score',
      'model_score',
      'website_url',
      'demo_url',
      'weakness',
      'matched_keyword',
      'opens',
      'clicks',
      'replies'
    ];

    const lines = [
      headers.join(','),
      ...filteredLeads.map((l) =>
        [
          l.company_name,
          l.contact_name,
          l.email,
          l.phone,
          l.city,
          l.niche,
          l.source,
          l.status,
          l.hot_rating,
          l.fit_score,
          l.model_score,
          l.website_url,
          l.demo_url,
          l.weakness,
          l.matched_keyword,
          l.opens,
          l.clicks,
          l.replies
        ]
          .map(escapeCsv)
          .join(',')
      )
    ];

    const csvContent = lines.join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const slug = (campaign.name || 'leaddrive-leads')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'leads';
    link.href = url;
    link.download = `${slug}-leads.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    setNotice({
      type: 'success',
      text: `Exported ${filteredLeads.length} lead${filteredLeads.length === 1 ? '' : 's'} to CSV.`
    });
  }

  // Single Lead Outreach Dispatch (Email / SMS)
  async function handleSendOutreach(
    targetLead: Lead,
    channel: OutreachChannel,
    overrides?: { subject?: string; customMessage?: string }
  ) {
    setNotice(null);
    setSendingSingleOutreach(true);
    try {
      const payload: {
        leadId: string;
        channel: OutreachChannel;
        subject?: string;
        customMessage?: string;
      } = {
        leadId: targetLead.id,
        channel
      };
      if (overrides?.subject !== undefined && overrides.subject.trim()) {
        payload.subject = overrides.subject.trim();
      }
      if (overrides?.customMessage !== undefined && overrides.customMessage.trim()) {
        payload.customMessage = overrides.customMessage.trim();
      }

      const res = await fetch('/api/outreach', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = (await res.json()) as {
        email?: { sent: boolean; messageId?: string; error?: string };
        sms?: { sent: boolean; messageId?: string; error?: string };
        overallSuccess?: boolean;
        error?: string;
      };

      if (data.error) throw new Error(data.error);

      if (data.overallSuccess) {
        updateCurrentLeads((prev) =>
          prev.map((l) =>
            l.id === targetLead.id
              ? {
                  ...l,
                  status: 'outreach_sent' as const,
                  outreach_subject: payload.subject || l.outreach_subject,
                  outreach_body: payload.customMessage || l.outreach_body
                }
              : l
          )
        );
        setNotice({
          type: 'success',
          text: `Outreach dispatched via ${channel.toUpperCase()} to ${targetLead.company_name}!`
        });
      } else {
        const errDetails = data.email?.error || data.sms?.error || 'Dispatch incomplete';
        setNotice({ type: 'error', text: `Outreach warning: ${errDetails}` });
      }
    } catch (err) {
      setNotice({ type: 'error', text: err instanceof Error ? err.message : 'Outreach failed.' });
    } finally {
      setSendingSingleOutreach(false);
    }
  }

  // Batch Outreach Dispatch
  async function handleBatchOutreach(channel: OutreachChannel) {
    const readyLeads = leads.filter(
      (l) => l.status === 'demo_ready' || l.status === 'qualified' || Boolean(l.demo_url)
    );

    if (readyLeads.length === 0) {
      setNotice({ type: 'info', text: 'No qualified or demo-ready leads available for outreach.' });
      return;
    }

    setBatchOutreachLoading(true);
    setNotice({
      type: 'info',
      text: `Dispatching ${channel.toUpperCase()} outreach to ${readyLeads.length} leads...`
    });

    try {
      const res = await fetch('/api/outreach/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          leadIds: readyLeads.map((l) => l.id),
          channel
        })
      });

      const data = (await res.json()) as {
        sentCount: number;
        failedCount: number;
        results: Array<{ leadId: string; emailSent?: boolean; smsSent?: boolean; error?: string }>;
        error?: string;
      };

      if (data.error) throw new Error(data.error);

      // Update lead statuses
      const sentIds = new Set(
        data.results.filter((r) => r.emailSent || r.smsSent).map((r) => r.leadId)
      );
      updateCurrentLeads((prev) =>
        prev.map((l) => (sentIds.has(l.id) ? { ...l, status: 'outreach_sent' as const } : l))
      );

      setNotice({
        type: 'success',
        text: `Batch outreach complete! Successfully dispatched to ${data.sentCount} leads (${data.failedCount} skipped/failed).`
      });
    } catch (err) {
      setNotice({ type: 'error', text: err instanceof Error ? err.message : 'Batch outreach failed.' });
    } finally {
      setBatchOutreachLoading(false);
    }
  }

  // Single Lead Deletion
  async function handleDeleteLead(leadId: string, companyName?: string) {
    if (!window.confirm(`Delete "${companyName || 'this lead'}"? This will remove the lead, demo, and history.`)) return;

    updateCurrentLeads((prev) => prev.filter((l) => l.id !== leadId));
    setSelectedLeadIds((prev) => {
      const next = new Set(prev);
      next.delete(leadId);
      return next;
    });
    if (selectedId === leadId) {
      const remaining = leads.filter((l) => l.id !== leadId);
      setSelectedId(remaining[0]?.id);
    }
    if (selectedDemoLeadId === leadId) {
      const remaining = leads.filter((l) => l.id !== leadId);
      setSelectedDemoLeadId(remaining[0]?.id);
    }

    try {
      await fetch(`/api/leads/${leadId}`, { method: 'DELETE' });
      setNotice({ type: 'success', text: `Lead "${companyName || leadId}" deleted successfully.` });
    } catch {
      setNotice({ type: 'error', text: 'Failed to delete lead from server.' });
    }
  }

  // Bulk Selection Deletion
  async function handleDeleteSelectedLeads() {
    const idsToDelete = Array.from(selectedLeadIds);
    if (idsToDelete.length === 0) return;
    if (!window.confirm(`Delete ${idsToDelete.length} selected lead(s)?`)) return;

    updateCurrentLeads((prev) => prev.filter((l) => !selectedLeadIds.has(l.id)));
    setSelectedLeadIds(new Set());

    try {
      await fetch('/api/leads', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          leadIds: idsToDelete,
          campaignId: campaign.id !== ALL_CAMPAIGNS_ID ? campaign.id : undefined
        })
      });
      setNotice({ type: 'success', text: `Successfully deleted ${idsToDelete.length} lead(s).` });
    } catch {
      setNotice({ type: 'error', text: 'Failed to delete selected leads.' });
    }
  }

  // Clear Skipped / Unreachable Leads
  async function handleClearSkippedLeads() {
    const skippedLeads = leads.filter((l) => l.status === 'skipped' || (!l.email && !l.phone));
    if (skippedLeads.length === 0) {
      setNotice({ type: 'info', text: 'No skipped leads found to clear.' });
      return;
    }
    if (!window.confirm(`Remove all ${skippedLeads.length} skipped / uncontactable leads?`)) return;

    const ids = skippedLeads.map((l) => l.id);
    updateCurrentLeads((prev) => prev.filter((l) => !ids.includes(l.id)));
    setSelectedLeadIds((prev) => {
      const next = new Set(prev);
      ids.forEach((id) => next.delete(id));
      return next;
    });

    try {
      await fetch('/api/leads', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          leadIds: ids,
          campaignId: campaign.id !== ALL_CAMPAIGNS_ID ? campaign.id : undefined
        })
      });
      setNotice({ type: 'success', text: `Removed ${skippedLeads.length} skipped lead(s).` });
    } catch {
      setNotice({ type: 'error', text: 'Failed to purge skipped leads.' });
    }
  }

  function handleToggleSelectLead(leadId: string) {
    setSelectedLeadIds((prev) => {
      const next = new Set(prev);
      if (next.has(leadId)) next.delete(leadId);
      else next.add(leadId);
      return next;
    });
  }

  function handleSelectAllLeads() {
    if (selectedLeadIds.size === filteredLeads.length) {
      setSelectedLeadIds(new Set());
    } else {
      setSelectedLeadIds(new Set(filteredLeads.map((l) => l.id)));
    }
  }

  // Pipeline kanban columns derived from real leads
  const pipelineColumns = useMemo(() => {
    return {
      prospecting: leads.filter((l) => ['new', 'scraped'].includes(l.status)),
      qualified: leads.filter((l) => l.status === 'qualified'),
      demoReady: leads.filter((l) => l.status === 'demo_ready' || Boolean(l.demo_url && l.demo_url.startsWith('http'))),
      outreachSent: leads.filter((l) => l.status === 'outreach_sent'),
      closed: leads.filter((l) => ['replied', 'converted'].includes(l.status))
    };
  }, [leads]);

  return (
    <div className="app-shell">
      {/* Sidebar Navigation */}
      <Sidebar activeTab={activeTab} setActiveTab={setActiveTab} />

      {/* Main Content View */}
      <main className="flex flex-col min-w-0 pb-8">
        {/* Header Bar */}
        <Header
          title={
            activeTab === 'dashboard'
              ? 'Overview'
              : activeTab === 'prospecting'
              ? 'Prospecting Hub'
              : activeTab === 'demos'
              ? 'AI Demo Lab'
              : activeTab === 'pipeline'
              ? 'Outreach & Dispatch Command'
              : 'Settings & Dispatch Engines'
          }
          subtitle={
            activeTab === 'dashboard'
              ? 'Multi-keyword web scraping, scalable demo generation, and Email & SMS cold outreach.'
              : activeTab === 'prospecting'
              ? 'Target accounts, audited conversion gaps, and 1-click personalized pitches.'
              : activeTab === 'demos'
              ? 'Interactive live prototypes generated by Vercel v0.'
              : activeTab === 'pipeline'
              ? 'Dispatch Email (Resend) and SMS (Twilio) outreach with live variable replacement.'
              : 'Configure demo engines, Resend Email, Twilio SMS, and AI providers.'
          }
          onNewCampaignClick={() => setComposerOpen(true)}
          searchQuery={searchQuery}
          setSearchQuery={setSearchQuery}
        />

        {/* Campaign Keywords Banner */}
        {activeTab !== 'settings' && campaign.keywords && campaign.keywords.length > 0 && (
          <div className="mb-4 p-3 rounded-2xl bg-blue-50/70 border border-blue-200/70 flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 text-xs font-extrabold text-blue-900 mr-2">
              <Search className="w-3.5 h-3.5 text-blue-600" />
              <span>Active Search Queries ({campaign.keywords.length}):</span>
            </div>
            {campaign.keywords.map((kw, i) => (
              <span
                key={i}
                className="text-[10px] font-extrabold px-2.5 py-0.5 rounded-full bg-white text-blue-800 border border-blue-200 shadow-xs"
              >
                {kw}
              </span>
            ))}
          </div>
        )}

        {/* Global Notice Alert */}
        {notice && (
          <div
            className={`mb-4 px-4 py-3 rounded-2xl flex items-center justify-between text-xs font-bold ${
              notice.type === 'success'
                ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                : notice.type === 'info'
                ? 'bg-blue-50 text-blue-800 border border-blue-200'
                : 'bg-rose-50 text-rose-800 border border-rose-200'
            }`}
          >
            <span>{notice.text}</span>
            <button onClick={() => setNotice(null)} className="underline hover:opacity-80">
              Dismiss
            </button>
          </div>
        )}

        {/* Global Campaign Selector Bar (available across Overview, Prospecting, Demo Lab, and Pipeline) */}
        {activeTab !== 'settings' && activeTab !== 'help' && (
          <div className="mb-5 panel p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-blue-50 text-blue-600 border border-blue-100 flex items-center justify-center flex-shrink-0">
                <FolderKanban className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="text-[10px] font-extrabold uppercase tracking-wider text-gray-400">
                  Active Workspace View
                </div>
                <div className="text-sm font-extrabold text-gray-900 truncate">
                  {campaign.id === ALL_CAMPAIGNS_ID
                    ? `All Campaigns (${allLeads.length} leads · ${allLeads.filter((l) => hasLiveDemoUrl(l)).length} live demos)`
                    : campaign.name}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2.5">
              <label htmlFor="campaign-selector" className="text-xs font-bold text-gray-500 whitespace-nowrap">
                Filter Campaign:
              </label>
              {allCampaigns.length > 0 || allLeads.length > 0 ? (
                <select
                  id="campaign-selector"
                  value={campaign.id}
                  onChange={(e) => handleSelectCampaign(e.target.value)}
                  className="field text-xs font-semibold py-2 min-w-[240px] max-w-[380px]"
                >
                  <option value={ALL_CAMPAIGNS_ID}>
                    All Campaigns &amp; Past Demos ({allLeads.length} leads · {allLeads.filter((l) => hasLiveDemoUrl(l)).length} demos)
                  </option>
                  {allCampaigns.map((c) => {
                    const stats = activeCampaignStats.get(c.id);
                    const leadCount = stats?.leads ?? c.total_prospects;
                    const demoCount = stats?.demos ?? c.demos_generated;
                    return (
                      <option key={c.id} value={c.id}>
                        {c.name} ({leadCount} leads · {demoCount} demos)
                      </option>
                    );
                  })}
                </select>
              ) : (
                <select
                  id="campaign-selector"
                  value={campaign.id}
                  disabled
                  className="field text-xs font-semibold py-2 min-w-[220px] opacity-70"
                >
                  <option value={campaign.id}>{campaign.name} (Empty)</option>
                </select>
              )}
            </div>
          </div>
        )}

        {/* Dynamic Tab Contents */}

        {/* 1. COMMAND CENTER (DASHBOARD) TAB */}
        {activeTab === 'dashboard' && (
          <div className="space-y-6">
            {/* KPI Cards Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <MetricCard
                label="Total Prospects"
                value={computedMetrics.totalProspects}
                badge={`${campaign.qualified} qualified`}
                icon={Users}
              />
              <MetricCard
                label="Demos Built"
                value={computedMetrics.demosBuilt}
                badge={formatProviderLabel(settings.demoProvider)}
                icon={Wand2}
              />
              <MetricCard
                label="Outreach Sent"
                value={computedMetrics.messagesSent}
                badge="Email & SMS"
                icon={Send}
              />
              <MetricCard
                label="Conversion Rate"
                value={computedMetrics.convRate}
                badge={`${computedMetrics.conversionsCount} converted`}
                icon={Target}
              />
            </div>

            {/* Quick Actions Panel */}
            <div className="panel p-5 flex flex-col sm:flex-row items-center justify-between gap-4">
              <div className="space-y-0.5 text-center sm:text-left">
                <div className="font-extrabold text-sm text-gray-900 flex items-center gap-2 justify-center sm:justify-start">
                  <div className="w-6 h-6 rounded-lg bg-blue-50 text-blue-600 border border-blue-100 flex items-center justify-center">
                    <Zap className="w-3.5 h-3.5" />
                  </div>
                  <span>Outreach & AI Generation Pipeline</span>
                </div>
                <p className="text-xs text-gray-500 font-medium pl-8">
                  Generate demos within budget guardrails and dispatch multi-channel Email & SMS campaigns.
                </p>
              </div>

              <div className="flex items-center gap-2 flex-wrap justify-center">
                <button
                  onClick={() => handleAutoGenerateAllDemos()}
                  disabled={batchDemoLoading}
                  className="btn text-xs py-2 px-3.5 shadow-sm flex items-center gap-1.5 disabled:opacity-50"
                >
                  {batchDemoLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                  <span>Auto-Generate All Demos</span>
                </button>

                <button
                  onClick={() => handleBatchOutreach('email')}
                  disabled={batchOutreachLoading}
                  className="btn secondary text-xs py-2 px-3.5 flex items-center gap-1.5 disabled:opacity-50"
                >
                  <Mail className="w-3.5 h-3.5 text-gray-600" />
                  <span>Batch Send Emails</span>
                </button>

                <button
                  onClick={() => handleBatchOutreach('sms')}
                  disabled={batchOutreachLoading}
                  className="btn secondary text-xs py-2 px-3.5 flex items-center gap-1.5 disabled:opacity-50"
                >
                  <MessageSquare className="w-3.5 h-3.5 text-gray-600" />
                  <span>Batch Send SMS</span>
                </button>
              </div>
            </div>

            {/* Middle Section: Campaign Performance Chart + Live Activity Feed */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-7">
                <CampaignChart leads={leads} />
              </div>
              <div className="lg:col-span-5">
                <ActivityFeed leads={leads} />
              </div>
            </div>

            {/* Self-Learning Lead Intelligence Panel */}
            <LeadIntelligencePanel refreshTrigger={modelRefreshTrigger} />

            {/* Bottom Section: Lead Source Performance Table */}
            <div>
              <SourceTable leads={leads} />
            </div>
          </div>
        )}

        {/* 2. PROSPECTING HUB TAB */}
        {activeTab === 'prospecting' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Left: Accounts List */}
            <div className="lg:col-span-5 panel p-5">
              <div className="flex items-center justify-between mb-1">
                <div className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={filteredLeads.length > 0 && selectedLeadIds.size === filteredLeads.length}
                    onChange={handleSelectAllLeads}
                    className="w-4 h-4 text-blue-600 rounded border-gray-300 focus:ring-blue-500 cursor-pointer"
                    title="Select All Leads"
                  />
                  <h3 className="text-base font-extrabold text-gray-900">Target Accounts ({filteredLeads.length})</h3>
                </div>
                <div className="flex items-center gap-2 flex-wrap justify-end">
                  <button
                    type="button"
                    onClick={handleExportCsv}
                    disabled={filteredLeads.length === 0}
                    className="text-[10px] font-bold text-gray-700 bg-gray-50 hover:bg-gray-100 px-2 py-0.5 rounded border border-gray-200 transition-colors inline-flex items-center gap-1 disabled:opacity-40"
                    title="Export filtered leads as CSV"
                  >
                    <Download className="w-3 h-3" />
                    <span>Export CSV</span>
                  </button>
                  {computedMetrics.skippedCount > 0 && (
                    <button
                      onClick={handleClearSkippedLeads}
                      className="text-[10px] font-bold text-amber-700 bg-amber-50 hover:bg-amber-100 px-2 py-0.5 rounded border border-amber-200 transition-colors"
                      title="Remove skipped and uncontactable leads"
                    >
                      Clear Skipped ({computedMetrics.skippedCount})
                    </button>
                  )}
                  <span className="text-xs font-bold text-blue-600">{computedMetrics.qualifiedCount} Qualified</span>
                </div>
              </div>
              <p className="text-xs text-gray-500 mb-3">Select accounts to bulk delete, build demos, or view contact info</p>

              {/* Bulk Action Toolbar */}
              {selectedLeadIds.size > 0 && (
                <div className="mb-3 p-2.5 rounded-xl bg-slate-900 text-white flex items-center justify-between gap-2 text-xs animate-in fade-in slide-in-from-top-1 shadow-md">
                  <div className="font-bold flex items-center gap-1.5 pl-1">
                    <span className="w-2 h-2 rounded-full bg-blue-400" />
                    <span>{selectedLeadIds.size} selected</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={handleDeleteSelectedLeads}
                      className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-extrabold text-[11px] flex items-center gap-1 transition-colors"
                    >
                      <Trash2 size={11} />
                      <span>Delete ({selectedLeadIds.size})</span>
                    </button>
                    <button
                      onClick={() => setSelectedLeadIds(new Set())}
                      className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px] font-medium transition-colors"
                    >
                      Deselect
                    </button>
                  </div>
                </div>
              )}

              <div className="space-y-2.5 max-h-[700px] overflow-y-auto pr-1 scrollbar-thin">
                {filteredLeads.map((lead) => {
                  const isSelected = lead.id === selectedLead?.id;
                  const isChecked = selectedLeadIds.has(lead.id);
                  const hasV0 = Boolean(lead.demo_url && lead.demo_url.startsWith('http'));
                  return (
                    <div
                      key={lead.id}
                      onClick={() => setSelectedId(lead.id)}
                      className={`p-3.5 rounded-2xl border cursor-pointer transition-all relative group ${
                        isSelected
                          ? 'bg-blue-50/80 border-blue-500/80 shadow-sm'
                          : 'bg-white/60 border-gray-100 hover:bg-white hover:border-gray-200'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-start gap-2.5 min-w-0">
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={(e) => {
                              e.stopPropagation();
                              handleToggleSelectLead(lead.id);
                            }}
                            className="mt-0.5 w-4 h-4 text-blue-600 rounded border-gray-300 focus:ring-blue-500 cursor-pointer"
                          />
                          <div className="min-w-0">
                            <div className="font-extrabold text-sm text-gray-900 truncate">{lead.company_name}</div>
                            <div className="text-xs text-gray-500 font-medium">{lead.city || 'Service Area'}</div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 flex-shrink-0 flex-wrap justify-end">
                          {lead.hot_rating && (
                            <span
                              className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full uppercase ${
                                lead.hot_rating === 'hot'
                                  ? 'bg-rose-100 text-rose-800'
                                  : lead.hot_rating === 'warm'
                                  ? 'bg-amber-100 text-amber-800'
                                  : 'bg-sky-100 text-sky-800'
                              }`}
                            >
                              {lead.hot_rating}
                            </span>
                          )}
                          {hasV0 && (
                            <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-purple-100 text-purple-800">
                              v0 Live
                            </span>
                          )}
                          <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-blue-100 text-blue-800">
                            Score: {lead.fit_score}/100
                          </span>
                          {typeof lead.model_score === 'number' && (
                            <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800">
                              ML: {lead.model_score}
                            </span>
                          )}
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDeleteLead(lead.id, lead.company_name);
                            }}
                            className="p-1 rounded-lg text-gray-400 hover:text-rose-600 hover:bg-rose-50 transition-colors opacity-0 group-hover:opacity-100"
                            title="Delete Lead"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </div>

                      <div className="mt-2 flex items-center gap-3 text-[11px] font-semibold text-gray-600 pl-6">
                        {lead.email ? (
                          <span className="flex items-center gap-1 text-emerald-700 truncate">
                            <Mail size={12} />
                            <span>{lead.email}</span>
                          </span>
                        ) : null}
                        {lead.phone ? (
                          <span className="flex items-center gap-1 text-blue-700 truncate">
                            <Phone size={12} />
                            <span>{lead.phone}</span>
                          </span>
                        ) : null}
                      </div>

                      {lead.matched_keyword && (
                        <div className="mt-1.5 flex items-center gap-1 text-[10px] font-semibold text-blue-700 pl-6">
                          <Search className="w-2.5 h-2.5" />
                          <span>Scraped via: "{lead.matched_keyword}"</span>
                        </div>
                      )}
                      <div className="mt-1.5 text-xs font-semibold text-gray-700 line-clamp-1 pl-6">
                        {lead.weakness || 'Digital gap analysis in progress'}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Right: Account Detail & Quick Outreach */}
            <div className="lg:col-span-7 panel p-6">
              {selectedLead ? (
                <div className="space-y-5">
                  <div className="flex items-center justify-between border-b border-gray-100 pb-4">
                    <div>
                      <h2 className="text-xl font-extrabold text-gray-900">{selectedLead.company_name}</h2>
                      {selectedLead.website_url && (
                        <a
                          href={selectedLead.website_url}
                          target="_blank"
                          rel="noreferrer"
                          className="text-xs text-blue-600 font-bold flex items-center gap-1 hover:underline"
                        >
                          <span>{selectedLead.website_url}</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                    </div>
                    <div className="text-right flex-shrink-0">
                      <span className="text-xs font-bold text-gray-400 block mb-1">Lead Status</span>
                      <div className="flex items-center justify-end gap-1.5 flex-wrap">
                        {typeof selectedLead.model_score === 'number' && (
                          <span className="inline-flex items-center gap-1 whitespace-nowrap text-[11px] font-extrabold text-indigo-700 bg-indigo-50 px-2.5 py-1 rounded-full border border-indigo-200 shadow-sm">
                            <Brain className="w-3 h-3" />
                            <span>ML Score: {selectedLead.model_score}/100</span>
                          </span>
                        )}
                        <span className="inline-block whitespace-nowrap text-[11px] font-extrabold text-blue-700 uppercase bg-blue-50 px-3 py-1 rounded-full border border-blue-200 shadow-sm">
                          {selectedLead.status.replace(/_/g, ' ')}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* 1-Click Hot / Warm / Cold Lead Rating + Model Reasons */}
                  <div className="p-4 rounded-2xl bg-indigo-50/40 border border-indigo-100 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-extrabold text-gray-900 flex items-center gap-1.5">
                          <Flame className="w-3.5 h-3.5 text-rose-500" />
                          <span>Lead Quality Rating</span>
                        </div>
                        <p className="text-[11px] text-gray-500">
                          1-click feedback trains the self-learning hot-lead model
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleRateLead(selectedLead, 'hot')}
                          disabled={ratingLeadId === selectedLead.id}
                          className={`px-3 py-1.5 rounded-xl text-xs font-extrabold flex items-center gap-1.5 border transition-all disabled:opacity-50 ${
                            selectedLead.hot_rating === 'hot'
                              ? 'bg-rose-600 text-white border-rose-600 shadow-sm'
                              : 'bg-white text-rose-700 border-rose-200 hover:bg-rose-50'
                          }`}
                        >
                          <Flame className="w-3.5 h-3.5" />
                          <span>Hot</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleRateLead(selectedLead, 'warm')}
                          disabled={ratingLeadId === selectedLead.id}
                          className={`px-3 py-1.5 rounded-xl text-xs font-extrabold flex items-center gap-1.5 border transition-all disabled:opacity-50 ${
                            selectedLead.hot_rating === 'warm'
                              ? 'bg-amber-500 text-white border-amber-500 shadow-sm'
                              : 'bg-white text-amber-700 border-amber-200 hover:bg-amber-50'
                          }`}
                        >
                          <Sun className="w-3.5 h-3.5" />
                          <span>Warm</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleRateLead(selectedLead, 'cold')}
                          disabled={ratingLeadId === selectedLead.id}
                          className={`px-3 py-1.5 rounded-xl text-xs font-extrabold flex items-center gap-1.5 border transition-all disabled:opacity-50 ${
                            selectedLead.hot_rating === 'cold'
                              ? 'bg-sky-600 text-white border-sky-600 shadow-sm'
                              : 'bg-white text-sky-700 border-sky-200 hover:bg-sky-50'
                          }`}
                        >
                          <Snowflake className="w-3.5 h-3.5" />
                          <span>Cold</span>
                        </button>
                      </div>
                    </div>

                    {selectedLead.model_reasons && selectedLead.model_reasons.length > 0 && (
                      <div className="pt-2 border-t border-indigo-100/80 space-y-1.5">
                        <div className="text-[10px] font-extrabold uppercase tracking-wider text-indigo-600">
                          Model Prediction Signals
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {selectedLead.model_reasons.map((reason, idx) => (
                            <span
                              key={`${selectedLead.id}-reason-${idx}`}
                              className="inline-flex items-center gap-1 rounded-full bg-white border border-indigo-200 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-900"
                            >
                              {reason}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* 1-Click Outcome Tracking (Mark Replied / Mark Converted) */}
                    <div className="pt-2 border-t border-indigo-100/80 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] font-bold text-gray-600">Outcome Status:</span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleUpdateLeadStatus(selectedLead, 'replied')}
                          disabled={updatingStatusLeadId === selectedLead.id || selectedLead.status === 'replied'}
                          className={`px-3 py-1.5 rounded-xl text-xs font-extrabold flex items-center gap-1.5 border transition-all disabled:opacity-50 ${
                            selectedLead.status === 'replied'
                              ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                              : 'bg-white text-blue-700 border-blue-200 hover:bg-blue-50'
                          }`}
                        >
                          <MessageCircle className="w-3.5 h-3.5" />
                          <span>{selectedLead.status === 'replied' ? 'Replied' : 'Mark Replied'}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleUpdateLeadStatus(selectedLead, 'converted')}
                          disabled={updatingStatusLeadId === selectedLead.id || selectedLead.status === 'converted'}
                          className={`px-3 py-1.5 rounded-xl text-xs font-extrabold flex items-center gap-1.5 border transition-all disabled:opacity-50 ${
                            selectedLead.status === 'converted'
                              ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                              : 'bg-white text-emerald-700 border-emerald-200 hover:bg-emerald-50'
                          }`}
                        >
                          <BadgeCheck className="w-3.5 h-3.5" />
                          <span>{selectedLead.status === 'converted' ? 'Converted' : 'Mark Converted'}</span>
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Contact Info Card */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="p-3 rounded-xl bg-gray-50 border border-gray-100 flex items-start gap-3">
                      <div className="w-8 h-8 rounded-xl bg-blue-100 text-blue-600 flex items-center justify-center flex-shrink-0 mt-0.5">
                        <Mail className="w-4 h-4" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-1">
                          <div className="text-[10px] font-bold text-gray-400 uppercase">Email Address</div>
                          {!editingEmail && (
                            <button
                              type="button"
                              onClick={() => {
                                setEmailDraft(selectedLead.email || '');
                                setEditingEmail(true);
                              }}
                              className="text-[10px] font-bold text-blue-600 hover:text-blue-700 inline-flex items-center gap-0.5"
                              title="Edit email address"
                            >
                              <Pencil className="w-2.5 h-2.5" />
                              <span>Edit</span>
                            </button>
                          )}
                        </div>
                        {editingEmail ? (
                          <div className="mt-1 space-y-1.5">
                            <input
                              type="email"
                              value={emailDraft}
                              onChange={(e) => setEmailDraft(e.target.value)}
                              placeholder="name@company.com"
                              className="w-full rounded-lg border border-blue-300 bg-white px-2 py-1 text-xs font-semibold text-gray-900 outline-none focus:ring-2 focus:ring-blue-500/20"
                            />
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => handleSaveLeadEmail(selectedLead)}
                                disabled={savingEmail}
                                className="px-2 py-0.5 rounded-md bg-blue-600 text-white text-[10px] font-bold hover:bg-blue-700 disabled:opacity-50 inline-flex items-center gap-1"
                              >
                                {savingEmail ? <Loader2 className="w-2.5 h-2.5 animate-spin" /> : <Check className="w-2.5 h-2.5" />}
                                <span>Save</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingEmail(false);
                                  setEmailDraft(selectedLead.email || '');
                                }}
                                disabled={savingEmail}
                                className="px-2 py-0.5 rounded-md bg-gray-200 text-gray-700 text-[10px] font-bold hover:bg-gray-300 inline-flex items-center gap-0.5"
                              >
                                <X className="w-2.5 h-2.5" />
                                <span>Cancel</span>
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="text-xs font-extrabold text-gray-900 truncate">
                            {selectedLead.email || 'No email found'}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="p-3 rounded-xl bg-gray-50 border border-gray-100 flex items-center gap-3">
                      <div className="w-8 h-8 rounded-xl bg-emerald-100 text-emerald-600 flex items-center justify-center flex-shrink-0">
                        <Phone className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-[10px] font-bold text-gray-400 uppercase">Phone Number (SMS)</div>
                        <div className="text-xs font-extrabold text-gray-900 truncate">
                          {selectedLead.phone || 'No phone number'}
                        </div>
                      </div>
                    </div>

                    <div className="p-3 rounded-xl bg-pink-50/70 border border-pink-100 flex items-center gap-3">
                      <div className="w-8 h-8 rounded-xl bg-pink-100 text-pink-600 flex items-center justify-center flex-shrink-0">
                        <Instagram className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-[10px] font-bold text-pink-700 uppercase">Instagram Profile</div>
                        {selectedLead.instagram_url ? (
                          <a
                            href={selectedLead.instagram_url}
                            target="_blank"
                            rel="noreferrer"
                            className="text-xs font-extrabold text-pink-700 hover:underline truncate block"
                          >
                            {selectedLead.instagram_url.replace(/https?:\/\/(www\.)?instagram\.com\//i, '@')}
                          </a>
                        ) : (
                          <div className="text-xs font-semibold text-gray-400">Not detected</div>
                        )}
                      </div>
                    </div>
                  </div>

                  <div>
                    <h4 className="text-xs font-extrabold text-gray-500 uppercase tracking-wider mb-2">
                      Identified Conversion Vulnerabilities
                    </h4>
                    <div className="p-3.5 rounded-xl bg-amber-50/80 border border-amber-200 text-xs font-bold text-amber-950 flex items-center gap-2">
                      <ShieldAlert size={16} className="text-amber-600 flex-shrink-0" />
                      <span>{selectedLead.weakness}</span>
                    </div>
                  </div>

                  {/* Outreach Quick Dispatch Action */}
                  <div className="p-4 rounded-2xl bg-gray-50/90 border border-gray-200/80 space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <div className="w-5 h-5 rounded-md bg-blue-50 text-blue-600 border border-blue-100 flex items-center justify-center">
                          <Zap className="w-3 h-3" />
                        </div>
                        <span className="text-xs font-extrabold text-gray-900">1-Click Outreach Dispatch</span>
                      </div>
                      {selectedLead.demo_url && (
                        <a
                          href={selectedLead.demo_url}
                          target="_blank"
                          rel="noreferrer"
                          className="text-[11px] font-bold text-blue-600 hover:underline flex items-center gap-1"
                        >
                          <span>Preview Live Site</span>
                          <ExternalLink size={11} />
                        </a>
                      )}
                    </div>

                    <div className="space-y-2.5">
                      <div>
                        <label
                          htmlFor="outreach-subject-draft"
                          className="block text-[10px] font-extrabold uppercase tracking-wider text-gray-500 mb-1"
                        >
                          Email Subject
                        </label>
                        <input
                          id="outreach-subject-draft"
                          type="text"
                          value={outreachSubjectDraft}
                          onChange={(e) => setOutreachSubjectDraft(e.target.value)}
                          placeholder="Outreach subject line..."
                          className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-xs font-semibold text-gray-900 outline-none focus:border-blue-500"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="outreach-body-draft"
                          className="block text-[10px] font-extrabold uppercase tracking-wider text-gray-500 mb-1"
                        >
                          Message Body (Email / Custom SMS)
                        </label>
                        <textarea
                          id="outreach-body-draft"
                          rows={4}
                          value={outreachBodyDraft}
                          onChange={(e) => setOutreachBodyDraft(e.target.value)}
                          placeholder="Personalized outreach message..."
                          className="w-full resize-y rounded-xl border border-gray-200 bg-white px-3 py-2 text-xs font-medium text-gray-800 outline-none focus:border-blue-500"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        onClick={() =>
                          handleSendOutreach(selectedLead, 'email', {
                            subject: outreachSubjectDraft,
                            customMessage: outreachBodyDraft
                          })
                        }
                        disabled={!selectedLead.email || sendingSingleOutreach}
                        className="btn text-xs py-2 px-3.5 shadow-sm flex items-center gap-1.5 disabled:opacity-40"
                      >
                        <Mail size={13} />
                        <span>Send Email Outreach</span>
                      </button>

                      <button
                        onClick={() =>
                          handleSendOutreach(selectedLead, 'sms', {
                            customMessage: outreachBodyDraft
                          })
                        }
                        disabled={!selectedLead.phone || sendingSingleOutreach}
                        className="btn secondary text-xs py-2 px-3.5 flex items-center gap-1.5 disabled:opacity-40"
                      >
                        <MessageSquare size={13} className="text-gray-600" />
                        <span>Send SMS Outreach</span>
                      </button>

                      <button
                        onClick={() => handleDeleteLead(selectedLead.id, selectedLead.company_name)}
                        className="btn danger text-xs py-2 px-3.5 flex items-center gap-1.5 ml-auto"
                        title="Delete this lead"
                      >
                        <Trash2 size={13} />
                        <span>Delete Lead</span>
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="p-12 text-center text-gray-400">Select an account to view details</div>
              )}
            </div>
          </div>
        )}

        {/* 3. AI DEMO LAB TAB */}
        {activeTab === 'demos' && (
          <div className="panel p-6 space-y-6">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-gray-100 pb-4">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-lg font-extrabold text-gray-900">v0 AI Demo Lab</h3>
                  <span className="text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                    v0 Live Site Builder
                  </span>
                </div>
                <p className="text-xs text-gray-500 font-medium mt-0.5">
                  Build and deploy live, high-converting interactive web applications with Vercel v0
                </p>
              </div>

              <div className="flex items-center gap-3 flex-wrap">
                <div className="inline-flex items-center rounded-xl bg-gray-100 p-1 border border-gray-200/70">
                  {([
                    ['all', `All (${filteredLeads.length})`],
                    ['ready', `Live Ready (${filteredLeads.filter((l) => hasLiveDemoUrl(l)).length})`],
                    ['pending', `Pending (${filteredLeads.filter((l) => !hasLiveDemoUrl(l)).length})`]
                  ] as const).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setDemoFilter(key)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all ${
                        demoFilter === key ? 'bg-white text-gray-900 shadow-xs' : 'text-gray-500 hover:text-gray-800'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <button
                  onClick={() => handleAutoGenerateAllDemos()}
                  disabled={batchDemoLoading}
                  className="btn text-xs py-2 px-4 shadow-sm flex items-center gap-1.5 disabled:opacity-50"
                >
                  {batchDemoLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                  <span>Auto-Generate Pending Demos</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* Active Demos List */}
              <div className="lg:col-span-4 space-y-3 max-h-[750px] overflow-y-auto pr-1 scrollbar-thin">
                {demoTabLeads.length === 0 && (
                  <div className="p-8 text-center rounded-2xl border border-dashed border-gray-200 text-xs font-semibold text-gray-400">
                    No demos match this filter.
                  </div>
                )}
                {demoTabLeads.map((lead) => {
                  const isSelected = lead.id === selectedDemoLead?.id;
                  const isReady = Boolean(lead.demo_url && lead.demo_url.startsWith('http'));
                  const isGenerating = demoGeneratingId === lead.id;
                  return (
                    <div
                      key={lead.id}
                      onClick={() => setSelectedDemoLeadId(lead.id)}
                      className={`p-4 rounded-2xl border transition-all cursor-pointer ${
                        isSelected ? 'bg-blue-50/80 border-blue-500 shadow-sm' : 'bg-white border-gray-100 hover:bg-gray-50'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-xs font-extrabold text-gray-900 truncate">{lead.company_name}</span>
                        <div className="flex items-center gap-1.5 flex-shrink-0">
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                              isGenerating
                                ? 'bg-blue-100 text-blue-800'
                                : isReady
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {isGenerating ? 'Generating...' : isReady ? 'Live Ready' : 'Pending'}
                          </span>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDeleteLead(lead.id, lead.company_name);
                            }}
                            className="p-1 rounded-lg text-gray-400 hover:text-rose-600 hover:bg-rose-50 transition-colors"
                            title="Delete Lead"
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      </div>
                      <div className="text-xs text-gray-500 font-medium">Recipient: {lead.contact_name || lead.company_name}</div>
                      <div className="mt-2 text-[11px] font-semibold text-blue-600 flex items-center justify-between">
                        <span className="flex items-center gap-1 text-gray-600">
                          <Sparkles className="w-3 h-3 text-blue-600" />
                          <span>{formatProviderLabel(lead.demo_provider || settings.demoProvider)} demo</span>
                        </span>
                        {isReady && (
                          <span className="text-[10px] font-extrabold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                            Live App Ready
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Real v0 Demo Live Preview Canvas */}
              <div className="lg:col-span-8 flex flex-col">
                {selectedDemoLead ? (
                  <div className="border border-slate-800 rounded-3xl bg-slate-950 text-white flex flex-col flex-1 overflow-hidden shadow-2xl">
                    {/* Top Canvas Bar with Viewport Switchers */}
                    <div className="bg-slate-900 px-4 py-3 border-b border-slate-800 flex items-center justify-between text-xs">
                      <div className="flex items-center gap-2">
                        <span className="w-3 h-3 rounded-full bg-rose-500" />
                        <span className="w-3 h-3 rounded-full bg-amber-500" />
                        <span className="w-3 h-3 rounded-full bg-emerald-500" />
                        <span className="text-xs font-mono text-slate-300 ml-2 truncate max-w-[220px]">
                          {selectedDemoLead.demo_url || `Demo: ${selectedDemoLead.company_name}`}
                        </span>
                      </div>

                      {/* Viewport Selectors */}
                      <div className="flex items-center gap-1 bg-slate-800 p-1 rounded-xl border border-slate-700">
                        <button
                          onClick={() => setPreviewViewport('desktop')}
                          className={`p-1.5 rounded-lg text-xs font-bold transition-all ${
                            previewViewport === 'desktop' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'
                          }`}
                          title="Desktop View"
                        >
                          <Monitor size={14} />
                        </button>
                        <button
                          onClick={() => setPreviewViewport('tablet')}
                          className={`p-1.5 rounded-lg text-xs font-bold transition-all ${
                            previewViewport === 'tablet' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'
                          }`}
                          title="Tablet View"
                        >
                          <Tablet size={14} />
                        </button>
                        <button
                          onClick={() => setPreviewViewport('mobile')}
                          className={`p-1.5 rounded-lg text-xs font-bold transition-all ${
                            previewViewport === 'mobile' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'
                          }`}
                          title="Mobile View"
                        >
                          <Smartphone size={14} />
                        </button>
                      </div>

                      <div className="flex items-center gap-2">
                        {selectedDemoLead.demo_url && (
                          <>
                            <button
                              onClick={() => {
                                navigator.clipboard.writeText(selectedDemoLead.demo_url!);
                                setNotice({ type: 'success', text: `Live Demo URL copied for ${selectedDemoLead.company_name}!` });
                              }}
                              className="text-xs font-bold text-slate-300 hover:text-white flex items-center gap-1.5 bg-slate-800 px-3 py-1.5 rounded-xl border border-slate-700 hover:border-slate-600 transition-all"
                            >
                              <Copy size={12} className="text-blue-400" />
                              <span>Copy Live URL</span>
                            </button>
                            <a
                              href={selectedDemoLead.demo_url}
                              target="_blank"
                              rel="noreferrer"
                              className="text-xs font-bold text-white bg-blue-600 hover:bg-blue-500 px-3 py-1.5 rounded-xl flex items-center gap-1.5 transition-all shadow-md shadow-blue-600/30"
                            >
                              <span>Open Live Site</span>
                              <ExternalLink size={12} />
                            </a>
                          </>
                        )}
                      </div>
                    </div>

                    {/* Frame Content */}
                    <div className="flex-1 min-h-[600px] p-3 flex items-center justify-center bg-slate-900/50">
                      {selectedDemoLead.demo_url && selectedDemoLead.demo_url.startsWith('http') ? (
                        <div
                          className={`h-full min-h-[580px] rounded-2xl overflow-hidden border border-slate-800 bg-white transition-all shadow-2xl flex flex-col ${
                            previewViewport === 'mobile'
                              ? 'w-[375px]'
                              : previewViewport === 'tablet'
                              ? 'w-[768px]'
                              : 'w-full'
                          }`}
                        >
                          <iframe
                            src={selectedDemoLead.demo_url}
                            className="w-full flex-1 border-0 min-h-[580px]"
                            title={`${selectedDemoLead.company_name} Live AI Demo`}
                            allow="accelerometer; autoplay; camera; encrypted-media; geolocation; gyroscope; microphone"
                          />
                        </div>
                      ) : (
                        /* Generator Trigger for Unbuilt Demo */
                        <div className="text-center space-y-4 max-w-md p-8">
                          <div className="inline-flex items-center justify-center w-14 h-14 rounded-3xl bg-blue-600/20 text-blue-400 border border-blue-500/30 mb-2">
                            <Bot className="w-7 h-7" />
                          </div>
                          <h4 className="text-xl font-extrabold tracking-tight">
                            Generate Demo for {selectedDemoLead.company_name}
                          </h4>
                          <p className="text-xs text-slate-400 leading-relaxed">
                            {selectedDemoLead.weakness}
                          </p>

                          <div className="pt-3">
                            <button
                              onClick={() => handleGenerateDemo(selectedDemoLead)}
                              disabled={demoGeneratingId === selectedDemoLead.id}
                              className="btn text-xs px-6 py-2.5 shadow-sm flex items-center gap-2 mx-auto disabled:opacity-50"
                            >
                              {demoGeneratingId === selectedDemoLead.id ? (
                                <>
                                  <Loader2 className="w-4 h-4 animate-spin" />
                                  <span>Building AI Demo...</span>
                                </>
                              ) : (
                                <>
                                  <Sparkles className="w-4 h-4" />
                                  <span>Build Demo Now</span>
                                </>
                              )}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Canvas Footer */}
                    <div className="px-4 py-2.5 bg-slate-900 border-t border-slate-800 flex items-center justify-between text-[11px] text-slate-400">
                      <span>Engine: {formatProviderLabel(selectedDemoLead.demo_provider || settings.demoProvider)}</span>
                      <span>Target: {selectedDemoLead.company_name} ({selectedDemoLead.city || 'Local'})</span>
                    </div>
                  </div>
                ) : (
                  <div className="panel p-12 text-center text-gray-500">
                    Select a lead to preview its AI demo.
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* 4. OUTREACH PIPELINE & DISPATCH COMMAND TAB */}
        {activeTab === 'pipeline' && (
          <div className="space-y-6">
            {/* Outreach Dispatch Header Panel */}
            <div className="panel p-6 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-gray-100 pb-4">
                <div>
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-xl bg-blue-50 text-blue-600 border border-blue-100 flex items-center justify-center font-bold">
                      <Send className="w-4 h-4" />
                    </div>
                    <h3 className="text-lg font-extrabold text-gray-900 tracking-tight">Cold Outreach Command Center</h3>
                  </div>
                  <p className="text-xs text-gray-500 font-medium mt-1 pl-10">
                    Send personalized Email (Resend) and SMS (Twilio) outreach with live v0 demo links
                  </p>
                </div>

                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    onClick={() => handleBatchOutreach('email')}
                    disabled={batchOutreachLoading}
                    className="btn text-xs py-2 px-4 shadow-sm flex items-center gap-1.5 disabled:opacity-50"
                  >
                    {batchOutreachLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Mail className="w-3.5 h-3.5" />}
                    <span>Batch Send Emails ({pipelineColumns.demoReady.length + pipelineColumns.qualified.length})</span>
                  </button>

                  <button
                    onClick={() => handleBatchOutreach('sms')}
                    disabled={batchOutreachLoading}
                    className="btn secondary text-xs py-2 px-4 flex items-center gap-1.5 disabled:opacity-50"
                  >
                    {batchOutreachLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <MessageSquare className="w-3.5 h-3.5 text-gray-600" />}
                    <span>Batch Send SMS ({leads.filter((l) => Boolean(l.phone)).length})</span>
                  </button>
                </div>
              </div>

              {/* Outreach Lead Card Grid */}
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 pt-1">
                {leads.slice(0, 6).map((lead) => {
                  const isSent = ['outreach_sent', 'replied', 'converted'].includes(lead.status);
                  const hasV0 = Boolean(lead.demo_url && lead.demo_url.startsWith('http'));
                  return (
                    <div
                      key={lead.id}
                      className="p-3.5 rounded-2xl bg-slate-800/80 border border-slate-700/80 text-white space-y-2 flex flex-col justify-between"
                    >
                      <div>
                        <div className="flex items-center justify-between">
                          <span className="font-extrabold text-xs text-white truncate max-w-[170px]">{lead.company_name}</span>
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                              isSent ? 'bg-emerald-500/20 text-emerald-300' : 'bg-blue-500/20 text-blue-300'
                            }`}
                          >
                            {isSent ? 'Sent' : 'Ready'}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-400 mt-0.5 truncate">
                          {lead.email || lead.phone || 'Contact missing'}
                        </div>
                      </div>

                      <div className="pt-2 flex items-center gap-2">
                        <button
                          onClick={() => handleSendOutreach(lead, 'email')}
                          disabled={!lead.email}
                          className="flex-1 py-1.5 rounded-xl bg-blue-600/80 hover:bg-blue-600 text-white text-[10px] font-bold flex items-center justify-center gap-1 disabled:opacity-30"
                        >
                          <Mail size={11} />
                          <span>Email</span>
                        </button>

                        <button
                          onClick={() => handleSendOutreach(lead, 'sms')}
                          disabled={!lead.phone}
                          className="flex-1 py-1.5 rounded-xl bg-emerald-600/80 hover:bg-emerald-600 text-white text-[10px] font-bold flex items-center justify-center gap-1 disabled:opacity-30"
                        >
                          <MessageSquare size={11} />
                          <span>SMS</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Pipeline Stage Columns */}
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
              {/* Column 1: Prospecting */}
              <div className="panel p-4 bg-gray-50/50">
                <div className="flex items-center justify-between pb-3 mb-3 border-b border-gray-200/60">
                  <span className="text-xs font-extrabold uppercase tracking-wider text-gray-700">
                    Prospecting ({pipelineColumns.prospecting.length})
                  </span>
                  <span className="w-2 h-2 rounded-full bg-gray-400" />
                </div>
                <div className="space-y-3">
                  {pipelineColumns.prospecting.map((l) => (
                    <div key={l.id} className="p-3.5 rounded-xl bg-white border border-gray-200/80 shadow-sm relative group">
                      <div className="flex items-center justify-between">
                        <div className="font-bold text-xs text-gray-900 truncate">{l.company_name}</div>
                        <button
                          onClick={() => handleDeleteLead(l.id, l.company_name)}
                          className="p-1 text-gray-400 hover:text-rose-600 opacity-0 group-hover:opacity-100 transition-opacity"
                          title="Delete"
                        >
                          <Trash2 size={11} />
                        </button>
                      </div>
                      <div className="text-[11px] text-gray-500">{l.city || 'Target Market'}</div>
                      <div className="mt-2 flex items-center justify-between text-[10px]">
                        <span className="px-2 py-0.5 rounded bg-gray-100 text-gray-700 font-bold">Score {l.fit_score}</span>
                        <span className="text-gray-400 uppercase">{l.source.replace('_', ' ')}</span>
                      </div>
                    </div>
                  ))}
                  {pipelineColumns.prospecting.length === 0 && (
                    <div className="text-[11px] text-gray-400 text-center py-4">No leads in prospecting</div>
                  )}
                </div>
              </div>

              {/* Column 2: Qualified */}
              <div className="panel p-4 bg-gray-50/50">
                <div className="flex items-center justify-between pb-3 mb-3 border-b border-gray-200/60">
                  <span className="text-xs font-extrabold uppercase tracking-wider text-blue-700">
                    Qualified ({pipelineColumns.qualified.length})
                  </span>
                  <span className="w-2 h-2 rounded-full bg-blue-500" />
                </div>
                <div className="space-y-3">
                  {pipelineColumns.qualified.map((l) => (
                    <div key={l.id} className="p-3.5 rounded-xl bg-white border border-gray-200/80 shadow-sm relative group">
                      <div className="flex items-center justify-between">
                        <div className="font-bold text-xs text-gray-900 truncate">{l.company_name}</div>
                        <button
                          onClick={() => handleDeleteLead(l.id, l.company_name)}
                          className="p-1 text-gray-400 hover:text-rose-600 opacity-0 group-hover:opacity-100 transition-opacity"
                          title="Delete"
                        >
                          <Trash2 size={11} />
                        </button>
                      </div>
                      <div className="text-[11px] text-gray-500">{l.contact_name || 'Verified Contact'}</div>
                      <div className="mt-2 flex items-center justify-between text-[10px]">
                        <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-700 font-bold">Score {l.fit_score}</span>
                        <button
                          onClick={() => handleGenerateDemo(l)}
                          className="text-purple-600 font-bold hover:underline flex items-center gap-0.5"
                        >
                          <Sparkles size={10} />
                          <span>Build v0</span>
                        </button>
                      </div>
                    </div>
                  ))}
                  {pipelineColumns.qualified.length === 0 && (
                    <div className="text-[11px] text-gray-400 text-center py-4">No qualified leads</div>
                  )}
                </div>
              </div>

              {/* Column 3: v0 Demo Ready */}
              <div className="panel p-4 bg-gray-50/50">
                <div className="flex items-center justify-between pb-3 mb-3 border-b border-gray-200/60">
                  <span className="text-xs font-extrabold uppercase tracking-wider text-purple-700">
                    v0 Demo Ready ({pipelineColumns.demoReady.length})
                  </span>
                  <span className="w-2 h-2 rounded-full bg-purple-500" />
                </div>
                <div className="space-y-3">
                  {pipelineColumns.demoReady.map((l) => (
                    <div key={l.id} className="p-3.5 rounded-xl bg-white border border-purple-200 shadow-sm relative group">
                      <div className="flex items-center justify-between">
                        <div className="font-bold text-xs text-gray-900 truncate">{l.company_name}</div>
                        <button
                          onClick={() => handleDeleteLead(l.id, l.company_name)}
                          className="p-1 text-gray-400 hover:text-rose-600 opacity-0 group-hover:opacity-100 transition-opacity"
                          title="Delete"
                        >
                          <Trash2 size={11} />
                        </button>
                      </div>
                      <div className="text-[11px] text-gray-500">{formatProviderLabel(l.demo_provider)} demo ready</div>
                      <div className="mt-2 flex items-center justify-between text-[10px]">
                        <span className="px-2 py-0.5 rounded bg-purple-50 text-purple-700 font-bold">v0 Ready</span>
                        <div className="flex items-center gap-2">
                          <a href={l.demo_url} target="_blank" rel="noreferrer" className="text-purple-600 font-bold underline">
                            View
                          </a>
                          <button
                            onClick={() => handleSendOutreach(l, 'email')}
                            className="text-blue-600 font-bold hover:underline"
                          >
                            Send
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                  {pipelineColumns.demoReady.length === 0 && (
                    <div className="text-[11px] text-gray-400 text-center py-4">No demo-ready leads</div>
                  )}
                </div>
              </div>

              {/* Column 4: Outreach Sent & Replied */}
              <div className="panel p-4 bg-gray-50/50">
                <div className="flex items-center justify-between pb-3 mb-3 border-b border-gray-200/60">
                  <span className="text-xs font-extrabold uppercase tracking-wider text-emerald-700">
                    Outreach Sent ({pipelineColumns.outreachSent.length + pipelineColumns.closed.length})
                  </span>
                  <span className="w-2 h-2 rounded-full bg-emerald-500" />
                </div>
                <div className="space-y-3">
                  {[...pipelineColumns.outreachSent, ...pipelineColumns.closed].map((l) => (
                    <div key={l.id} className="p-3.5 rounded-xl bg-white border border-emerald-200 shadow-sm relative group">
                      <div className="flex items-center justify-between">
                        <div className="font-bold text-xs text-gray-900 truncate">{l.company_name}</div>
                        <button
                          onClick={() => handleDeleteLead(l.id, l.company_name)}
                          className="p-1 text-gray-400 hover:text-rose-600 opacity-0 group-hover:opacity-100 transition-opacity"
                          title="Delete"
                        >
                          <Trash2 size={11} />
                        </button>
                      </div>
                      <div className="text-[11px] text-gray-500">{l.contact_name || 'Contact'}</div>
                      <div className="mt-2 flex items-center justify-between text-[10px]">
                        <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 font-bold">
                          {l.status === 'replied' ? 'Replied' : l.status === 'converted' ? 'Converted' : 'Sent'}
                        </span>
                        <span className="text-gray-400">{l.opens} opens</span>
                      </div>
                    </div>
                  ))}
                  {pipelineColumns.outreachSent.length + pipelineColumns.closed.length === 0 && (
                    <div className="text-[11px] text-gray-400 text-center py-4">No outreach sent yet</div>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* 5. SETTINGS & INTEGRATIONS TAB */}
        {activeTab === 'settings' && (
          <SettingsView settings={settings} onSave={handleSaveSettings} />
        )}

        {/* 6. HELP & DOCUMENTATION TAB */}
        {activeTab === 'help' && (
          <HelpView />
        )}

        {/* Simple campaign composer + live activity panel */}
        <CampaignComposer
          isOpen={composerOpen}
          onClose={() => setComposerOpen(false)}
          onStart={handleStartCampaign}
          onStartStructured={handleStartStructured}
          starting={false}
        />
        <CampaignLivePanel
          isOpen={liveOpen}
          request={liveRequest}
          limit={liveLimit}
          onDone={handleCampaignDone}
          onClose={() => setLiveOpen(false)}
        />
      </main>
    </div>
  );
}
