import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/serverAuth';
import { getServerSupabaseClient } from '@/lib/supabaseServer';

const CONFIG_KEY_AUDIT_LOGS = 'pogh_activity_logs';

export async function GET(req: NextRequest) {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }
    if (user.role !== 'admin') {
      return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });
    }

    const client = getServerSupabaseClient();
    if (!client) {
      return NextResponse.json({ success: true, logs: [], synced: false });
    }

    const { data, error } = await client
      .from('pogh_auth_config')
      .select('value')
      .eq('key', CONFIG_KEY_AUDIT_LOGS)
      .maybeSingle();

    if (error || !data?.value) {
      return NextResponse.json({ success: true, logs: [], synced: !error });
    }

    try {
      const parsed = JSON.parse(data.value);
      return NextResponse.json({
        success: true,
        logs: Array.isArray(parsed) ? parsed : [],
        synced: true,
      });
    } catch {
      return NextResponse.json({ success: true, logs: [], synced: true });
    }
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err?.message || 'Error fetching logs' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }
    if (user.role !== 'admin' && user.role !== 'operator') {
      return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });
    }

    let body: any;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ success: false, error: 'Invalid JSON' }, { status: 400 });
    }

    const entry = {
      id: String(body?.id || `log-${Date.now()}`).slice(0, 64),
      timestamp: typeof body?.timestamp === 'string' ? body.timestamp : new Date().toISOString(),
      user: user.displayName || user.username,
      action: String(body?.action || 'UPDATE').slice(0, 24),
      title: String(body?.title || '').slice(0, 160),
      details: String(body?.details || '').slice(0, 400),
    };

    if (!entry.title) {
      return NextResponse.json({ success: false, error: 'Title is required' }, { status: 400 });
    }

    const client = getServerSupabaseClient();
    if (!client) {
      return NextResponse.json({ success: true, synced: false });
    }

    const { data } = await client
      .from('pogh_auth_config')
      .select('value')
      .eq('key', CONFIG_KEY_AUDIT_LOGS)
      .maybeSingle();

    let existing: any[] = [];
    if (data?.value) {
      try {
        const parsed = JSON.parse(data.value);
        if (Array.isArray(parsed)) existing = parsed;
      } catch {}
    }

    const updated = [entry, ...existing].slice(0, 200);
    const { error: saveErr } = await client.from('pogh_auth_config').upsert({
      key: CONFIG_KEY_AUDIT_LOGS,
      value: JSON.stringify(updated),
      updated_at: new Date().toISOString(),
    });

    if (saveErr) {
      return NextResponse.json({ success: false, synced: false, error: saveErr.message }, { status: 500 });
    }

    return NextResponse.json({ success: true, synced: true });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err?.message || 'Error saving audit log' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }
    if (user.role !== 'admin') {
      return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });
    }

    const client = getServerSupabaseClient();
    if (!client) {
      return NextResponse.json({ success: true, synced: false });
    }

    const { error } = await client.from('pogh_auth_config').upsert({
      key: CONFIG_KEY_AUDIT_LOGS,
      value: '[]',
      updated_at: new Date().toISOString(),
    });

    if (error) {
      return NextResponse.json({ success: false, error: error.message }, { status: 500 });
    }

    return NextResponse.json({ success: true, synced: true });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err?.message || 'Error clearing logs' }, { status: 500 });
  }
}
