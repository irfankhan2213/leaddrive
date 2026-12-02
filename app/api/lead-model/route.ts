import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/api-auth';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit';
import { logError } from '@/lib/http';
import {
  isLocalPythonTrainerAvailable,
  loadUserLeadModel,
  retrainUserLeadModel,
  toLeadModelSummary
} from '@/lib/lead-model';
import type { Lead, OutreachEvent } from '@/lib/types';

const MAX_EXPORT_LEADS = 500;
const MAX_EXPORT_EVENTS = 2000;

export async function GET(req: Request) {
  const auth = await requireUser();
  if (!auth.ok) return auth.response;

  const url = new URL(req.url);
  const format = url.searchParams.get('format');

  try {
    if (format === 'dataset') {
      const { data: leadsData, error: leadsError } = await auth.supabase
        .from('leads')
        .select('*')
        .eq('user_id', auth.user.id)
        .order('created_at', { ascending: false })
        .limit(MAX_EXPORT_LEADS);

      if (leadsError) {
        logError('GET /api/lead-model:dataset-leads', leadsError, { userId: auth.user.id });
        return NextResponse.json({ error: 'Failed to export lead dataset.' }, { status: 500 });
      }

      const leads = (leadsData || []) as Lead[];
      const leadIds = leads.map((lead) => lead.id).filter(Boolean);
      const events: OutreachEvent[] = [];

      for (let i = 0; i < leadIds.length && events.length < MAX_EXPORT_EVENTS; i += 200) {
        const chunk = leadIds.slice(i, i + 200);
        const remaining = MAX_EXPORT_EVENTS - events.length;
        const { data: eventsData, error: eventsError } = await auth.supabase
          .from('outreach_events')
          .select('id, lead_id, event_type, created_at, event_data')
          .in('lead_id', chunk)
          .order('created_at', { ascending: false })
          .limit(remaining);

        if (eventsError) {
          logError('GET /api/lead-model:dataset-events', eventsError, { userId: auth.user.id });
          return NextResponse.json({ error: 'Failed to export outreach events dataset.' }, { status: 500 });
        }

        if (Array.isArray(eventsData)) {
          events.push(...(eventsData as OutreachEvent[]));
        }
      }

      return NextResponse.json({ leads, events });
    }

    const state = await loadUserLeadModel(auth.user.id, auth.supabase);
    return NextResponse.json({
      model: toLeadModelSummary(state),
      localPythonAvailable: isLocalPythonTrainerAvailable()
    });
  } catch (err) {
    logError('GET /api/lead-model', err, { userId: auth.user.id });
    return NextResponse.json({ error: 'Failed to load lead model.' }, { status: 500 });
  }
}

export async function POST(req: Request) {
  const auth = await requireUser();
  if (!auth.ok) return auth.response;

  const rl = checkRateLimit(req, 'lead_model_retrain', 20, 60_000);
  if (!rl.ok) return rateLimitResponse(rl.retryAfterSec);

  try {
    const state = await retrainUserLeadModel(auth.supabase, auth.user.id);
    return NextResponse.json({
      model: toLeadModelSummary(state),
      localPythonAvailable: isLocalPythonTrainerAvailable()
    });
  } catch (err) {
    logError('POST /api/lead-model', err, { userId: auth.user.id });
    return NextResponse.json({ error: 'Failed to retrain lead model.' }, { status: 500 });
  }
}
