import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let cachedClient: SupabaseClient<any> | null = null;

/**
 * Creates a stateless, cookie-free Supabase client dedicated exclusively
 * to READ-ONLY analytics queries for the Remote MCP Server.
 *
 * Security invariant:
 * - Never persists browser sessions or reads cookies.
 * - Only SELECT queries on non-PII operational tables are ever issued by MCP tools.
 */
export function getMcpReadOnlySupabase(): SupabaseClient<any> {
  if (cachedClient) {
    return cachedClient;
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!url || !key) {
    throw new Error(
      "Supabase environment variables (NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY) are not configured."
    );
  }

  cachedClient = createClient<any>(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });

  return cachedClient;
}
