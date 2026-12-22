import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/api-auth';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit';
import { logError } from '@/lib/http';
import { refreshCampaignCounters } from '@/lib/pipeline';
import type { LeadStatus } from '@/lib/types';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VALID_STATUSES: LeadStatus[] = [
  'new',
  'scraped',
  'qualified',
  'skipped',
  'demo_ready',
  'demo_failed',
  'outreach_sent',
  'replied',
  'converted'
];

export async function DELETE(req: Request) {
  const auth = await requireUser();
  if (!auth.ok) return auth.response;

  const rl = checkRateLimit(req, 'leads_delete', 30, 60_000);
  if (!rl.ok) return rateLimitResponse(rl.retryAfterSec);

  let body: {
    leadIds?: unknown;
    status?: LeadStatus;
    campaignId?: string;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  try {
    if (body.leadIds !== undefined && !Array.isArray(body.leadIds)) {
      return NextResponse.json({ error: 'leadIds must be an array of UUIDs.' }, { status: 400 });
    }
    const rawLeadIds = Array.isArray(body.leadIds) ? body.leadIds : [];
    if (rawLeadIds.some((id) => typeof id !== 'string' || !UUID_RE.test(id))) {
      return NextResponse.json({ error: 'All leadIds must be valid UUIDs.' }, { status: 400 });
    }
    const leadIds = rawLeadIds as string[];

    const status = body.status;
    if (status !== undefined && !VALID_STATUSES.includes(status)) {
      return NextResponse.json({ error: 'Invalid status.' }, { status: 400 });
    }

    const campaignId = body.campaignId && UUID_RE.test(body.campaignId) ? body.campaignId : undefined;

    if (!leadIds.length && !status && !campaignId) {
      return NextResponse.json({ error: 'leadIds, status, or campaignId required for deletion.' }, { status: 400 });
    }

    let deletedIds: string[] = [];

    // All queries run through the user-scoped client: RLS restricts deletes
    // to rows the caller owns.
    if (leadIds.length > 0) {
      const { data: matched } = await auth.supabase
        .from('leads')
        .select('campaign_id')
        .in('id', leadIds);
      const affectedCampaignIds = Array.from(
        new Set((matched || []).map((l) => l.campaign_id).filter((cid): cid is string => Boolean(cid)))
      );
      await auth.supabase.from('outreach_events').delete().in('lead_id', leadIds);
      const { data: deletedRows, error } = await auth.supabase
        .from('leads')
        .delete()
        .in('id', leadIds)
        .select('id');
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
      deletedIds = (deletedRows || []).map((row) => row.id);
      if (!campaignId) {
        for (const cid of affectedCampaignIds) {
          await refreshCampaignCounters(auth.supabase, cid);
        }
      }
    } else if (status && campaignId) {
      const { data: matched, error: matchErr } = await auth.supabase
        .from('leads')
        .select('id')
        .eq('campaign_id', campaignId)
        .eq('status', status);
      if (matchErr) return NextResponse.json({ error: matchErr.message }, { status: 500 });
      const idsToDelete = (matched || []).map((l) => l.id);
      if (idsToDelete.length > 0) {
        await auth.supabase.from('outreach_events').delete().in('lead_id', idsToDelete);
        const { data: deletedRows, error: delErr } = await auth.supabase
          .from('leads')
          .delete()
          .in('id', idsToDelete)
          .select('id');
        if (delErr) return NextResponse.json({ error: delErr.message }, { status: 500 });
        deletedIds = (deletedRows || []).map((row) => row.id);
      }
    } else if (campaignId) {
      const { data: matched, error: matchErr } = await auth.supabase
        .from('leads')
        .select('id')
        .eq('campaign_id', campaignId);
      if (matchErr) return NextResponse.json({ error: matchErr.message }, { status: 500 });
      const idsToDelete = (matched || []).map((l) => l.id);
      if (idsToDelete.length > 0) {
        await auth.supabase.from('outreach_events').delete().in('lead_id', idsToDelete);
        const { data: deletedRows, error: delErr } = await auth.supabase
          .from('leads')
          .delete()
          .in('id', idsToDelete)
          .select('id');
        if (delErr) return NextResponse.json({ error: delErr.message }, { status: 500 });
        deletedIds = (deletedRows || []).map((row) => row.id);
      }
    } else if (status) {
      const { data: matched, error: matchErr } = await auth.supabase
        .from('leads')
        .select('id, campaign_id')
        .eq('status', status);
      if (matchErr) return NextResponse.json({ error: matchErr.message }, { status: 500 });
      const idsToDelete = (matched || []).map((l) => l.id);
      const affectedCampaignIds = Array.from(
        new Set((matched || []).map((l) => l.campaign_id).filter((cid): cid is string => Boolean(cid)))
      );
      if (idsToDelete.length > 0) {
        await auth.supabase.from('outreach_events').delete().in('lead_id', idsToDelete);
        const { data: deletedRows, error: delErr } = await auth.supabase
          .from('leads')
          .delete()
          .in('id', idsToDelete)
          .select('id');
        if (delErr) return NextResponse.json({ error: delErr.message }, { status: 500 });
        deletedIds = (deletedRows || []).map((row) => row.id);
      }
      for (const cid of affectedCampaignIds) {
        await refreshCampaignCounters(auth.supabase, cid);
      }
    }

    if (campaignId) {
      await refreshCampaignCounters(auth.supabase, campaignId);
    }

    return NextResponse.json({
      success: true,
      deletedCount: deletedIds.length,
      deletedIds
    });
  } catch (err) {
    logError('DELETE /api/leads', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Batch lead deletion failed.' },
      { status: 500 }
    );
  }
}
