// MY GYM London: member-only signup.
// Creates a Supabase account only if the email belongs to an APPROVED Wix member WITH an active pricing plan.
// PAYG customers and lapsed members are rejected — they must get a membership on mygymlondon.co.uk first.
// Secrets (set in Supabase, never in the repo): WIX_API_KEY, WIX_SITE_ID.
//
// WEBSITE SIGN-UP FOR ANYONE (owner decision 2026-12-01), behind the switch app_flags 'web_signup' (off | test = listed emails | on).
// Only for requests from the website ({"source":"web"}) while the switch covers that email. Otherwise everything below behaves as before.
//   * an account is created UNCONFIRMED with a random password nobody knows, marked app_metadata.web_account (booking rules and the app use it)
//   * a link is emailed to the address; on confirm.html the person chooses their password, which also confirms the email.
//     Nobody can use an address they cannot read, so nobody can take over another person's membership.
//   * confirming gives 2 free credits (database trigger), and {"action":"welcome"} then emails the person about them, once
//   * the answer is the same whether or not the email already has an account (an existing account is never changed; it just gets the link)
// Also needs the secret RESEND_API_KEY (already set for send-email).
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided automatically.
import { createClient } from "npm:@supabase/supabase-js@2";

const ALLOWED_ORIGINS = [
  "https://app.mygymlondon.co.uk",
  "https://www.mygymlondon.co.uk",
  "https://mygymlondon.co.uk",
  "https://nevespedropt-prog.github.io",
];

function cors(req: Request) {
  const origin = req.headers.get("origin") ?? "";
  return {
    "Access-Control-Allow-Origin": ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
    "Access-Control-Allow-Headers": "content-type, authorization, apikey, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

// where the link in the email goes: decided here, never taken from the request. Anything else gets the real website.
const SITE_BASE: Record<string, string> = {
  "https://nevespedropt-prog.github.io": "https://nevespedropt-prog.github.io/mygym-website-and-backoffice/site/",
};
const WEBSITE = "https://www.mygymlondon.co.uk/";
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// the shell every email from this function uses
async function sendMail(to: string, subject: string, title: string, inner: string, text: string): Promise<boolean> {
  const key = (Deno.env.get("RESEND_API_KEY") ?? "").replace(/["'\s]/g, "");
  if (!key) return false;
  const html = `<!doctype html><html><body style="margin:0;background:#f6f5f4;font-family:Arial,sans-serif;color:#111">
<div style="max-width:560px;margin:0 auto;background:#fff">
<div style="background:#e03939;color:#fff;padding:22px 28px;font-size:24px;font-weight:bold;letter-spacing:1px">MY GYM LONDON</div>
<div style="padding:28px"><h1 style="font-size:24px;margin:0 0 14px">${title}</h1>${inner}</div>
<div style="background:#111;color:#bbb;padding:18px 28px;font-size:12px">MY GYM London, Main Avenue, Bush Hill Park, Enfield EN1 1DS. info@mygymlondon.co.uk</div></div></body></html>`;
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST", signal: AbortSignal.timeout(10000),
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: "MY GYM London <info@mygymlondon.co.uk>", to: [to], reply_to: "info@mygymlondon.co.uk", subject, html, text }),
  });
  return r.ok;
}
const button = (href: string, label: string) => `<a href="${href}" style="background:#e03939;color:#fff;text-decoration:none;padding:14px 24px;border-radius:8px;font-weight:bold;display:inline-block;margin:0 8px 8px 0">${label}</a>`;

function sendLink(to: string, first: string, link: string): Promise<boolean> {
  const hi = "Hi " + (first || "there") + ",";
  return sendMail(to, "Confirm your email for MY GYM London", "Confirm your email",
    `<p>${esc(hi)}</p><p>Press the button to confirm your email and choose your password. A new account then gets <b>2 free credits</b>. The link works once and expires soon.</p>
<p style="margin:26px 0">${button(esc(link), "Choose my password")}</p>
<p style="font-size:13px;color:#555">Did not ask for this? Ignore this email. Nothing happens unless the button is used.</p>`,
    `${hi}\n\nConfirm your email and choose your password for your MY GYM London account. A new account then gets 2 free credits:\n${link}\n\nDid not ask for this? Ignore this email.\n\nMY GYM London, info@mygymlondon.co.uk`);
}

function sendWelcome(to: string, first: string, base: string): Promise<boolean> {
  const hi = "Hi " + (first || "there") + ",";
  return sendMail(to, "You have 2 free credits at MY GYM London", "You have 2 free credits",
    `<p>${esc(hi)}</p><p>Welcome to MY GYM London. Your account has <b>2 free credits</b>. One credit books one class or one gym hour, in any mix:</p>
<ul><li>one class and one gym hour,</li><li>two gym hours, or</li><li>two classes.</li></ul>
<p>Log in on our website, pick a time and book. Before your first booking we ask a few short health questions. If you cancel at least 10 minutes before it starts, the credit comes back. Kids Gym is not included.</p>
<p style="margin:26px 0">${button(base + "classes.html", "Book a class")}${button(base + "book.html", "Book a gym hour")}</p>
<p>When you become a member, you book according to your membership. <a href="${base}services.html" style="color:#e03939">See our memberships</a>.</p>`,
    `${hi}\n\nWelcome to MY GYM London. Your account has 2 free credits. One credit books one class or one gym hour, in any mix: one class and one gym hour, two gym hours, or two classes.\nBefore your first booking we ask a few short health questions.\nIf you cancel at least 10 minutes before it starts, the credit comes back. Kids Gym is not included.\n\nBook a class: ${base}classes.html\nBook a gym hour: ${base}book.html\n\nWhen you become a member, you book according to your membership: ${base}services.html\n\nMY GYM London, info@mygymlondon.co.uk`);
}

const json = (req: Request, status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors(req), "Content-Type": "application/json" } });

const wixHeaders = () => ({
  "Content-Type": "application/json",
  "Authorization": Deno.env.get("WIX_API_KEY")!,
  "wix-site-id": Deno.env.get("WIX_SITE_ID")!,
});

async function getWixMember(email: string): Promise<{ approved: boolean; id: string | null }> {
  const res = await fetch("https://www.wixapis.com/members/v1/members/query", {
    method: "POST",
    headers: wixHeaders(),
    body: JSON.stringify({
      fieldsets: ["EXTENDED"],
      query: { filter: { loginEmail: { $eq: email } }, paging: { limit: 1 } },
    }),
  });
  if (!res.ok) throw new Error("wix_" + res.status);
  const data = await res.json();
  const m = (data.members ?? []).find((x: { status?: string }) => x.status === "APPROVED");
  return { approved: !!m, id: m?.id ?? null };
}

async function hasActivePlan(memberId: string): Promise<boolean> {
  const q = new URLSearchParams();
  q.set("limit", "1");
  q.set("fieldSet", "BASIC");
  q.append("orderStatuses", "ACTIVE");
  q.append("buyerIds", memberId);
  const res = await fetch("https://www.wixapis.com/pricing-plans/v2/orders?" + q.toString(), {
    headers: wixHeaders(),
  });
  if (!res.ok) throw new Error("wix_plans_" + res.status);
  const data = await res.json();
  return (data.orders ?? []).length > 0;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  if (req.method !== "POST") return json(req, 405, { error: "Method not allowed" });

  let body: { action?: string; email?: string; password?: string; name?: string; source?: string; phone?: string; news?: boolean; next?: string; plan?: string };
  try { body = await req.json(); } catch { return json(req, 400, { error: "Bad request" }); }

  // "welcome": called by the website right after the person confirms. Signed-in website accounts only, sent once (email_events remembers).
  if (body.action === "welcome") {
    const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const { data: au } = await db.auth.getUser((req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, ""));
    const u = au?.user;
    if (!u?.email || !u.email_confirmed_at || u.app_metadata?.web_account !== true) return json(req, 403, { error: "Not available." });
    const { count } = await db.from("class_credits").select("id", { count: "exact", head: true }).eq("email", u.email.toLowerCase()).eq("source", "welcome");
    if (!count) return json(req, 200, { ok: true, sent: false });
    const key = "web-welcome-" + u.id;
    const claim = await db.from("email_events").insert({ dedupe_key: key, template: "web-welcome", recipient: u.email, status: "sending" });
    if (claim.error) {
      const again = await db.from("email_events").update({ status: "sending", updated_at: new Date().toISOString() }).eq("dedupe_key", key).eq("status", "failed").select("dedupe_key");
      if (!again.data?.length) return json(req, 200, { ok: true, sent: false });
    }
    const first = String(u.user_metadata?.full_name ?? "").trim().split(/\s+/)[0] ?? "";
    const sent = await sendWelcome(u.email, first, SITE_BASE[req.headers.get("origin") ?? ""] ?? WEBSITE).catch(() => false);
    await db.from("email_events").update({ status: sent ? "sent" : "failed", updated_at: new Date().toISOString() }).eq("dedupe_key", key);
    return json(req, 200, { ok: true, sent });
  }

  const email = String(body.email ?? "").trim().toLowerCase();
  const password = String(body.password ?? "");
  const name = String(body.name ?? "").trim().slice(0, 100);

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json(req, 400, { error: "Enter a valid email." });

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  // is this a website sign-up that the switch covers? (any problem reading the switch means "no": the old, stricter rules apply)
  let open = false;
  if (body.source === "web") {
    const { data: flag } = await admin.from("app_flags").select("mode, test_emails").eq("key", "web_signup").maybeSingle();
    open = flag?.mode === "on" || (flag?.mode === "test" && (flag?.test_emails ?? []).map((e: string) => e.toLowerCase()).includes(email));
  }
  if (!open && password.length < 8) return json(req, 400, { error: "Password must be at least 8 characters." });

  // rate limit: 10 attempts / IP and 5 / email per 15 minutes (stops membership guessing, Wix API abuse and repeated emails)
  const ip = (req.headers.get("cf-connecting-ip") ?? req.headers.get("x-forwarded-for") ?? "unknown").split(",")[0].trim();
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(email));
  const emailHash = Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
  const since = new Date(Date.now() - 15 * 60 * 1000).toISOString();
  const [byIp, byEmail] = await Promise.all([
    admin.from("signup_attempts").select("id", { count: "exact", head: true }).eq("ip", ip).gte("at", since),
    admin.from("signup_attempts").select("id", { count: "exact", head: true }).eq("email_hash", emailHash).gte("at", since),
  ]);
  if ((byIp.count ?? 0) >= 10 || (byEmail.count ?? 0) >= 5) {
    return json(req, 429, { error: "Too many attempts. Please wait 15 minutes and try again." });
  }
  await admin.from("signup_attempts").insert({ ip, email_hash: emailHash });
  await admin.from("signup_attempts").delete().lt("at", new Date(Date.now() - 24 * 3600 * 1000).toISOString());

  if (open) {
    const phone = String(body.phone ?? "").trim().slice(0, 30);
    const first = name.split(/\s+/)[0] ?? "";
    if (name.length < 2) return json(req, 400, { error: "Please add your name." });
    const random = Array.from(crypto.getRandomValues(new Uint8Array(32))).map((b) => b.toString(16).padStart(2, "0")).join("");
    const made = await admin.auth.admin.createUser({
      email, password: "Aa1-" + random.slice(0, 60), email_confirm: false,
      user_metadata: { full_name: name, news_optin: body.news === true },
      app_metadata: { web_account: true },
    });
    if (made.error && !/already|registered|exists/i.test(made.error.message)) return json(req, 500, { error: "Could not create the account. Please try again." });
    if (made.data?.user && phone) await admin.from("profiles").update({ phone }).eq("id", made.data.user.id);
    const gl = await admin.auth.admin.generateLink({ type: "recovery", email });
    const hash = gl.data?.properties?.hashed_token;
    if (!hash) return json(req, 500, { error: "We could not send the email. Please try again in a few minutes." });
    const base = SITE_BASE[req.headers.get("origin") ?? ""] ?? WEBSITE;
    // the token goes after # so it never reaches a web server's logs
    // so confirm.html can send them back to what they were doing, even if the email opens on another device. Only these pages.
    const next = ["join.html", "classes.html", "book.html"].includes(String(body.next)) ? String(body.next) : "";
    const plan = next === "join.html" ? String(body.plan ?? "").slice(0, 60) : "";
    const after = (next ? "&next=" + next : "") + (plan ? "&plan=" + encodeURIComponent(plan) : "");
    const sent = await sendLink(email, made.data?.user ? first : "", base + "confirm.html#t=" + encodeURIComponent(hash) + after);
    if (!sent) return json(req, 502, { error: "We could not send the email. Please try again in a few minutes." });
    return json(req, 200, { ok: true, confirm: true });
  }

  let wixMember: { approved: boolean; id: string | null };
  try {
    wixMember = await getWixMember(email);
  } catch (_e) {
    return json(req, 503, { error: "We can't check membership right now. Please try again in a few minutes." });
  }
  if (!wixMember.approved) {
    return json(req, 403, {
      code: "NOT_MEMBER",
      error: "This email isn't a MY GYM website member yet. Join on mygymlondon.co.uk first, using the same email, then come back.",
    });
  }

  let activePlan: boolean;
  try {
    activePlan = wixMember.id ? await hasActivePlan(wixMember.id) : false;
  } catch (_e) {
    return json(req, 503, { error: "We can't check membership right now. Please try again in a few minutes." });
  }
  if (!activePlan) {
    return json(req, 403, {
      code: "NO_ACTIVE_PLAN",
      error: "The app is for MY GYM members only. Your account doesn't have an active membership plan — visit mygymlondon.co.uk to get one, then come back.",
    });
  }

  const { error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: name },
  });
  if (error) {
    if (/already|registered|exists/i.test(error.message)) {
      return json(req, 409, { error: "An account with this email already exists. Log in instead." });
    }
    return json(req, 500, { error: "Could not create the account. Please try again." });
  }
  return json(req, 200, { ok: true });
});
