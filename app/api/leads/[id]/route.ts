import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/api-auth';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit';
import { logError } from '@/lib/http';
import { retrainUserLeadModel } from '@/lib/lead-model';
import { refreshCampaignCounters } from '@/lib/pipeline';
import type { HotLeadRating, LeadStatus } from '@/lib/types';

const statuses: LeadStatus[] = [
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

const hotRatings: HotLeadRating[] = ['hot', 'warm', 'cold'];

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireUser();
  if (!auth.ok) return auth.response;

  const rl = checkRateLimit(req, 'leads_patch', 60, 60_000);
  if (!rl.ok) return rateLimitResponse(rl.retryAfterSec);

  const { id } = await params;
  if (!UUID_RE.test(id)) {
    return NextResponse.json({ error: 'Invalid lead id.' }, { status: 400 });
  }

  let body: {
    status?: LeadStatus;
    reply_text?: string;
    demo_url?: string;
    email?: string;
    hot_rating?: HotLeadRating;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  if (body.status !== undefined && !statuses.includes(body.status)) {
    return NextResponse.json({ error: 'Invalid status.' }, { status: 400 });
  }

  if (body.hot_rating !== undefined && !hotRatings.includes(body.hot_rating)) {
    return NextResponse.json({ error: "Invalid hot_rating. Expected 'hot', 'warm', or 'cold'." }, { status: 400 });
  }

  let validatedDemoUrl: string | undefined;
  if (body.demo_url !== undefined) {
    validatedDemoUrl = String(body.demo_url).trim().slice(0, 2000);
    if (!/^https?:\/\//i.test(validatedDemoUrl)) {
      return NextResponse.json({ error: 'demo_url must start with http:// or https://.' }, { status: 400 });
    }
  }

  const { data: existingLead, error: loadErr } = await auth.supabase
    .from('leads')
    .select('id, status, replies')
    .eq('id', id)
    .maybeSingle();

  if (loadErr) {
    logError('PATCH /api/leads/[id]:load', loadErr, { leadId: id });
    return NextResponse.json({ error: loadErr.message }, { status: 500 });
  }
  if (!existingLead) {
    return NextResponse.json({ error: 'Lead not found.' }, { status: 404 });
  }

  const updates: Record<string, unknown> = {};
  const statusChanged = Boolean(body.status && body.status !== existingLead.status);

  if (body.status) {
    updates.status = body.status;
    if (body.status === 'replied' || body.status === 'converted') {
      const currentReplies = typeof existingLead.replies === 'number' ? existingLead.replies : 0;
      updates.replies = Math.max(1, currentReplies);
    }
  }
  if (body.reply_text !== undefined) updates.reply_text = String(body.reply_text).slice(0, 10_000);
  if (validatedDemoUrl !== undefined) updates.demo_url = validatedDemoUrl;
  if (body.email !== undefined) updates.email = String(body.email).slice(0, 320).trim();
  if (body.hot_rating !== undefined) updates.hot_rating = body.hot_rating;

  if (Object.keys(updates).length === 0) {
    return NextResponse.json({ error: 'No updates provided.' }, { status: 400 });
  }

  // RLS restricts this update to the caller's own lead.
  let { data, error } = await auth.supabase.from('leads').update(updates).eq('id', id).select().single();
  if (error && body.reply_text !== undefined && error.message.includes('reply_text')) {
    delete updates.reply_text;
    if (Object.keys(updates).length > 0) {
      const retry = await auth.supabase.from('leads').update(updates).eq('id', id).select().single();
      data = retry.data;
      error = retry.error;
    }
  }
  if (error) {
    logError('PATCH /api/leads/[id]', error, { leadId: id });
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  if (statusChanged && (body.status === 'replied' || body.status === 'converted')) {
    await auth.supabase.from('outreach_events').insert({
      lead_id: id,
      event_type: body.status === 'replied' ? 'replied' : 'converted',
      event_data: { reply_text: body.reply_text || null }
    });
  }

  if (data?.campaign_id) {
    await refreshCampaignCounters(auth.supabase, data.campaign_id);
  }

  const shouldRetrain =
    body.hot_rating !== undefined ||
    (statusChanged && (body.status === 'replied' || body.status === 'converted' || body.status === 'skipped'));

  if (shouldRetrain) {
    try {
      await retrainUserLeadModel(auth.supabase, auth.user.id);
    } catch (retrainErr) {
      logError('PATCH /api/leads/[id]:retrain', retrainErr, { leadId: id });
    }
  }

  return NextResponse.json({ lead: data });
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireUser();
  if (!auth.ok) return auth.response;

  const rl = checkRateLimit(req, 'leads_delete', 30, 60_000);
  if (!rl.ok) return rateLimitResponse(rl.retryAfterSec);

  const { id } = await params;
  if (!UUID_RE.test(id)) {
    return NextResponse.json({ success: false, error: 'Invalid lead id.' }, { status: 400 });
  }

  // 1. Get campaign_id before deleting so we can refresh counters (own row only).
  const { data: lead } = await auth.supabase.from('leads').select('campaign_id').eq('id', id).single();

  // 2. Cascade delete outreach events
  await auth.supabase.from('outreach_events').delete().eq('lead_id', id);

  // 3. Delete lead
  const { error } = await auth.supabase.from('leads').delete().eq('id', id);
  if (error) {
    logError('DELETE /api/leads/[id]', error, { leadId: id });
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  // 4. Refresh campaign counters
  if (lead?.campaign_id) {
    await refreshCampaignCounters(auth.supabase, lead.campaign_id);
  }

  return NextResponse.json({ success: true, deletedId: id });
}
