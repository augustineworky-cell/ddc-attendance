// Supabase Edge Function: col-photo-sign
// Deploy with verify_jwt = FALSE. Security is the Staffly session token: the database function
// col_photo_url() checks that the caller may see this visit, then this function signs the photo for 5 minutes.
// The browser never chooses the bucket or path.
import { createClient } from "npm:@supabase/supabase-js@2";

const ORIGINS = (Deno.env.get("STAFFLY_ORIGINS") ?? "https://toliflow.vercel.app")
  .split(",").map((s) => s.trim()).filter(Boolean);

const url = Deno.env.get("SUPABASE_URL")!;
const anon = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { auth: { persistSession: false } });
const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

function cors(origin: string | null) {
  const ok = origin && ORIGINS.includes(origin);
  return {
    "Access-Control-Allow-Origin": ok ? origin! : ORIGINS[0],
    "Access-Control-Allow-Headers": "content-type, authorization, apikey, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}
const send = (o: unknown, origin: string | null, status = 200) =>
  new Response(JSON.stringify(o), { status, headers: { ...cors(origin), "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  const origin = req.headers.get("origin");
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(origin) });
  if (req.method !== "POST") return send({ status: "BAD_REQUEST" }, origin, 405);
  let b: any;
  try { b = await req.json(); } catch { return send({ status: "BAD_REQUEST" }, origin, 400); }
  const token = String(b?.token ?? ""), visitId = Number(b?.visit_id), kind = String(b?.kind ?? "");
  if (!token || !Number.isFinite(visitId) || !["shop", "cheque"].includes(kind)) return send({ status: "BAD_REQUEST" }, origin, 400);

  const { data, error } = await anon.rpc("col_photo_url", { p_token: token, p_visit_id: visitId, p_kind: kind });
  if (error) return send({ status: "ERROR" }, origin, 401);
  if (!data || data.status !== "SUCCESS") return send({ status: data?.status ?? "ERROR" }, origin, 200);

  const { data: s, error: e2 } = await admin.storage.from(data.bucket).createSignedUrl(data.path, data.expires_in ?? 300);
  if (e2 || !s?.signedUrl) return send({ status: "NO_FILE" }, origin, 200);
  return send({ status: "SUCCESS", url: s.signedUrl }, origin);
});
