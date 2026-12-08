// MY GYM London: the website sends a signed-in customer to a Wix PAYMENT PAGE and nothing else. Verify JWT ON.
//   {"action":"mode"}                        -> {enabled}
//   {"action":"plan","plan":"<website plan name>"}  -> {url}   memberships and the pay as you go gym visit
//   {"action":"class","class_id":1,"date":"YYYY-MM-DD"} -> {url}   one pay as you go class
// The class booking is only "created" (it holds no place) until Wix takes the payment; Wix then confirms it and the
// 5-minute sync copies it into the app, the website and the back office. Prices always come from Wix, never from the browser.
// The payment page is made as an ordinary visitor of the "MyGym website payments" connection (a public id, no secret), and Wix brings
// the customer back to BACK afterwards. Switch app_flags 'web_pay': off | test | on. Secrets: WIX_API_KEY (Bookings, Pricing Plans), WIX_SITE_ID.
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
const PLANS_APP = "1522827f-c56c-a5c9-2ac9-00f9e6ae12d3", BOOKINGS_APP = "13d21c63-b5ec-5912-8397-c3a5ddb27a97";
// website plan name -> Wix plan. member: false = can be bought on top of a membership.
const PLANS: Record<string, { id: string; member: boolean }> = {
  "Gym Membership": { id: "b4e03f4a-7153-48ae-a2b0-3cf151e550ac", member: true },
  "Exercise Class Only Membership": { id: "d65b7cac-3ed7-4115-9832-a464a9481885", member: true },
  "Gym & Exercise Class Membership": { id: "fc8df227-f234-4b82-a6c2-2e674a369305", member: true },
  "Gym, Classes & 2 Personal Training Membership": { id: "ac373cfb-793e-477a-82f8-387845f55b5b", member: true },
  "Exercise Classes (Annual)": { id: "99052078-676a-4d0b-b733-98cf1af6594e", member: true },
  "Gym & Exercise Class Membership (Annual)": { id: "8f33a3ff-f531-4a05-b007-d5a98143003f", member: true },
  "Small Group Personal Training": { id: "39c57d25-ff0d-4433-aba3-72784fa05d4d", member: false },   // 90 pounds per person, 4 sessions
  "Pay as you go gym visit": { id: "b0a85203-cbb9-4232-b91d-8312b62c8ee8", member: false },
};
const MAX_PER_HOUR = 8, MAX_DAYS = 21;        // the booking sync looks 22 days ahead
const BUSY = "The payment page could not be opened. Please try again in a minute, or email info@mygymlondon.co.uk.";
const london = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(d);
const londonHM = (d: Date) => new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d);
const weekday = (date: string) => ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][new Date(date + "T12:00:00Z").getUTCDay()];
const clean = (s: string) => s.replace(/[<>"'`\\\u0000-\u001f\u007f]/g, "").trim().slice(0, 40);

const CLIENT_ID = "69f8c5b5-7485-4e61-b121-783986cffa0a";   // public: Wix only sends people back to the domains listed on it
const BACK = "https://www.mygymlondon.co.uk/my-bookings.html?back=payment";
const OURS = /^https:\/\/(www\.|join\.)?mygymlondon\.co\.uk\//;
// deno-lint-ignore no-explicit-any
async function asVisitor(path: string, body: unknown, token?: string, method = "POST"): Promise<{ ok: boolean; status: number; data: any }> {
  const r = await fetch("https://www.wixapis.com" + path, { method, signal: AbortSignal.timeout(25000), headers: { "Content-Type": "application/json", ...(token ? { Authorization: token } : {}) }, body: JSON.stringify(body) });
  let data = null; try { data = await r.json(); } catch (_e) { /* empty */ }
  return { ok: r.ok, status: r.status, data };
}
/** A Wix cart with one item, and the address of its payment page, which returns the customer to BACK. */
async function payPage(catalogReference: Record<string, unknown>, email: string): Promise<{ cartId: string; url: string } | { error: string }> {
  const t = await asVisitor("/oauth2/token", { clientId: CLIENT_ID, grantType: "anonymous" });
  const token = String(t.data?.access_token ?? "");
  if (!token) return { error: "token_" + t.status };
  const items = [{ catalogReference, quantity: 1 }];
  const c = await asVisitor("/ecom/v2/carts", { catalogItems: items }, token);
  if (!c.ok) return { error: "cart_" + c.status + " " + String(c.data?.details?.applicationError?.code ?? "") };
  const cartId = String(c.data?.cart?.id ?? "");
  // fill in the customer's email so the membership lands on this account; if Wix refuses, they type it themselves
  const pre = await asVisitor(`/ecom/v1/checkouts/${cartId}`, { checkout: { buyerInfo: { email } } }, token, "PATCH");
  if (!pre.ok) console.error("web-pay email not filled", pre.status);
  const rs = await asVisitor("/redirect-session/v1/redirect-session", { ecomCheckout: { checkoutId: cartId }, callbacks: { postFlowUrl: BACK, thankYouPageUrl: BACK } }, token);
  const url = String(rs.data?.redirectSession?.fullUrl ?? "");
  if (!rs.ok || !OURS.test(url)) return { error: "redirect_" + rs.status };
  return { cartId, url };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  if (req.method !== "POST") return json(req, 405, { error: "Bad request" });
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data: u } = await db.auth.getUser((req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, ""));
  const user = u?.user;
  if (!user?.email || !user.email_confirmed_at) return json(req, 401, { error: "Please log in first." });
  const email = user.email.toLowerCase();
  // deno-lint-ignore no-explicit-any
  let b: any; try { b = await req.json(); } catch { return json(req, 400, { error: "Bad request" }); }
  const { data: flag } = await db.from("app_flags").select("mode, test_emails").eq("key", "web_pay").maybeSingle();
  const enabled = flag?.mode === "on" || (flag?.mode === "test" && (flag.test_emails ?? []).map((e: string) => e.toLowerCase()).includes(email));
  if (b.action === "mode") return json(req, 200, { enabled });
  if (!enabled) return json(req, 403, { error: "Paying from this page is not switched on yet." });

  const since = new Date(Date.now() - 3600_000).toISOString();
  const { count } = await db.from("web_checkouts").select("id", { count: "exact", head: true }).eq("user_id", user.id).gte("created_at", since);
  if ((count ?? 0) >= MAX_PER_HOUR) return json(req, 429, { error: "Too many tries. Please wait a while, or email info@mygymlondon.co.uk." });

  try {
    if (b.action === "plan") {
      const name = String(b.plan ?? ""), plan = Object.hasOwn(PLANS, name) ? PLANS[name] : null;
      if (!plan) return json(req, 400, { error: "This plan is not sold online yet. Please email info@mygymlondon.co.uk." });
      if (plan.member) {
        // never a second membership on top of the first: changing plan goes through "Manage my plan"
        const { data: has } = await db.from("wix_orders").select("order_id, plan_name, auto_renew_canceled").ilike("email", email.replace(/[%_\\]/g, "\\$&")).in("status", ["ACTIVE", "PAUSED"]);
        if ((has ?? []).some((o) => !/payg|pay as you go|^small group/i.test(o.plan_name) && !o.auto_renew_canceled)) return json(req, 409, { error: "You already have a membership. To change it, use Manage my plan on your account page." });
      }
      const p = await payPage({ appId: PLANS_APP, catalogItemId: plan.id, options: { type: "PLAN", planOptions: { membersOnly: false, pricingVariantId: plan.id } } }, email);
      if ("error" in p) {
        console.error("web-pay plan", name, p.error);
        return json(req, 502, { error: /ITEM_NOT_FOUND/.test(p.error) ? "This plan is not on sale online yet. Please email info@mygymlondon.co.uk." : BUSY });
      }
      await db.from("web_checkouts").insert({ user_id: user.id, kind: "plan", what: name, cart_id: p.cartId });
      return json(req, 200, { url: p.url });
    }

    if (b.action === "class") {
      // nobody pays for a class on the website without the health check
      const { data: healthy } = await db.rpc("_health_ok", { p_user: user.id });
      if (healthy === false) return json(req, 400, { error: "Please complete your health check before booking.", code: "health" });
      const classId = Number(b.class_id), date = String(b.date ?? ""), today = london(new Date());
      if (!Number.isInteger(classId) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return json(req, 400, { error: "Bad request" });
      const { data: cls } = await db.from("classes").select("name, kind, day_name, start_time").eq("id", classId).eq("active", true).maybeSingle();
      if (!cls || cls.kind !== "class") return json(req, 400, { error: "Class not available" });
      const time = String(cls.start_time).slice(0, 5);
      const last = london(new Date(Date.now() + MAX_DAYS * 86400_000));
      if (date < today || (date === today && time <= londonHM(new Date()))) return json(req, 400, { error: "That class has already started" });
      if (date > last) return json(req, 400, { error: "Pay as you go classes can be booked up to 3 weeks ahead." });
      if (weekday(date) !== cls.day_name) return json(req, 400, { error: "That class doesn't run on this date" });
      const { data: off } = await db.from("class_cancellations").select("class_id").eq("class_id", classId).eq("date", date).maybeSingle();
      if (off) return json(req, 400, { error: "That class has been cancelled" });
      const { data: dup } = await db.from("class_bookings").select("id").eq("class_id", classId).eq("date", date).eq("user_id", user.id).maybeSingle();
      if (dup) return json(req, 400, { error: "You have already booked this class" });

      const sv = await wix("POST", "/_api/bookings/v2/services/query", { query: { paging: { limit: 100 } } });
      if (!sv.ok) return json(req, 502, { error: BUSY });
      // deno-lint-ignore no-explicit-any
      const same = (sv.data?.services ?? []).filter((s: any) => String(s.name ?? "").trim().toLowerCase() === cls.name.trim().toLowerCase());
      // deno-lint-ignore no-explicit-any
      const service = same.find((s: any) => s.payment?.options?.online === true);
      if (!service) return json(req, 400, { error: "This class can't be paid online. Please email info@mygymlondon.co.uk." });
      const ts = await wix("POST", "/_api/service-availability/v2/time-slots/event", { fromLocalDate: `${date}T${time}:00`, toLocalDate: `${date}T${time}:59`, timeZone: "Europe/London", serviceIds: [service.id], includeNonBookable: true, cursorPaging: { limit: 20 } });
      if (!ts.ok) return json(req, 502, { error: BUSY });
      // deno-lint-ignore no-explicit-any
      const slot = (ts.data?.timeSlots ?? []).find((x: any) => String(x.localStartDate ?? "").startsWith(`${date}T${time}`) && x.eventInfo?.eventId);
      if (!slot) return json(req, 400, { error: "This session isn't open for booking yet. Please try again closer to the day." });
      if (typeof slot.remainingCapacity === "number" && slot.remainingCapacity <= 0) return json(req, 400, { error: "This class is full" });

      const { data: prof } = await db.from("profiles").select("full_name, phone").eq("id", user.id).maybeSingle();
      const parts = String(prof?.full_name ?? "").trim().split(/\s+/);
      const contactDetails: Record<string, string> = { firstName: clean(parts[0] ?? "") || clean(email.split("@")[0]) || "Client", lastName: clean(parts.slice(1).join(" ")) || "(website)", email };
      if (String(prof?.phone ?? "").replace(/\D/g, "").length >= 7) contactDetails.phone = String(prof!.phone).slice(0, 25);
      const cr = await wix("POST", "/bookings/v2/bookings", { booking: { bookedEntity: { slot: { serviceId: service.id, eventId: slot.eventInfo.eventId } }, contactDetails, totalParticipants: 1, selectedPaymentOption: "ONLINE" }, participantNotification: { notifyParticipants: true } });
      const bookingId = String(cr.data?.booking?.id ?? "");
      if (!cr.ok || !bookingId) { console.error("web-pay booking", cr.status); return json(req, 502, { error: BUSY }); }
      const p = await payPage({ appId: BOOKINGS_APP, catalogItemId: bookingId }, email);
      if ("error" in p) {
        console.error("web-pay class", p.error);
        await wix("POST", `/bookings/v2/bookings/${bookingId}/decline`, { revision: cr.data.booking.revision, participantNotification: { notifyParticipants: false } });
        return json(req, 502, { error: BUSY });
      }
      await db.from("web_checkouts").insert({ user_id: user.id, kind: "class", what: `${cls.name} ${date} ${time}`, cart_id: p.cartId, wix_booking_id: bookingId });
      return json(req, 200, { url: p.url });
    }
    return json(req, 400, { error: "Bad request" });
  } catch (e) {
    console.error("web-pay failed", String((e as Error)?.message ?? e));
    return json(req, 502, { error: BUSY });
  }
});
