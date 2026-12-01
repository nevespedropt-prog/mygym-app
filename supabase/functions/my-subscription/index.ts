// MY GYM London: a member cancels their own monthly membership from the website (Wix stays the record and takes the money).
// Verify JWT OFF (the hourly job has no login): the function checks the member's login, or the cron secret, itself.
//   {"action":"status"}  -> {enabled, mode: "next" | "one_more" | "waiting" | "ending" | "request" | "none", date, plan}
//   {"action":"cancel","expect":"next"|"one_more"}  -> the same, after cancelling
//   {"action":"run-due"} (x-cron-secret)   -> finishes cancellations that were waiting for one more payment
// The rule is the one in the Terms: at least 1 week's notice before the next billing date. With less notice, one more payment is
// taken and the plan ends after it. Yearly plans, pauses and plan changes stay requests that a person confirms.
// Every cancellation appears in the back office under membership requests. Switch app_flags 'web_manage': off | test | on.
import { createClient } from "npm:@supabase/supabase-js@2";

const ALLOWED_ORIGINS = ["https://www.mygymlondon.co.uk", "https://mygymlondon.co.uk", "https://app.mygymlondon.co.uk", "https://nevespedropt-prog.github.io", "http://localhost:8137"];
const cors = (req: Request) => ({
  "Access-Control-Allow-Origin": ALLOWED_ORIGINS.includes(req.headers.get("origin") ?? "") ? req.headers.get("origin")! : ALLOWED_ORIGINS[0],
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS", "Vary": "Origin",
});
const json = (req: Request, status: number, body: Record<string, unknown>) => new Response(JSON.stringify(body), { status, headers: { ...cors(req), "Content-Type": "application/json" } });
// deno-lint-ignore no-explicit-any
async function wix(method: string, path: string, body?: unknown): Promise<{ ok: boolean; status: number; data: any }> {
  const r = await fetch("https://www.wixapis.com" + path, { method, signal: AbortSignal.timeout(25000),
    headers: { "Content-Type": "application/json", Authorization: Deno.env.get("WIX_API_KEY")!, "wix-site-id": Deno.env.get("WIX_SITE_ID")! }, body: body === undefined ? undefined : JSON.stringify(body) });
  let data = null; try { data = await r.json(); } catch (_e) { /* empty */ }
  return { ok: r.ok, status: r.status, data };
}
const NOTICE_DAYS = 7;
const BUSY = "We could not reach the payment system. Nothing was changed. Please try again in a minute, or email info@mygymlondon.co.uk.";
const pretty = (iso: string) => new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", day: "numeric", month: "long", year: "numeric" }).format(new Date(iso));
const day = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date(iso));

// deno-lint-ignore no-explicit-any
type Db = any;
async function readOrder(id: string) {
  const r = await wix("GET", `/pricing-plans/v2/orders/${encodeURIComponent(id)}`);
  return r.ok ? r.data?.order ?? null : null;
}
/** What this member can do right now, from Wix itself (never from our copy alone). */
async function state(db: Db, email: string) {
  const { data: rows } = await db.from("wix_orders").select("order_id, plan_name, status").ilike("email", email.replace(/[%_\\]/g, "\\$&")).in("status", ["ACTIVE", "PAUSED"]);
  const mine = (rows ?? []).filter((o: { plan_name: string }) => !/payg|pay as you go/i.test(o.plan_name));
  if (!mine.length) return { mode: "none" as const };
  if (mine.length > 1) return { mode: "request" as const };
  const o = await readOrder(mine[0].order_id);
  if (!o) throw new Error("order_read");
  const plan = String(o.planName ?? mine[0].plan_name), unit = o.pricing?.subscription?.cycleDuration?.unit ?? "", end = String(o.currentCycle?.endedDate ?? "");
  const base = { plan, orderId: String(o.id), periodEnd: end, date: end ? pretty(end) : "" };
  if (o.autoRenewCanceled) return { ...base, mode: "ending" as const };
  const { data: w } = await db.from("scheduled_cancellations").select("period_end").eq("order_id", base.orderId).eq("status", "waiting").maybeSingle();
  if (w) return { ...base, mode: "waiting" as const, date: pretty(w.period_end) };
  if (o.status !== "ACTIVE" || unit !== "MONTH" || !end) return { ...base, mode: "request" as const };
  return { ...base, mode: Date.parse(end) - Date.now() >= NOTICE_DAYS * 86400_000 ? "next" as const : "one_more" as const };
}
const publicState = (s: Record<string, unknown>) => ({ mode: s.mode, date: s.date ?? "", plan: s.plan ?? "" });
const stopAtNextPayment = (id: string) => wix("POST", `/pricing-plans/v2/orders/${encodeURIComponent(id)}/cancel`, { effectiveAt: "NEXT_PAYMENT_DATE" });

async function runDue(db: Db) {
  const { data: due } = await db.from("scheduled_cancellations").select("id, order_id, request_id, period_end").eq("status", "waiting").lt("period_end", new Date().toISOString()).limit(25);
  let done = 0, stopped = 0, waiting = 0;
  const close = async (row: { id: string; request_id: string | null }, status: "done" | "stopped") => {
    await db.from("scheduled_cancellations").update({ status, done_at: new Date().toISOString() }).eq("id", row.id);
    if (status === "done" && row.request_id) await db.from("membership_requests").update({ status: "done", resolved_at: new Date().toISOString(), staff_note: "Cancelled automatically after the last payment." }).eq("id", row.request_id);
  };
  for (const row of due ?? []) {
    if (row.request_id) {
      const { data: q } = await db.from("membership_requests").select("status").eq("id", row.request_id).maybeSingle();
      if (q && (q.status === "withdrawn" || q.status === "declined")) { await close(row, "stopped"); stopped++; continue; }
    }
    const o = await readOrder(row.order_id);
    if (!o) { waiting++; continue; }
    if (o.autoRenewCanceled || o.status === "CANCELED" || o.status === "ENDED") { await close(row, "done"); done++; continue; }
    // only after the new month has started, so that the one extra payment is the last one
    if (o.status === "ACTIVE" && Date.parse(o.currentCycle?.startedDate ?? "") >= Date.parse(row.period_end) - 86400_000) {
      const r = await stopAtNextPayment(row.order_id);
      if (r.ok) { await close(row, "done"); done++; await db.from("wix_orders").update({ auto_renew_canceled: true }).eq("order_id", row.order_id); }
      else { console.error("my-subscription run-due", r.status); waiting++; }
    } else waiting++;
  }
  return { done, stopped, waiting };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  if (req.method !== "POST") return json(req, 405, { error: "Bad request" });
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  // deno-lint-ignore no-explicit-any
  let b: any; try { b = await req.json(); } catch { return json(req, 400, { error: "Bad request" }); }
  try {
    if (b.action === "run-due") {
      const want = Deno.env.get("CRON_SECRET") ?? "";
      if (!want || req.headers.get("x-cron-secret") !== want) return json(req, 401, { error: "Not allowed" });
      return json(req, 200, await runDue(db));
    }
    const { data: u } = await db.auth.getUser((req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, ""));
    const user = u?.user;
    if (!user?.email || !user.email_confirmed_at) return json(req, 401, { error: "Please log in first." });
    const email = user.email.toLowerCase();
    const { data: flag } = await db.from("app_flags").select("mode, test_emails").eq("key", "web_manage").maybeSingle();
    const enabled = flag?.mode === "on" || (flag?.mode === "test" && (flag.test_emails ?? []).map((e: string) => e.toLowerCase()).includes(email));
    if (!enabled) return json(req, b.action === "status" ? 200 : 403, { enabled: false, error: "Not switched on yet." });
    const s = await state(db, email) as Record<string, string>;
    if (b.action === "status") return json(req, 200, { enabled: true, ...publicState(s) });
    if (b.action !== "cancel") return json(req, 400, { error: "Bad request" });

    if (s.mode !== "next" && s.mode !== "one_more") return json(req, 409, { error: "This membership can't be cancelled here. Please send a request instead.", ...publicState(s) });
    // the member must have agreed to what will really happen (the week's notice can pass while the page is open)
    if (b.expect !== s.mode) return json(req, 409, { error: "The details changed. Please read them again and confirm.", ...publicState(s) });
    const { data: open } = await db.from("membership_requests").select("id").eq("email", email).eq("status", "received").limit(1).maybeSingle();
    if (open) return json(req, 409, { error: "You already have a request waiting. Withdraw it first, then cancel." });

    const now = s.mode === "next";
    if (now) {
      const r = await stopAtNextPayment(s.orderId);
      if (!r.ok) { console.error("my-subscription cancel", r.status); return json(req, 502, { error: BUSY }); }
    }
    const { data: rec, error } = await db.from("membership_requests").insert({
      email, user_id: user.id, request_type: "cancel", from_date: day(s.periodEnd), order_id: s.orderId, plan_name: s.plan,
      reason: now ? "Cancelled by the member on the website. No action needed." : "Cancelled by the member with less than a week's notice: one more payment, then it ends by itself. No action needed.",
      status: now ? "done" : "received", resolved_at: now ? new Date().toISOString() : null,
    }).select("id").single();
    if (!now) {
      const { error: e2 } = await db.from("scheduled_cancellations").upsert({ order_id: s.orderId, email, request_id: rec?.id ?? null, period_end: s.periodEnd, status: "waiting", done_at: null }, { onConflict: "order_id" });
      if (error || e2) { console.error("my-subscription record", error?.message ?? e2?.message); return json(req, 502, { error: BUSY }); }
    } else {
      await db.from("wix_orders").update({ auto_renew_canceled: true }).eq("order_id", s.orderId);
    }
    const { data: prof } = await db.from("profiles").select("full_name").eq("id", user.id).maybeSingle();
    await db.rpc("queue_email", {
      p_template: "admin-change-request", p_user_id: null, p_to: "info@mygymlondon.co.uk",
      p_vars: { person_name: prof?.full_name || email, request_type: now ? "Cancelled (done automatically)" : "Cancel after one more payment (automatic)", from_date: s.date, reason: "Done on the website. No action needed.", sla: "no reply needed", admin_url: "https://admin.mygymlondon.co.uk/#/members" },
      p_key: "selfcancel:" + s.orderId + ":" + s.mode,
    });
    return json(req, 200, { enabled: true, mode: now ? "ending" : "waiting", date: s.date, plan: s.plan });
  } catch (e) {
    console.error("my-subscription failed", String((e as Error)?.message ?? e));
    return json(req, 502, { error: BUSY });
  }
});
