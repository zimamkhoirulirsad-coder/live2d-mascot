// Supabase Edge Function: generate-live2d
// Secrets required (set in Supabase Dashboard -> Edge Functions -> Secrets):
//   GEMINI_API_KEY       - Billing-enabled Google AI Studio key (never exposed to browser)
//   SUPABASE_URL         - Provided automatically by Supabase runtime
//   SUPABASE_SERVICE_ROLE_KEY - Provided automatically by Supabase runtime
//   SUPABASE_ANON_KEY    - Provided automatically by Supabase runtime

import { createClient } from 'jsr:@supabase/supabase-js@2';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const NB3_MODEL = Deno.env.get('NB3_MODEL') ?? 'gemini-nano-banana-3';
const NB3_URL = 'https://generativelanguage.googleapis.com/v1beta/interactions';
const JOB_COST_CREDITS = Number(Deno.env.get('JOB_COST_CREDITS') ?? '1');

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  if (req.method !== 'POST') {
    return json({ error: 'Method not allowed' }, 405);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const geminiKey = Deno.env.get('GEMINI_API_KEY');

  if (!supabaseUrl || !anonKey || !serviceKey) {
    return json({ error: 'Missing Supabase runtime configuration' }, 500);
  }
  if (!geminiKey) {
    return json({ error: 'GEMINI_API_KEY secret is not configured on this Edge Function' }, 503);
  }

  const authHeader = req.headers.get('Authorization');
  if (!authHeader) {
    return json({ error: 'Missing Authorization header' }, 401);
  }

  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
  });
  const { data: userData, error: userError } = await userClient.auth.getUser();
  if (userError || !userData.user) {
    return json({ error: 'Unauthorized' }, 401);
  }
  const userId = userData.user.id;

  let payload: { characterName?: string; masterPath?: string };
  try {
    payload = await req.json();
  } catch {
    return json({ error: 'Invalid JSON body' }, 400);
  }

  const characterName = (payload.characterName ?? '').trim().slice(0, 80);
  const masterPath = (payload.masterPath ?? '').trim();
  if (!characterName || !masterPath.startsWith(`${userId}/`)) {
    return json({ error: 'Invalid characterName or masterPath' }, 400);
  }

  const admin = createClient(supabaseUrl, serviceKey);

  // 1. Check credit balance before creating job
  const { data: creditRow } = await admin
    .from('user_credits')
    .select('balance')
    .eq('user_id', userId)
    .maybeSingle();

  const currentBalance = creditRow?.balance ?? 0;
  if (currentBalance < JOB_COST_CREDITS) {
    return json({ error: 'insufficient_credits', balance: currentBalance, required: JOB_COST_CREDITS }, 402);
  }

  // 2. Create job record in `processing` state
  const { data: job, error: jobErr } = await admin
    .from('character_jobs')
    .insert({
      user_id: userId,
      character_name: characterName,
      master_path: masterPath,
      status: 'processing',
      cost_credits: JOB_COST_CREDITS,
    })
    .select('id')
    .single();

  if (jobErr || !job) {
    return json({ error: 'Failed to create job record', detail: jobErr?.message }, 500);
  }

  // 3. Optimistic debit (prevents double-spend race conditions)
  const { data: debited, error: debitErr } = await admin
    .from('user_credits')
    .update({ balance: currentBalance - JOB_COST_CREDITS })
    .eq('user_id', userId)
    .gte('balance', JOB_COST_CREDITS)
    .select('balance')
    .single();

  if (debitErr || !debited) {
    await admin
      .from('character_jobs')
      .update({ status: 'failed', error_message: 'insufficient_credits' })
      .eq('id', job.id);
    return json({ error: 'insufficient_credits' }, 402);
  }

  await admin.from('credit_transactions').insert({
    user_id: userId,
    delta: -JOB_COST_CREDITS,
    reason: 'generate_live2d',
    reference_id: job.id,
  });

  try {
    // 4. Download the user's master image from private Storage
    const { data: masterBlob, error: dlErr } = await admin.storage
      .from('character-masters')
      .download(masterPath);
    if (dlErr || !masterBlob) {
      throw new Error(`Failed to download master image: ${dlErr?.message}`);
    }
    const masterBytes = new Uint8Array(await masterBlob.arrayBuffer());
    const masterB64 = btoa(String.fromCharCode(...masterBytes));

    // 5. Call Gemini / Nano Banana 3 for Pass 1 decomposition
    //    (Extend with P2/P3/P4 + mouth kit + closed eyes worker pipeline for full 21+ part packs.)
    const nb3Res = await fetch(NB3_URL, {
      method: 'POST',
      headers: {
        'x-goog-api-key': geminiKey,
        'Content-Type': 'application/json',
        'Api-Revision': '2026-05-20',
      },
      body: JSON.stringify({
        model: NB3_MODEL,
        input: [
          { type: 'image', mime_type: masterBlob.type || 'image/png', data: masterB64 },
          {
            type: 'text',
            text:
              'Decompose this full-body anime character illustration into 6 separate full-canvas registered layers for Live2D rigging. ' +
              'Keep every layer at the exact original position, scale, line art and colors. ' +
              'Layer 0: plain background only. Layer 1: complete rear hair painted solid and opaque behind the entire face in dark nape shadow. ' +
              'Layer 2: body only (extended neck under jaw, torso, skirt/trousers, legs, shoes). ' +
              'Layer 3: both arms and hands with rounded shoulder caps. ' +
              'Layer 4: whole head. Layer 5: head accessories only. Layers 1-5 must be transparent RGBA PNG.',
          },
        ],
        generation_config: { thinking_level: 'high' },
        response_format: { type: 'image', aspect_ratio: '3:4', mime_type: 'image/png', image_size: '2K' },
      }),
    });

    if (!nb3Res.ok) {
      const errText = await nb3Res.text();
      throw new Error(`NB3 API HTTP ${nb3Res.status}: ${errText.slice(0, 300)}`);
    }

    const nb3Json = await nb3Res.json();
    const layers: string[] = [];
    const walk = (node: unknown) => {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) {
        node.forEach(walk);
        return;
      }
      const rec = node as Record<string, unknown>;
      if (rec.type === 'image' && typeof rec.data === 'string') {
        layers.push(rec.data);
        return;
      }
      Object.values(rec).forEach(walk);
    };
    walk(nb3Json);

    const prefix = `${userId}/${job.id}`;
    for (let i = 0; i < layers.length; i++) {
      const bin = Uint8Array.from(atob(layers[i]), (c) => c.charCodeAt(0));
      const { error: upErr } = await admin.storage
        .from('character-packs')
        .upload(`${prefix}/raw/p1_layer_${i}.png`, bin, {
          contentType: 'image/png',
          upsert: true,
        });
      if (upErr) throw new Error(`Storage upload failed for layer ${i}: ${upErr.message}`);
    }

    const { data: pubUrl } = admin.storage
      .from('character-packs')
      .getPublicUrl(`${prefix}/`);

    await admin
      .from('character_jobs')
      .update({ status: 'completed', pack_url: pubUrl.publicUrl })
      .eq('id', job.id);

    return json({
      jobId: job.id,
      status: 'completed',
      layerCount: layers.length,
      packUrl: pubUrl.publicUrl,
      balance: debited.balance,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    // Refund credits automatically on failure
    await admin
      .from('user_credits')
      .update({ balance: debited.balance + JOB_COST_CREDITS })
      .eq('user_id', userId);
    await admin.from('credit_transactions').insert({
      user_id: userId,
      delta: JOB_COST_CREDITS,
      reason: 'refund_generate_failed',
      reference_id: job.id,
    });
    await admin
      .from('character_jobs')
      .update({ status: 'failed', error_message: message.slice(0, 500) })
      .eq('id', job.id);

    return json({ error: 'generation_failed', detail: message, jobId: job.id }, 502);
  }
});
