// SplitSmart frontend Supabase configuration
// Paste your existing Supabase Project URL and Publishable Key below.
// NEVER put the Supabase Secret / service-role key in frontend code.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = "https://jbxyorwjqrlaydmgmevy.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_I-3LRYnRWeSYxxCnWAQeMg_HaIovwdC";

export const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);

export const API_BASE_URL = "http://127.0.0.1:8010";
