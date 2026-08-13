/* Beadify · Supabase client (anon-key, per-page tenant routing)
   When DB creds are absent (plan without database), getDb() returns null
   and the API degrades to 503 — the client app stays fully functional offline. */
'use strict';

const supabaseUrl = process.env.SUPABASE_URL;
const supabaseAnonKey = process.env.SUPABASE_ANON_KEY;
const supabaseInstanceId = process.env.SUPABASE_INSTANCE_ID;

let client = null;
let failed = false;
function getDb() {
  if (client || failed) return client;
  if (!supabaseUrl || !supabaseAnonKey || !supabaseInstanceId) return null;
  // lazy require so the server starts even if the SDK isn't installed yet;
  // a missing/broken SDK degrades to cloud-off instead of crashing the process
  try {
    const { createClient } = require('@supabase/supabase-js');
    client = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { 'X-Instance-ID': supabaseInstanceId } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
  } catch (e) {
    failed = true;
    console.error('Supabase SDK unavailable, cloud disabled:', e.message);
    return null;
  }
  return client;
}
function isReady() { return getDb() !== null; }

module.exports = { getDb, isReady };
