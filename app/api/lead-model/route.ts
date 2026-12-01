import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/api-auth';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit';
import { logError } from '@/lib/http';
import { loadUserLeadModel, retrainUserLeadModel, toLeadModelSummary } from '@/lib/lead-model';

export async function GET() {
  const auth = await requireUser();
  if (!auth.ok) return auth.response;

  try {
    const model = await loadUserLeadModel(auth.user.id, auth.supabase);
    return NextResponse.json({ model: toLeadModelSummary(model) });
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
    const model = await retrainUserLeadModel(auth.supabase, auth.user.id);
    return NextResponse.json({ model: toLeadModelSummary(model) });
  } catch (err) {
    logError('POST /api/lead-model', err, { userId: auth.user.id });
    return NextResponse.json({ error: 'Failed to retrain lead model.' }, { status: 500 });
  }
}
