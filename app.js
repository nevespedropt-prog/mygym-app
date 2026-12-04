/* MY GYM London — UI logic (no inline scripts; strict CSP friendly) */
(function () {
  'use strict';

  /* Clickjacking guard: GitHub Pages cannot send frame-ancestors, so if the app is ever loaded inside
     another site's frame, hide it and break out. (Remove this if the app is deliberately embedded.) */
  if (window.top !== window.self) {
    document.documentElement.style.display = 'none';
    try { window.top.location = window.location.href; } catch (e) { /* cross-origin frame: stays hidden */ }
    return;
  }

  const $ = (s) => document.querySelector(s);
  const XC = window.MYGYM_CONFIG || {};
  const MEMBERSHIPS_URL = (XC.WIX_BASE || 'https://www.mygymlondon.co.uk') + (XC.WIX_MEMBERSHIPS || '/pricing-plans/memberships');
  const CARD_URL = (XC.WIX_BASE || 'https://www.mygymlondon.co.uk') + (XC.WIX_CARD || '/my-subscriptions');
  const CLASSES_URL = XC.WEBSITE_CLASSES || 'https://www.mygymlondon.co.uk/our-classes';   // all payment and plan links come from config.js, so the move is one edit
  const $$ = (s) => Array.from(document.querySelectorAll(s));

  /* ---------- helpers ---------- */
  const fmtISO = (d) => {
    const p = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  };
  const fmtShort = (iso) => new Date(iso + 'T12:00:00')
    .toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }
  const toast = (node, msg, isErr) => {
    if (!node) return;
    node.textContent = msg || '';
    node.className = isErr ? 'err' : 'ok';
    if (msg) setTimeout(() => { if (node.textContent === msg) node.textContent = ''; }, 4000);
  };
  const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const dowOf = (iso) => DAY_NAMES[new Date(iso + 'T12:00:00').getDay()];

  /* ---------- state ---------- */
  let authed = false;
  let me = null;
  let profile = null;
  let classes = [];
  let selDate = fmtISO(new Date());
  const MEMBER_VIEWS = ['bookings', 'log', 'progress', 'library'];
  const LOCKED_UNTIL_FORM = ['bookings', 'log', 'progress'];   // unlock when the health form is complete
  const WEEK_GOAL = 3;

  /* ---------- navigation ---------- */
  function go(v) {
    if (MEMBER_VIEWS.indexOf(v) !== -1 && !authed) v = 'login';
    if (authed && LOCKED_UNTIL_FORM.indexOf(v) !== -1 && healthRec !== undefined && !healthOk()) { openHealth(true); return; }
    const actual = (v === 'home') ? (authed ? 'mhome' : 'home') : v;
    $$('.view').forEach((s) => s.classList.toggle('active', s.id === actual));
    $$('.nwrap button').forEach((b) => b.classList.toggle('sel', b.dataset.v === v));
    window.scrollTo({ top: 0 });
    if (actual === 'mhome') renderDash();
    if (actual === 'timetable') renderTimetable();
    if (actual === 'bookings') renderBookings();
    if (actual === 'log') renderLog();
    if (actual === 'progress') renderProgress();
    if (actual === 'profile') renderProfile();
    if (actual === 'library') renderLibrary();
  }
  window.__mygymGo = go;

  $$('.nwrap button').forEach((b) => b.addEventListener('click', () => go(b.dataset.v)));
  $$('[data-goto]').forEach((a) => a.addEventListener('click', (e) => {
    e.preventDefault();
    go(a.dataset.goto);
  }));

  function setNav() {
    const ab = $('#authBtn');
    ab.textContent = authed ? '👤 Account' : 'Log in';
    ab.classList.toggle('ghost', !authed);
    $('#demoBanner').style.display = DB.isLive() ? 'none' : 'block';
  }
  $('#authBtn').addEventListener('click', () => go(authed ? 'profile' : 'login'));

  /* ---------- auth ---------- */
  let authMode = 'in';
  $$('#authSeg button').forEach((b) => b.addEventListener('click', () => {
    authMode = b.dataset.t;
    $$('#authSeg button').forEach((x) => x.classList.toggle('sel', x === b));
    $('#nameField').style.display = authMode === 'up' ? 'block' : 'none';
    $('#lastField').style.display = authMode === 'up' ? 'block' : 'none';
    $('#phoneField').style.display = authMode === 'up' ? 'block' : 'none';
    $('#photoRow').style.display = authMode === 'up' ? 'block' : 'none';
    if (authMode === 'up' && !$('#photoRow').firstChild) renderPhotoPicker();
    $('#aPass').autocomplete = authMode === 'up' ? 'new-password' : 'current-password';
    $('#aSubmit').textContent = authMode === 'up' ? 'Create account' : 'Log in';
    $('#authTitle').textContent = authMode === 'up' ? 'Join MY GYM' : 'Member login';
    $('#authSub').textContent = authMode === 'up'
      ? 'Book classes, log workouts and track your progress.'
      : 'Log in to book classes and track progress.';
    $('#agreeField').style.display = authMode === 'up' ? 'flex' : 'none';
    $('#newsField').style.display = authMode === 'up' ? 'flex' : 'none';
    $('#emailHint').style.display = authMode === 'up' ? 'block' : 'none';
    $('#aErr').textContent = '';
    $('#forgotWrap').style.display = authMode === 'in' ? 'block' : 'none';
  }));

  /* show / hide password (eye button) */
  $$('.pw .eye').forEach((btn) => btn.addEventListener('click', () => {
    const inp = btn.parentElement.querySelector('input');
    const show = inp.type === 'password';
    inp.type = show ? 'text' : 'password';
    btn.classList.toggle('on', show);
    btn.setAttribute('aria-pressed', show ? 'true' : 'false');
    btn.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
  }));

  $('#forgotLink').addEventListener('click', async (e) => {
    e.preventDefault();
    const email = $('#aEmail').value.trim();
    const err = $('#aErr');
    if (!email) return toast(err, 'Enter your email above, then tap Forgot password.', true);
    try {
      await DB.sendReset(email);
      toast(err, 'If that email has an account, a reset link is on its way. Check your inbox (and spam).', false);
    } catch (x) {
      toast(err, (x && x.message) || 'Could not send the email. Try again.', true);
    }
  });

  /* Free leaked-password check (Have I Been Pwned range service, no key). Only the first 5 characters of the
     password's SHA-1 leave the device. If the service cannot be reached the password is allowed. */
  async function leakedPassword(pw) {
    try {
      var buf = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(pw));
      var hex = Array.from(new Uint8Array(buf)).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('').toUpperCase();
      var res = await fetch('https://api.pwnedpasswords.com/range/' + hex.slice(0, 5), { signal: AbortSignal.timeout(4000) });
      if (!res.ok) return false;
      var tail = hex.slice(5) + ':';
      return (await res.text()).split('\n').some(function (l) { return l.indexOf(tail) === 0 && parseInt(l.slice(tail.length), 10) > 0; });
    } catch (e) { return false; }
  }
  const LEAKED_MSG = 'That password has appeared in a known data leak. Please choose a different one.';

  DB.onRecovery(() => go('resetpw'));
  $('#resetForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const pw = $('#rPass').value;
    const err = $('#rErr');
    if (pw.length < 8) return toast(err, 'Password must be at least 8 characters.', true);
    try {
      if (await leakedPassword(pw)) return toast(err, LEAKED_MSG, true);
      await DB.updatePassword(pw);
      $('#rPass').value = '';
      history.replaceState(null, '', location.pathname);
      await afterAuth();
    } catch (x) {
      toast(err, (x && x.message) || 'Could not save. Try again.', true);
    }
  });

  $('#authForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = $('#aEmail').value.trim();
    const pass = $('#aPass').value;
    const err = $('#aErr');
    if (!email || !pass) return toast(err, 'Enter your email and password.', true);
    if (authMode === 'up' && (!$('#aName').value.trim() || !$('#aLast').value.trim())) return toast(err, 'Please add your first and last name.', true);
    if (authMode === 'up' && $('#aPhone').value.replace(/\D/g, '').length < 7) return toast(err, 'Please add a phone number we can reach you on.', true);
    if (authMode === 'up' && pass.length < 8) return toast(err, 'Password must be at least 8 characters.', true);
    if (authMode === 'up' && !$('#aAgree').checked) return toast(err, 'Please tick the box to agree to the Terms and Privacy Policy.', true);
    $('#aSubmit').disabled = true;
    try {
      if (authMode === 'up' && await leakedPassword(pass)) return toast(err, LEAKED_MSG, true);
      if (authMode === 'up') {
        const wantsNews = $('#aNews').checked;   // ticked by default; the wording says it can be switched off any time
        try { localStorage.setItem('mygym_news_pref', wantsNews ? '1' : '0'); } catch (_e) { /* private window */ }
        const res = await DB.signUp(email, pass, $('#aName').value.trim() + ' ' + $('#aLast').value.trim(), $('#aPhone').value.trim());
        if (DB.isLive() && !(res && res.session)) {
          $('#authSub').textContent = '✅ Account created — check your email to confirm, then log in.';
          authMode = 'in';
          $$('#authSeg button').forEach((x) => x.classList.toggle('sel', x.dataset.t === 'in'));
          $('#nameField').style.display = 'none';
          $('#lastField').style.display = 'none';
          $('#phoneField').style.display = 'none';
          $('#agreeField').style.display = 'none';
          $('#newsField').style.display = 'none';
          $('#aSubmit').textContent = 'Log in';
        } else {
          if (signupPhoto) { try { await DB.uploadPhoto(signupPhoto); } catch (_e) { /* they will be asked again on Home */ } signupPhoto = null; }
          if (wantsNews) { try { await DB.setMarketing(true, 'app-signup'); } catch (_e) { /* they can switch it on in Account, Privacy and data */ } }
          try { localStorage.removeItem('mygym_news_pref'); } catch (_e) { /* private window */ }
          await afterAuth();
        }
      } else {
        await DB.signIn(email, pass);
        await afterAuth();
      }
    } catch (e) {
      toast(err, e && e.message === 'CHECK_EMAIL'
        ? 'Check your inbox to confirm your email, then log in.'
        : ((e && e.message) || 'Something went wrong — try again.'), true);
    } finally {
      $('#aSubmit').disabled = false;
    }
  });

  $('#logoutBtn').addEventListener('click', async () => {
    await turnOffReminders(true);
    await DB.signOut();
    authed = false; me = null; profile = null; gymState = null; healthRec = undefined; paintLocks();
    builderReady = false; editingId = null; wCancel.hidden = true; $('#wSave').textContent = 'Save workout'; $('#exList').textContent = ''; $('#wTitle').value = ''; setWDate(null, false);
    setNav();
    go('home');
  });

  /* the app is for members: a website-only account without a plan is signed out and pointed to the website */
  async function websiteOnly() {
    if (await DB.appAccess()) return false;
    await DB.signOut();
    authed = false; me = null; profile = null; paintLocks(); setNav(); go('login');
    $('#aPass').value = '';
    $('#authSub').textContent = 'This account is for our website, www.mygymlondon.co.uk. The app is for members: join a plan there with the same email, then log in here.';
    return true;
  }

  async function afterAuth() {
    me = await DB.getUser();
    if (!me) return;
    if (await websiteOnly()) return;
    authed = true;
    applyNewsPref();
    profile = await DB.getProfile().catch(() => null);
    classes = await DB.getClasses().catch(() => []);
    gymState = null;
    healthRec = await DB.getHealth().catch(() => undefined);
    if (classes.some(isGym)) checkGym(true);   // warm up in the background so the gym tab opens instantly
    setNav();
    $('#aPass').value = '';
    paintLocks();
    if (healthRec !== undefined && !healthOk()) openHealth(false); else go('home');
  }

  /* ---------- shared: fetch classes ---------- */
  async function ensureClasses() {
    if (!classes.length) classes = await DB.getClasses().catch(() => []);
    return classes;
  }

  /* ---------- TIMETABLE (everyone; booking for members) ---------- */
  let bkCache = null; // { t, data } — reused for 30s when only the day changes
  let ttMode = 'classes'; // 'classes' | 'gym'
  let feat = null, featFor = null, wlMap = new Map();   // what this member may see (waiting list, friend link) and their waiting-list places
  async function ensureFeatures() {
    if (!me) { feat = null; featFor = null; return {}; }
    if (feat && featFor === me.id) return feat;
    try { feat = await DB.features(); } catch (e) { feat = {}; }
    featFor = me.id;
    wlMap = new Map();
    if (feat.waitlist) { try { (await DB.myWaitlist()).forEach((w) => wlMap.set(w.class_id + '|' + w.date, w.position)); } catch (e) { /* keep empty */ } }
    return feat;
  }
  let ttFlash = '';       // a message to show once after the list redraws (e.g. "That class has already started")
  const isGym = (c) => c.kind === 'gym';
  /* gym hours are for Gym & Exercise Class members. The server decides (and enforces it when booking);
     the app only asks so it can show the right screen. gymState: null | 'yes' | 'no' | 'error' */
  let gymState = null, gymCheckedAt = 0;
  async function checkGym(force) {
    if (!authed) return;
    if (!force && gymState && Date.now() - gymCheckedAt < 10 * 60 * 1000) return;
    try { gymState = (await DB.refreshGymAccess()) ? 'yes' : 'no'; gymCheckedAt = Date.now(); }
    catch (e) { if (!gymState) gymState = 'error'; }
  }
  function gymLockCard() {
    const card = el('div', 'card gymlock');
    if (gymState === 'error') {
      card.appendChild(el('b', '', 'We couldn’t check your membership'));
      card.appendChild(el('p', 'sub', 'Check your connection and try again in a moment.'));
      const r = el('button', 'btn-small', 'Try again');
      r.addEventListener('click', async () => { r.disabled = true; await checkGym(true); renderTimetable(true); });
      card.appendChild(r);
    } else {
      card.appendChild(el('b', '', 'Gym booking is for Gym & Exercise Class members'));
      card.appendChild(el('p', 'sub', 'Your current plan doesn’t include open-gym access. Upgrade on our website and your hours unlock here.'));
      const a = el('a', 'btn-small', 'See memberships →');
      a.href = MEMBERSHIPS_URL; a.target = '_blank'; a.rel = 'noopener';
      a.style.display = 'inline-block'; a.style.textDecoration = 'none';
      card.appendChild(a);
    }
    return card;
  }
  const endTime = (t) => { const p = t.split(':'); return String(((+p[0] + 1) % 24)).padStart(2, '0') + ':' + p[1]; };

  /* Cancel rule: a booking can be cancelled up to 10 minutes before the session starts.
     Class times are London time. The same rule is set in Wix (Default booking policy). */
  const CANCEL_LIMIT_MIN = 10;
  const CANCEL_LATE_MSG = 'Too late to cancel: you can cancel up to ' + CANCEL_LIMIT_MIN + ' minutes before the session starts.';
  function londonStartMs(date, hm) {
    const guess = Date.parse(date + 'T' + hm + ':00Z');
    const p = {};
    new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
      .formatToParts(new Date(guess)).forEach((x) => { p[x.type] = x.value; });
    const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, (+p.hour) % 24, +p.minute);
    return guess - (asUtc - guess);
  }
  const canCancel = (date, hm) => Date.now() < londonStartMs(date, hm) - CANCEL_LIMIT_MIN * 60000;
  /* A class or gym hour that has started (London time) can't be booked. The server enforces the same rule.
     Classes that have started are hidden, unless the member holds a booking for them. */
  const hasStarted = (date, hm) => Date.now() >= londonStartMs(date, hm);
  const NO_MORE_TODAY = 'No more classes today. Pick another day above.';
  /* dates the gym has cancelled ("classId|date"); asked for at most every 30 seconds */
  let cancelledNow = new Set(), cxCache = null;
  async function refreshCancelled() {
    if (cxCache && Date.now() - cxCache.t < 30000) { cancelledNow = cxCache.data; return; }
    try { cancelledNow = await DB.getCancelledKeys(window14()); cxCache = { t: Date.now(), data: cancelledNow }; } catch (e) { cancelledNow = new Set(); }
  }
  async function renderTimetable(reuse) {
    await ensureClasses();
    await ensureFeatures();
    await refreshCancelled();
    const hasGym = classes.some(isGym);
    if (!hasGym) ttMode = 'classes';
    if (ttMode === 'gym') await checkGym();
    $('#ttSeg').style.display = hasGym ? 'flex' : 'none';
    $$('#ttSeg button').forEach((x) => x.classList.toggle('sel', x.dataset.t === ttMode));
    const strip = $('#dateStrip');
    strip.textContent = '';
    for (let i = 0; i < 14; i++) {
      const d = new Date(); d.setDate(d.getDate() + i);
      const iso = fmtISO(d);
      const b = el('button');
      b.appendChild(el('span', 'dow', i === 0 ? 'Today' : DAY_NAMES[d.getDay()].slice(0, 3)));
      b.appendChild(el('span', 'dnum', String(d.getDate())));
      if (iso === selDate) b.classList.add('sel');
      b.addEventListener('click', () => { selDate = iso; renderTimetable(true); });
      strip.appendChild(b);
    }
    $('#ttHeadline').textContent = ttMode === 'gym'
      ? (authed ? 'Pick a day and an hour for the gym floor. Cancel up to 10 minutes before.' : 'Book a one-hour slot on the gym floor. Join free to book.')
      : (authed ? 'Pick a day and grab your spot. Cancel up to 10 minutes before.' : 'Our weekly classes. Join free to book your spot.');

    let allBookings = [];
    if (authed) {
      if (reuse && bkCache && Date.now() - bkCache.t < 30000) allBookings = bkCache.data;
      else { try { allBookings = await DB.getBookingsForDates(window14()); bkCache = { t: Date.now(), data: allBookings }; } catch (e) {} }
    }

    const allDay = classes.filter((c) => c.day_name === dowOf(selDate) && isGym(c) === (ttMode === 'gym'));
    const heldByMe = (c) => authed && me && allBookings.some((b) => b.class_id === c.id && b.date === selDate && b.user_id === me.id);
    const dayClasses = ttMode === 'gym' ? allDay : allDay.filter((c) => !hasStarted(selDate, c.start_time) || heldByMe(c));
    const box = $('#bookSlots');
    box.textContent = '';
    if (ttMode === 'gym' && authed && gymState !== 'yes') box.appendChild(gymLockCard());
    if (!dayClasses.length) {
      box.appendChild(el('div', 'card note', ttMode === 'gym'
        ? 'The gym is closed on ' + dowOf(selDate) + '.'
        : allDay.length ? NO_MORE_TODAY
        : 'No classes on ' + dowOf(selDate) + ' — rest days build muscle too 🛋️'));
    }
    dayClasses.forEach((c) => box.appendChild(slotRow(c, selDate, allBookings)));
    $('#ttNote').textContent = ttFlash || (!authed ? 'Tap “Log in” to book — it takes 10 seconds.'
      : (ttMode === 'gym' ? 'One hour at a time · members only · limited spaces so everyone has room to train.' : ''));
    ttFlash = '';
  }

  $$('#ttSeg button').forEach((b) => b.addEventListener('click', () => { ttMode = b.dataset.t; renderTimetable(true); }));
  /* keep the lists honest while the app stays open: classes that start disappear within a minute */
  setInterval(() => {
    if (document.hidden) return;
    const t = document.getElementById('timetable'), h = document.getElementById('mhome');
    if (t && t.classList.contains('active')) renderTimetable(true);
    else if (h && h.classList.contains('active') && authed) renderDash();
  }, 60000);
  $$('[data-gym]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); ttMode = 'gym'; go('timetable'); }));

  function window14() {
    const dates = [];
    for (let i = 0; i < 14; i++) { const d = new Date(); d.setDate(d.getDate() + i); dates.push(fmtISO(d)); }
    return dates;
  }

  /* After a booking or cancellation, refresh the page the member is actually looking at
     (the slot rows are shown both on Home and on the Timetable). */
  function refreshAfterBooking() {
    bkCache = null;
    const home = document.getElementById('mhome');
    if (home && home.classList.contains('active')) renderDash(); else renderTimetable();
  }

  function slotRow(c, iso, allBookings) {
    const gym = isGym(c);
    const row = el('div', 'slot');
    const t = el('span', 'time', c.start_time);
    row.appendChild(t);
    const what = el('span', 'what');
    what.appendChild(el('b', '', c.name));
    what.appendChild(el('small', '', gym ? c.start_time + ' – ' + endTime(c.start_time) + ' · gym floor' : [c.coach, c.info].filter(Boolean).join(' · ')));
    /* a date the gym has cancelled: shown, but can't be booked */
    if (cancelledNow.has(c.id + '|' + iso)) {
      row.classList.add('cancelled');
      what.appendChild(el('small', 'spots full', 'CANCELLED'));
      row.appendChild(what);
      const actC = el('span', 'act');
      const bc = el('button', 'btn-small ghost', 'Cancelled'); bc.disabled = true;
      actC.appendChild(bc); row.appendChild(actC);
      return row;
    }
    /* a class or hour that has already started can't be booked (London time) */
    const started = hasStarted(iso, c.start_time);
    if (authed) {
      const cbs = allBookings.filter((b) => b.class_id === c.id && b.date === iso);
      const left = (c.capacity || 8) - cbs.length;
      what.appendChild(el('small', 'spots ' + (left > 0 ? 'free' : 'full'),
        left > 0 ? left + ' spot' + (left === 1 ? '' : 's') + ' left' : 'FULL'));
    }
    row.appendChild(what);
    const act = el('span', 'act');
    if (!authed) {
      const b = el('button', 'btn-small', 'Log in');
      b.addEventListener('click', () => go('login'));
      act.appendChild(b);
    } else {
      const mine = allBookings.find((b) => b.class_id === c.id && b.date === iso && b.user_id === me.id);
      const cbs = allBookings.filter((b) => b.class_id === c.id && b.date === iso);
      const left = (c.capacity || 8) - cbs.length;
      const b = el('button', 'btn-small');
      if (mine) {
        const lateNow = !canCancel(iso, c.start_time);
        b.textContent = lateNow ? 'Booked' : 'Cancel'; b.className = 'btn-small ghost'; b.disabled = lateNow;
        b.addEventListener('click', async () => {
          if (!canCancel(iso, c.start_time)) { $('#ttNote').textContent = CANCEL_LATE_MSG; refreshAfterBooking(); return; }
          b.disabled = true; b.textContent = 'Book'; b.className = 'btn-small busy';
          try { await DB.cancel(mine.id); refreshAfterBooking(); }
          catch (e) {
            b.disabled = false; b.textContent = 'Cancel'; b.className = 'btn-small ghost';
            $('#ttNote').textContent = (e && /too late/i.test(e.message || '')) ? CANCEL_LATE_MSG : 'Could not cancel. Please try again.';
          }
        });
      } else {
        const locked = gym && gymState !== 'yes';
        b.textContent = locked ? (gymState === 'error' ? 'Try again' : 'Members only') : started ? 'Started' : 'Book';
        b.disabled = locked || left <= 0 || started;
        if (left <= 0 && !started && !locked && feat && feat.waitlist) {
          const pos = wlMap.get(c.id + '|' + iso);
          b.textContent = pos ? 'Waitlist #' + pos : 'Join waitlist'; b.className = 'btn-small' + (pos ? ' ghost' : ''); b.disabled = false;
          b.title = pos ? 'Tap to leave the waiting list' : 'We will email you if a space opens';
          b.addEventListener('click', async () => {
            b.disabled = true;
            try {
              if (pos) { await DB.waitlistLeave(c.id, iso); ttFlash = 'You have left the waiting list.'; }
              else { const r = await DB.waitlistJoin(c.id, iso); ttFlash = 'You are number ' + (r && r.position || 1) + ' in line. We will email you if a space opens, then it goes to the first person to book.'; }
              feat = null; refreshAfterBooking();
            } catch (e) { b.disabled = false; $('#ttNote').textContent = (e && e.message) || 'Could not update the waiting list.'; }
          });
          act.appendChild(b); row.appendChild(act); return row;
        }
        b.addEventListener('click', async () => {
          if (hasStarted(iso, c.start_time)) { ttFlash = 'That ' + (gym ? 'hour' : 'class') + ' has already started.'; refreshAfterBooking(); return; }
          if (healthRec !== undefined && !healthOk()) { openHealth(true); return; }
          if (!gym && !(await classAccessOk(c))) return;
          b.disabled = true; b.textContent = 'Cancel'; b.className = 'btn-small ghost busy';
          try { await DB.book(c.id, iso); refreshAfterBooking(); }
          catch (e) {
            b.disabled = false; b.textContent = 'Book'; b.className = 'btn-small';
            const msg = (e && e.message) || '';
            if (/already started/i.test(msg)) { ttFlash = msg; refreshAfterBooking(); return; }
            if (gym && /Gym & Exercise Class members/.test(msg)) { gymState = 'no'; gymCheckedAt = Date.now(); refreshAfterBooking(); return; }
            $('#ttNote').textContent = msg || 'Could not book. Please try again.';
          }
        });
      }
      act.appendChild(b);
    }
    row.appendChild(act);
    return row;
  }

  /* ---------- DASHBOARD (member home) ---------- */
  /* Home: a short membership summary that opens My membership in Profile */
  async function renderMemHome() {
    const box = $('#memHome'); if (!box) return;
    let m = null; try { m = await DB.getMembership(); } catch (e) { m = null; }
    box.textContent = '';
    if (!m) { box.hidden = true; return; }
    box.hidden = false;
    const p = m.plan;
    if (p) {
      const vc = memCardVisual(m); vc.style.cursor = 'pointer'; vc.setAttribute('role', 'button'); vc.tabIndex = 0;
      const open = () => { go('profile'); pTab('mem'); };
      vc.addEventListener('click', open); vc.addEventListener('keydown', (e) => { if (e.key === 'Enter') open(); });
      box.appendChild(vc);
      const bits = [];
      if (p.next_payment && p.status === 'active' && !p.cancelling) bits.push('Next payment ' + fmtD(p.next_payment));
      if (p.payment_failed) bits.push('Payment needs attention');
      if (m.credits > 0 && !(/class/i.test(p.name || '') && !/payg|pay as you go/i.test(p.name || ''))) bits.push(m.credits + (m.credits === 1 ? ' class credit' : ' class credits'));
      if (m.request && m.request.status === 'received') bits.push(/^Cancelled by the member with less than/.test(m.request.reason || '') ? 'Cancellation booked' : 'Request received');
      if (bits.length) { const l = el('div', 'sub', bits.join(' · ') + ' · tap the card for details'); l.style.cssText = 'margin:8px 4px 0;text-align:center'; box.appendChild(l); }
      return;
    }
    const card = el('div', 'card'); card.style.cssText = 'display:flex;gap:10px;align-items:center;justify-content:space-between;flex-wrap:wrap';
    const txt = el('div', '');
    txt.appendChild(el('b', '', 'No membership yet'));
    txt.appendChild(el('div', 'sub', 'Join to book classes and the gym, or pay as you go.'));
    const go1 = el('button', 'btn-small', 'See options ›');
    go1.addEventListener('click', () => { go('profile'); pTab('mem'); });
    card.append(txt, go1); box.appendChild(card);
  }
  async function renderDash() {
    const first = (profile && profile.full_name) ? profile.full_name.split(' ')[0] : '';
    $('#healthBanner').style.display = (authed && healthRec !== undefined && !healthOk()) ? 'block' : 'none';
    $('#helloName').textContent = first ? 'Hi ' + first + ", let's move! 👋" : "Hi! Let's check your activity 👋";
    renderMemHome();
    renderPhotoCard($('#photoPrompt'), { onlyMissing: true });
    renderStreak();
    renderRemPrompt();
    try {
      await ensureClasses();
      await refreshCancelled();
      const [wins, allBk, wts] = await Promise.all([
        DB.getWorkouts(200),
        DB.getBookingsForDates(window14()),
        DB.getWeights()
      ]);
      const monday = new Date(); monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
      const monISO = fmtISO(monday);
      const weekCount = wins.filter((w) => w.date >= monISO && w.date <= fmtISO(new Date())).length;   // planned (future) workouts do not count yet
      $('#statWeek').textContent = weekCount;
      const pct = Math.min(100, Math.round((weekCount / WEEK_GOAL) * 100));
      $('#goalBar').style.width = pct + '%';
      $('#goalTxt').textContent = weekCount + '/' + WEEK_GOAL + (weekCount >= WEEK_GOAL ? ' done — goal smashed! 🎉' : ' done — keep going!');

      const up = upcomingFrom(allBk);
      $('#statBooked').textContent = up.length;
      if (up.length) {
        $('#nextWrap').style.display = 'block';
        const c = $('#nextCard'); c.textContent = '';
        const x = up[0];
        const row = el('div', 'slot');
        row.appendChild(el('span', 'time', x.class.start_time));
        const what = el('span', 'what');
        what.appendChild(el('b', '', x.class.name));
        what.appendChild(el('small', '', fmtShort(x.date)));
        row.appendChild(what);
        c.appendChild(row);
      } else {
        $('#nextWrap').style.display = 'none';
      }

      const lastW = measBlocked() ? null : wts.filter((w) => w.kg).slice(-1)[0];
      $('#statWeight').textContent = lastW ? lastW.kg + 'kg' : '–';

      // today's classes
      const today = fmtISO(new Date());
      const todayBookings = allBk.filter((b) => b.date === today);
      const todaysAll = classes.filter((c) => c.day_name === dowOf(today) && !isGym(c));
      const todays = todaysAll.filter((c) => !hasStarted(today, c.start_time) || (me && todayBookings.some((b) => b.class_id === c.id && b.user_id === me.id)));
      $('#gymCta').style.display = classes.some(isGym) ? 'block' : 'none';
      const tl = $('#todayList'); tl.textContent = '';
      if (!todays.length) tl.appendChild(el('div', 'card note', todaysAll.length ? 'No more classes today. Check the timetable for tomorrow.' : 'No classes today — perfect day to log a workout 💪'));
      todays.forEach((c) => tl.appendChild(slotRow(c, today, todayBookings)));
    } catch (e) { /* offline */ }
  }

  async function upcomingBookings() {
    return upcomingFrom(await DB.getBookingsForDates(window14()));
  }

  function upcomingFrom(all) {
    const today = fmtISO(new Date());
    return all
      .filter((b) => b.user_id === me.id && b.date >= today)
      .sort((a, b) => (a.date + a.class_id).localeCompare(b.date + b.class_id))
      .map((b) => ({ booking: b, date: b.date, class: classes.find((c) => c.id === b.class_id) }))
      .filter((x) => x.class);
  }

  /* ---------- BOOKINGS (member) ---------- */
  async function renderBookings() {
    await ensureClasses();
    await ensureFeatures();
    const up = $('#upcomingBox'); up.textContent = '';
    let upcoming = [];
    try { upcoming = await upcomingBookings(); } catch (e) {}
    if (!upcoming.length) {
      up.appendChild(el('p', 'note', 'Nothing booked yet — your next session is one tap away in Timetable.'));
    }
    upcoming.forEach((x) => {
      const row = el('div', 'slot');
      row.appendChild(el('span', 'time', x.class.start_time));
      const what = el('span', 'what');
      what.appendChild(el('b', '', x.class.name));
      what.appendChild(el('small', '', fmtShort(x.date)));
      row.appendChild(what);
      const act = el('span', 'act');
      const lateNow = !canCancel(x.date, x.class.start_time);
      const b = el('button', 'btn-small ghost', lateNow ? 'Locked in' : 'Cancel');
      b.disabled = lateNow;
      if (lateNow) b.title = CANCEL_LATE_MSG;
      b.addEventListener('click', async () => {
        if (!canCancel(x.date, x.class.start_time)) { bkCache = null; renderBookings(); return; }
        b.disabled = true; row.style.display = 'none';
        try { await DB.cancel(x.booking.id); bkCache = null; renderBookings(); }
        catch (e) { row.style.display = ''; b.disabled = false; }
      });
      act.appendChild(b);
      /* one tap to book the same class again next week */
      const nd = new Date(x.date + 'T12:00:00'); nd.setDate(nd.getDate() + 7); const nextIso = fmtISO(nd);
      const nextBooked = upcoming.some((y) => y.class.id === x.class.id && y.date === nextIso);
      const rb = el('button', 'btn-small', nextBooked ? 'Booked next week' : 'Same time next week');
      rb.disabled = nextBooked; rb.style.marginLeft = '6px'; rb.title = 'Book ' + x.class.name + ' again, ' + fmtShort(nextIso);
      rb.addEventListener('click', async () => {
        if (!isGym(x.class) && !(await classAccessOk(x.class))) return;
        rb.disabled = true; rb.textContent = 'Booking...';
        try { await DB.book(x.class.id, nextIso); bkCache = null; renderBookings(); }
        catch (e) { rb.disabled = false; rb.textContent = 'Same time next week'; rb.title = (e && e.message) || 'Could not book that. Check the Timetable.'; up.insertBefore(el('p', 'note', (e && e.message) || 'Could not book next week. Check the Timetable.'), up.firstChild); }
      });
      act.appendChild(rb);
      row.appendChild(act);
      up.appendChild(row);
    });
    /* classes the member is waiting for a space in */
    if (feat && feat.waitlist) {
      let wl = []; try { wl = await DB.myWaitlist(); } catch (e) { wl = []; }
      if (wl.length) {
        up.appendChild(el('h3', '', 'On the waiting list'));
        wl.forEach((w) => {
          const r2 = el('div', 'slot'); r2.appendChild(el('span', 'time', String(w.start_time).slice(0, 5)));
          const wh = el('span', 'what'); wh.appendChild(el('b', '', w.name)); wh.appendChild(el('small', '', fmtShort(w.date) + ' · number ' + w.position + ' in line' + (w.notified ? ' · a space opened, book it now' : ''))); r2.appendChild(wh);
          const ac = el('span', 'act'); const lv = el('button', 'btn-small ghost', 'Leave');
          lv.addEventListener('click', async () => { lv.disabled = true; try { await DB.waitlistLeave(w.class_id, w.date); feat = null; renderBookings(); } catch (e) { lv.disabled = false; } });
          ac.appendChild(lv); r2.appendChild(ac); up.appendChild(r2);
        });
      }
    }

    // recent history (past 90 days)
    const past = $('#pastBox'); past.textContent = '';
    let hist = [];
    try { hist = await DB.getPastBookings(90); } catch (e) {}
    if (!hist.length) {
      past.appendChild(el('p', 'note', 'Your past bookings from the last 90 days will show up here.'));
    } else {
      hist.forEach((b) => {
        const c = classes.find((x) => x.id === b.class_id);
        const row = el('div', 'wlog');
        const left = el('div');
        left.appendChild(el('b', '', c ? c.name : 'Class'));
        left.appendChild(el('small', '', fmtShort(b.date) + (c ? ' · ' + c.start_time : '')));
        row.appendChild(left);
        row.appendChild(b.cancelled ? el('small', '', 'Cancelled') : el('small', '✅', ''));
        if (c && !isGym(c)) {
          const ag = el('button', 'btn-small ghost', 'Book again'); ag.style.marginLeft = '8px';
          ag.addEventListener('click', () => { ttMode = 'classes'; go('timetable'); });
          row.appendChild(ag);
        }
        past.appendChild(row);
      });
    }
  }

  /* ---------- LOG (member) ---------- */
  $$('#logSeg button').forEach((b) => b.addEventListener('click', () => {
    $$('#logSeg button').forEach((x) => x.classList.toggle('sel', x === b));
    $('#paneWorkouts').style.display = b.dataset.t === 'workouts' ? 'block' : 'none';
    $('#paneBody').style.display = b.dataset.t === 'body' ? 'block' : 'none';
    if (b.dataset.t === 'body') { $('#kgDate').value = fmtISO(new Date()); renderBody(); }
  }));

  function renderLog() { renderWorkouts(); ensureBuilder(); }

  /* ---- multi-exercise workout builder ---- */
  function fieldNum(label, cls, type, ph, val, step) {
    const f = el('div', 'field');
    f.appendChild(el('label', '', label));
    const i = el('input'); i.className = cls; i.type = type; i.placeholder = ph;
    if (type === 'number') { i.inputMode = 'decimal'; if (step) i.step = step; else i.min = '1'; }
    if (val != null && val !== '') i.value = val;
    f.appendChild(i); return f;
  }
  /* link to a YouTube search for the exercise (no stored links to go stale) */
  function ytLink(name, cls, label) {
    const a = el('a', cls || 'ytbtn', label || '▶ Watch on YouTube');
    a.href = 'https://www.youtube.com/results?search_query=' + encodeURIComponent(name + ' exercise how to');
    a.target = '_blank'; a.rel = 'noopener noreferrer';
    a.addEventListener('click', (e) => e.stopPropagation());
    return a;
  }
  /* other names for the same exercise ("also known as"): search finds an exercise by any of them */
  const exAkas = (x) => (Array.isArray(x.also_known_as) ? x.also_known_as : []);
  const exMatch = (x, q) => !q || x.name.toLowerCase().indexOf(q) !== -1 || exAkas(x).some((a) => a.toLowerCase().indexOf(q) !== -1);
  const exAkaHit = (x, q) => (q && x.name.toLowerCase().indexOf(q) === -1) ? exAkas(x).find((a) => a.toLowerCase().indexOf(q) !== -1) : null;
  /* ---- exercise search bar: type to search, pick a category, or add your own ---- */
  const EX_UPPER = ['Chest', 'Back', 'Shoulders', 'Arms'], EX_LOWER = ['Legs', 'Glutes', 'Lower back'];
  const EX_CATS = ['Upper body', 'Lower body', 'Chest', 'Back', 'Shoulders', 'Arms', 'Legs', 'Glutes', 'Lower back', 'Core', 'Cardio', 'Plyometrics', 'Full body'];
  let exBase = null;
  function exInCat(x, c) {
    return c === 'All' || x.muscle_group === c
      || (c === 'Upper body' && EX_UPPER.indexOf(x.muscle_group) !== -1)
      || (c === 'Lower body' && EX_LOWER.indexOf(x.muscle_group) !== -1);
  }
  document.addEventListener('click', (e) => {
    $$('.expop').forEach((p) => { if (!p.parentNode.contains(e.target)) p.hidden = true; });
  });
  function exercisePicker(value) {
    if (!exBase) { exBase = []; DB.getExercises().then((d) => { exBase = d || []; }).catch(() => {}); }
    const nf = el('div', 'field exsearch');
    nf.appendChild(el('label', '', 'Exercise'));
    const bar = el('div', 'exbar');
    const name = el('input'); name.className = 'ex-name'; name.placeholder = 'Search exercises…';
    name.autocomplete = 'off'; name.value = value || '';
    const cat = el('select'); cat.className = 'ex-cat';
    [['All', 'All']].concat(EX_CATS.map((c) => [c, c])).forEach((c) => { const o = el('option', '', c[1]); o.value = c[0]; cat.appendChild(o); });
    bar.appendChild(name); bar.appendChild(cat); nf.appendChild(bar);
    const pop = el('div', 'expop'); pop.hidden = true; nf.appendChild(pop);
    function render() {
      pop.textContent = '';
      const q = name.value.trim().toLowerCase();
      const all = exBase;
      const hits = all.filter((x) => exInCat(x, cat.value) && exMatch(x, q));
      const secOf = (x) => x.mine ? 'Your own' : EX_UPPER.indexOf(x.muscle_group) !== -1 || x.muscle_group === 'Upper body' ? 'Upper body'
        : EX_LOWER.indexOf(x.muscle_group) !== -1 || x.muscle_group === 'Lower body' ? 'Lower body' : x.muscle_group;
      const secs = cat.value === 'All' ? ['Upper body', 'Lower body', 'Core', 'Cardio', 'Plyometrics', 'Full body', 'Your own'] : [null];
      secs.forEach((sec) => {
        const part = hits.filter((x) => !sec || secOf(x) === sec).slice(0, 30);
        if (!part.length) return;
        if (sec) pop.appendChild(el('div', 'exsec', sec));
        part.forEach((x) => {
          const b = el('button', 'expick'); b.type = 'button';
          const ak = exAkaHit(x, q); b.appendChild(el('b', '', x.name)); b.appendChild(el('small', '', (ak ? 'also called ' + ak : x.muscle_group) + (x.mine ? ' · yours' : '')));
          b.addEventListener('click', () => { name.value = x.name; pop.hidden = true; state(); });
          pop.appendChild(b);
        });
      });
      pop.hidden = !pop.children.length;
    }
    /* the button under the bar: "Add exercise" for one in the list, "Create exercise" for the member's own */
    const go = el('button', 'btn-small exgo'); go.type = 'button'; go.hidden = true; nf.appendChild(go);
    const msg = el('div', 'exmsg'); msg.hidden = true; nf.appendChild(msg);
    const yt = el('div', 'exyt'); yt.hidden = true; nf.appendChild(yt);
    let settled = String(value || '').trim().toLowerCase();   // a name that arrived already filled in (Repeat, Edit, a saved draft, the Library) needs no Add button
    const found = () => { const q = name.value.trim().toLowerCase(); return q ? (exBase.find((x) => x.name.toLowerCase() === q) || exBase.find((x) => exAkas(x).some((a) => a.toLowerCase() === q))) : null; };
    function say(t, bad) { msg.hidden = !t; msg.textContent = t || ''; msg.className = 'exmsg' + (bad ? ' bad' : ''); }
    function state() {
      say('');
      const typed = name.value.trim();
      yt.textContent = ''; yt.hidden = !typed; if (typed) yt.appendChild(ytLink(typed));
      if (!typed || typed.toLowerCase() === settled) { go.hidden = true; return; }
      const f = found(); go.hidden = false; go.disabled = false;
      go.textContent = f ? 'Add exercise' : 'Create exercise'; go.className = 'btn-small exgo' + (f ? '' : ' mut');
    }
    go.addEventListener('click', async () => {
      const f = found(); pop.hidden = true;
      if (f) { name.value = f.name; settled = f.name.toLowerCase(); say('✓ ' + f.name + ' added'); go.hidden = true; return; }
      if (cat.value === 'All') { say('Pick a category first (the box on the right) so we can file it.', true); cat.focus(); return; }
      go.disabled = true; go.textContent = 'Saving…';
      try {
        const x = await DB.addExercise(name.value.trim(), cat.value);
        if (!exBase.some((e) => e.name.toLowerCase() === x.name.toLowerCase())) exBase.push(x);
        name.value = x.name; settled = x.name.toLowerCase(); say('✓ ' + x.name + ' saved to your own exercises'); go.hidden = true;
      } catch (e) { go.disabled = false; go.textContent = 'Create exercise'; say((e && e.message) || 'Could not save it.', true); }
    });
    name.addEventListener('focus', render); name.addEventListener('input', () => { render(); state(); });
    cat.addEventListener('change', () => { render(); state(); name.focus(); });
    state();
    return nf;
  }
  function exerciseRow(data) {
    data = data || {};
    const row = el('div', 'exrow');
    const del = el('button', 'ex-del', '✕'); del.type = 'button'; del.title = 'Remove exercise';
    del.addEventListener('click', () => {
      row.remove(); renumberEx();
      if (!$('#exList .exrow')) addExercise();
    });
    row.appendChild(del);
    const mv = (cls, txt, label, dir) => {
      const b = el('button', 'ex-mv ' + cls, txt); b.type = 'button'; b.title = label; b.setAttribute('aria-label', label);
      b.addEventListener('click', () => {
        const other = dir < 0 ? row.previousElementSibling : row.nextElementSibling;
        if (!other) return;
        if (dir < 0) row.parentNode.insertBefore(row, other); else row.parentNode.insertBefore(other, row);
        renumberEx(); saveDraft();
      });
      return b;
    };
    row.appendChild(mv('ex-up', '▲', 'Move this exercise up', -1));
    row.appendChild(mv('ex-down', '▼', 'Move this exercise down', 1));
    row.appendChild(el('div', 'exhead', 'Exercise'));
    row.appendChild(exercisePicker(data.name));
    const r3 = el('div', 'row3');
    r3.appendChild(fieldNum('Sets', 'ex-sets', 'number', '3', data.sets));
    r3.appendChild(fieldNum('Reps', 'ex-reps', 'text', '10', data.reps));
    r3.appendChild(fieldNum('Weight (kg)', 'ex-weight', 'number', '12', data.weight, '0.5'));
    row.appendChild(r3);
    return row;
  }
  function addExercise(data) { $('#exList').appendChild(exerciseRow(data)); renumberEx(); }
  /* Library "Add to my workout": puts the exercise into the Log page builder (replacing the one blank row if that is all there is) */
  function addToWorkout(x) {
    ensureBuilder();
    const rows = $$('#exList .exrow');
    const names = rows.map((r) => (r.querySelector('.ex-name').value || '').trim().toLowerCase());
    if (names.indexOf(String(x.name).toLowerCase()) !== -1) return 'dup';
    const blank = rows.length === 1 && !names[0] && !rows[0].querySelector('.ex-sets').value && !rows[0].querySelector('.ex-reps').value && !rows[0].querySelector('.ex-weight').value;
    if (blank) $('#exList').textContent = '';
    addExercise({ name: x.name });
    return 'ok';
  }
  function renumberEx() {
    const all = $$('#exList .exrow');
    all.forEach((r, i) => {
      const h = r.querySelector('.exhead'); if (h) h.textContent = 'Exercise ' + (i + 1);
      const u = r.querySelector('.ex-up'), d = r.querySelector('.ex-down');
      if (u) u.disabled = i === 0;
      if (d) d.disabled = i === all.length - 1;
    });
  }
  /* An unfinished workout is kept on this device, so closing the app by accident loses nothing. */
  const todayISO = () => fmtISO(new Date());
  let dateTouched = false;                    // true once the member picks a date themselves (otherwise it follows today)
  function setWDate(v, touched) { $('#wDate').value = v || todayISO(); dateTouched = !!touched; }
  function chosenDate() {
    const v = $('#wDate').value, lim = new Date(); const lo = new Date(lim); lo.setFullYear(lo.getFullYear() - 1); const hi = new Date(lim); hi.setFullYear(hi.getFullYear() + 1);
    return /^\d{4}-\d{2}-\d{2}$/.test(v) && v >= fmtISO(lo) && v <= fmtISO(hi) ? v : null;
  }
  let builderReady = false;                   // the draft has been loaded into the form (saving before that would wipe it)
  const draftKey = () => (me ? 'mygym_wdraft_' + (me.id || me.email) : null);
  function clearDraft() { const k = draftKey(); if (k) { try { localStorage.removeItem(k); } catch (e) {} } }
  function saveDraft() {
    const k = draftKey(); if (!k || !builderReady || editingId) return;
    try {
      const exs = collectExercises(), title = ($('#wTitle').value || '').trim();
      if (!exs.length && !title) localStorage.removeItem(k);
      else localStorage.setItem(k, JSON.stringify({ title: title, exercises: exs, date: dateTouched ? $('#wDate').value : null }));
    } catch (e) {}
  }
  function restoreDraft() {
    const k = draftKey(); if (!k) return false;
    let d = null; try { d = JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) {}
    if (!d || !((d.exercises && d.exercises.length) || d.title)) return false;
    $('#wTitle').value = d.title || '';
    if (d.date && /^\d{4}-\d{2}-\d{2}$/.test(d.date)) setWDate(d.date, true);
    (d.exercises || []).forEach((x) => addExercise({ name: x.name, sets: x.sets, reps: x.reps, weight: x.weight }));
    ensureRows();
    toast($('#wErr'), 'Your unfinished workout is back. Pick up where you left off.', false);
    return true;
  }
  function ensureRows() { if (!$('#exList .exrow')) addExercise(); }
  function ensureBuilder() {
    if (!dateTouched && !editingId) setWDate(null, false);   // follow today while the member has not chosen a date
    if (!$('#exList .exrow') && !restoreDraft()) addExercise();
    builderReady = true;
  }
  setInterval(saveDraft, 1500);
  document.addEventListener('visibilitychange', () => { if (document.hidden) saveDraft(); });
  window.addEventListener('pagehide', saveDraft);
  function collectExercises() {
    return $$('#exList .exrow').map((r) => ({
      name: (r.querySelector('.ex-name').value || '').trim(),
      sets: parseInt(r.querySelector('.ex-sets').value, 10) || null,
      reps: (r.querySelector('.ex-reps').value || '').trim() || null,
      weight: parseFloat(r.querySelector('.ex-weight').value) || null
    })).filter((x) => x.name || x.sets || x.reps || x.weight);
  }

  $('#addEx').addEventListener('click', () => { addExercise(); const n = $$('#exList .ex-name'); if (n.length) n[n.length - 1].focus(); });

  /* the database keeps the one-line summary to 100 characters, so cut it here instead of failing the save */
  function summaryOf(names, fallback) {
    const t = names.filter(Boolean).join(', ') || fallback;
    return t.length > 100 ? t.slice(0, 97) + '…' : t;
  }
  let editingId = null;                       // set while a logged workout is being edited
  const wCancel = el('button', 'btn-small mut', 'Cancel editing'); wCancel.type = 'button'; wCancel.hidden = true;
  wCancel.style.cssText = 'width:100%;margin:8px 0 0';
  $('#wSave').insertAdjacentElement('afterend', wCancel);
  function resetBuilder() {
    editingId = null; wCancel.hidden = true;
    $('#wTitle').value = ''; $('#exList').textContent = ''; setWDate(null, false);
    if (!restoreDraft()) addExercise();
    $('#wSave').textContent = 'Save workout';
  }
  wCancel.addEventListener('click', resetBuilder);
  $('#wDate').addEventListener('input', () => { dateTouched = true; saveDraft(); });
  function startEdit(w) {
    editingId = w.id;
    $('#wTitle').value = w.title || ''; setWDate(w.date, true);
    $('#exList').textContent = '';
    exListOf(w).forEach((x) => addExercise({ name: x.name, sets: x.sets, reps: x.reps, weight: x.weight }));
    ensureBuilder();
    $('#wSave').textContent = 'Update workout'; wCancel.hidden = false;
    toast($('#wErr'), 'Editing "' + (w.title || 'Workout') + '". Change what you need, then tap Update workout.', false);
    const top = $('#paneWorkouts'); if (top && top.scrollIntoView) top.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  /* Repeat a logged workout: copies it into the form as a NEW workout (today's date) with last time's numbers, ready to change */
  function builderHasWork() {
    if (!editingId) return collectExercises().length > 0 || ($('#wTitle').value || '').trim() !== '';
    const k = draftKey(); let d = null;
    try { d = k ? JSON.parse(localStorage.getItem(k) || 'null') : null; } catch (e) {}
    return !!(d && ((d.exercises && d.exercises.length) || d.title));
  }
  function repeatWorkout(w) {
    editingId = null; wCancel.hidden = true; $('#wSave').textContent = 'Save workout';
    $('#wTitle').value = w.title || ''; setWDate(null, false);
    $('#exList').textContent = '';
    exListOf(w).forEach((x) => addExercise({ name: x.name, sets: x.sets, reps: x.reps, weight: x.weight }));
    ensureRows(); builderReady = true; saveDraft();
    toast($('#wErr'), 'Repeating "' + (w.title || 'Workout') + '". Change the numbers or add exercises, then tap Save workout.', false);
    const top = $('#paneWorkouts'); if (top && top.scrollIntoView) top.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  $('#wSave').addEventListener('click', async () => {
    const exs = collectExercises();
    if (!exs.length || !exs.some((x) => x.name)) return toast($('#wErr'), 'Add at least one exercise with a name.', true);
    const title = ($('#wTitle').value || '').trim();
    const summary = summaryOf(exs.map((x) => x.name), exs.length + ' exercises');
    const wdate = chosenDate();
    if (!wdate) return toast($('#wErr'), 'Pick a date within the last or next 12 months.', true);
    const editing = editingId;
    $('#wSave').disabled = true; $('#wSave').textContent = 'Saving…';
    try {
      if (editing) await DB.updateWorkout(editing, { date: wdate, title: title, exercise: summary, exercises: exs });
      else await DB.addWorkout({ date: wdate, title: title, exercise: summary, exercises: exs, notes: '' });
      if (!editing) clearDraft();
      resetBuilder();
      renderWorkouts(); renderDash();
    } catch (e) { toast($('#wErr'), (e && e.message) || 'Could not save', true); $('#wSave').textContent = editing ? 'Update workout' : 'Save workout'; }
    $('#wSave').disabled = false;
  });

  function exListOf(w) {
    if (Array.isArray(w.exercises) && w.exercises.length) return w.exercises;
    return [{ name: w.exercise || 'Exercise', sets: w.sets, reps: w.reps, weight: (w.weight_kg != null ? w.weight_kg : null), note: w.notes }];
  }
  function exDesc(x) {
    const sr = (x.sets ? x.sets + '×' : '') + (x.reps ? x.reps : '');
    const wt = (x.weight != null && x.weight !== '') ? x.weight + 'kg' : '';
    if (sr && wt) return sr + ' @ ' + wt;
    return sr || wt || '';
  }

  const openWo = new Set();                   // logged workouts the member has opened; the rest stay minimised
  async function renderWorkouts() {
    const box = $('#wHistory'); box.textContent = '';
    let logs = []; try { logs = await DB.getWorkouts(60); } catch (e) {}
    if (!logs.length) { box.appendChild(el('p', 'note', 'No workouts logged yet. Your first one is waiting 💪')); return; }
    logs.sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.created_at).localeCompare(String(a.created_at)));
    const today = todayISO();
    logs.forEach((w) => {
      const exs = exListOf(w);
      const planned = w.date > today;
      const sess = el('div', 'wlog-session' + (openWo.has(w.id) ? ' open' : ''));
      const head = el('button', 'wlog-head'); head.type = 'button';
      head.setAttribute('aria-expanded', openWo.has(w.id) ? 'true' : 'false');
      const t = el('div');
      const tl = el('b', '', w.title || 'Workout');
      if (planned) { const pc = el('span', 'chip planned', 'Planned'); pc.style.marginLeft = '8px'; tl.appendChild(pc); }
      t.appendChild(tl);
      t.appendChild(el('small', '', fmtShort(w.date) + ' · ' + exs.length + (exs.length === 1 ? ' exercise' : ' exercises')));
      head.appendChild(t);
      const tog = el('span', 'wlog-toggle', openWo.has(w.id) ? '−' : '+'); tog.setAttribute('aria-hidden', 'true');
      head.appendChild(tog);
      head.addEventListener('click', () => {
        const open = sess.classList.toggle('open');
        if (open) openWo.add(w.id); else openWo.delete(w.id);
        tog.textContent = open ? '−' : '+'; head.setAttribute('aria-expanded', open ? 'true' : 'false');
      });
      sess.appendChild(head);

      const body = el('div', 'wlog-body');
      const ul = el('div', 'wlog-ex');
      exs.forEach((x) => {
        const line = el('div', 'wlog-line');
        line.appendChild(el('b', '', x.name || 'Exercise'));
        const d = exDesc(x);
        if (d) line.appendChild(el('span', 'nn', ' — ' + d));
        if (x.note) line.appendChild(el('span', 'nn', ' · ' + x.note));
        if (x.name) { const yl = ytLink(x.name, 'ytmini', '▶'); yl.title = 'Watch how to do ' + x.name + ' on YouTube'; line.appendChild(yl); }
        ul.appendChild(line);
      });
      body.appendChild(ul);
      body.appendChild(el('div', 'wlog-tip', 'Tap Edit to add the weights you lifted and your sets and reps. Tap Repeat to do this workout again as a new entry. Tap ▶ next to an exercise to watch how it is done.'));
      const acts = el('div', 'wlog-acts');
      const edit = el('button', 'btn-small ghost', 'Edit'); edit.type = 'button'; edit.title = 'Edit this workout';
      edit.addEventListener('click', () => startEdit(w));
      const rpt = el('button', 'btn-small ghost', 'Repeat'); rpt.type = 'button'; rpt.title = 'Do this workout again as a new entry';
      let rptArmed = false;
      rpt.addEventListener('click', () => {
        if (!rptArmed && builderHasWork()) {
          rptArmed = true; rpt.textContent = 'Replace unfinished? Tap again';
          setTimeout(() => { rptArmed = false; rpt.textContent = 'Repeat'; }, 4000); return;
        }
        rptArmed = false; rpt.textContent = 'Repeat'; repeatWorkout(w);
      });
      const del = el('button', 'btn-small mut', 'Delete'); del.type = 'button'; del.title = 'Delete this workout';
      let armed = false;
      del.addEventListener('click', async () => {
        if (!armed) { armed = true; del.textContent = 'Tap again to delete'; setTimeout(() => { armed = false; del.textContent = 'Delete'; }, 3000); return; }
        await DB.deleteWorkout(w.id).catch(() => {});
        openWo.delete(w.id);
        if (editingId === w.id) resetBuilder();
        renderWorkouts(); renderDash();
      });
      acts.appendChild(edit); acts.appendChild(rpt); acts.appendChild(del);
      body.appendChild(acts);
      sess.appendChild(body);
      box.appendChild(sess);
    });
  }

  $('#measOn').addEventListener('click', () => { go('profile'); setTimeout(() => { const r = $('#measRow'); if (r) r.scrollIntoView({ behavior: 'smooth', block: 'center' }); }, 60); });
  $('#kgSave').addEventListener('click', async () => {
    if (measBlocked()) return go('profile');
    const date = $('#kgDate').value || fmtISO(new Date());
    const kg = parseFloat($('#kgVal').value);
    const bf = parseFloat($('#bfVal').value);
    if ((!kg || kg < 20 || kg > 400) && (!bf || bf < 3 || bf > 70))
      return toast($('#kgErr'), 'Enter a weight (kg) and/or body fat (%).', true);
    $('#kgSave').disabled = true; $('#kgSave').textContent = 'Saving…';
    try {
      await DB.addWeight(date, kg || null, bf || null);
      $('#kgVal').value = ''; $('#bfVal').value = '';
      renderBody(); renderDash();
    } catch (e) { toast($('#kgErr'), (e && e.message) || 'Could not save', true); }
    $('#kgSave').disabled = false; $('#kgSave').textContent = 'Save measurement';
  });

  async function renderBody() {
    const blocked = measBlocked();
    $('#measCard').style.display = blocked ? 'block' : 'none';
    $('#measForm').style.display = blocked ? 'none' : 'block';
    if (blocked) return;
    const box = $('#kgHistory'); box.textContent = '';
    let ws = []; try { ws = await DB.getWeights(); } catch (e) {}
    if (!ws.length) { box.appendChild(el('p', 'note', 'No measurements yet. Track weekly — trends beat single numbers.')); return; }
    ws.slice().reverse().slice(0, 12).forEach((w) => {
      const row = el('div', 'wlog');
      const left = el('div');
      const bits = [];
      if (w.kg) bits.push(w.kg + ' kg');
      if (w.body_fat_pct) bits.push(w.body_fat_pct + '% BF');
      left.appendChild(el('b', '', bits.join(' · ') || '—'));
      left.appendChild(el('small', '', fmtShort(w.date)));
      row.appendChild(left);
      box.appendChild(row);
    });
  }

  /* ---------- PROGRESS (member) ---------- */
  let progMode = 'weight';
  $$('#progSeg button').forEach((b) => b.addEventListener('click', () => {
    progMode = b.dataset.t;
    $$('#progSeg button').forEach((x) => x.classList.toggle('sel', x === b));
    renderProgress();
  }));

  async function renderProgress() {
    const cv = $('#progChart');
    const stats = $('#progStats'); stats.textContent = '';
    const [ws0, wosAll] = await Promise.all([
      DB.getWeights().catch(() => []),
      DB.getWorkouts(500).catch(() => [])
    ]);
    const wos = wosAll.filter((w) => w.date <= fmtISO(new Date()));   // planned (future) workouts do not count yet
    const ws = measBlocked() ? [] : ws0;
    if (measBlocked() && progMode !== 'vol') stats.appendChild(el('p', 'note', 'Weight and body fat tracking is off. You can turn it on in the Health & safety form (Profile → Health & consent) if you want to track it.'));

    if (progMode === 'weight') {
      const pts = ws.filter((w) => w.kg).map((w) => ({ label: fmtShort(w.date), v: Number(w.kg) }));
      lineChart(cv, pts, 'kg');
      statCards(stats, pts, ' kg');
    } else if (progMode === 'bf') {
      const pts = ws.filter((w) => w.body_fat_pct).map((w) => ({ label: fmtShort(w.date), v: Number(w.body_fat_pct) }));
      lineChart(cv, pts, '%');
      statCards(stats, pts, '%');
    } else {
      // weekly workout volume (last 8 weeks)
      const weeks = [], labels = [];
      const now = new Date();
      for (let i = 7; i >= 0; i--) {
        const start = new Date(now); start.setDate(now.getDate() - ((now.getDay() + 6) % 7) - i * 7);
        const end = new Date(start); end.setDate(start.getDate() + 6);
        const sISO = fmtISO(start), eISO = fmtISO(end);
        weeks.push(wos.filter((w) => w.date >= sISO && w.date <= eISO).length);
        labels.push(start.getDate() + '/' + (start.getMonth() + 1));
      }
      barChart(cv, weeks, labels);
      const total = wos.length;
      const best = weeks.length ? Math.max.apply(null, weeks) : 0;
      const avg = weeks.length ? (weeks.reduce((a, b) => a + b, 0) / weeks.length).toFixed(1) : 0;
      [['Total', total], ['Best week', best], ['Avg/week', avg]].forEach((s) => {
        const d = el('div', 'stat'); d.appendChild(el('b', '', String(s[1]))); d.appendChild(el('small', '', s[0])); stats.appendChild(d);
      });
    }
  }

  function statCards(box, pts, unit) {
    if (!pts.length) {
      const d = el('div', 'stat'); d.appendChild(el('b', '', '–')); d.appendChild(el('small', '', 'no data yet')); box.appendChild(d);
      return;
    }
    const first = pts[0].v, last = pts[pts.length - 1].v;
    const diff = (last - first);
    const arrow = diff === 0 ? '→' : (diff < 0 ? '▼' : '▲');
    [['Start', first.toFixed(1)], ['Latest', last.toFixed(1)], ['Change', arrow + ' ' + Math.abs(diff).toFixed(1)]].forEach((s) => {
      const d = el('div', 'stat'); const b = el('b', '', s[1]); b.appendChild(el('span', 'u', unit)); d.appendChild(b); d.appendChild(el('small', '', s[0])); box.appendChild(d);
    });
  }

  const RED = '#e03939';
  function lineChart(cv, pts, unit) {
    const ctx = cv.getContext('2d');
    ctx.clearRect(0, 0, cv.width, cv.height);
    if (pts.length < 2) { emptyChart(ctx, cv, 'Add 2+ entries to see your trend'); return; }
    const pad = 52;
    const vals = pts.map((p) => p.v);
    let min = Math.min.apply(null, vals), max = Math.max.apply(null, vals);
    if (min === max) { min -= 1; max += 1; }
    const X = (i) => pad + (i * (cv.width - pad * 2)) / (pts.length - 1);
    const Y = (v) => cv.height - pad - ((v - min) * (cv.height - pad * 2)) / (max - min);
    gridlines(ctx, cv, pad);
    // area fill
    ctx.beginPath();
    ctx.moveTo(X(0), Y(pts[0].v));
    pts.forEach((p, i) => ctx.lineTo(X(i), Y(p.v)));
    ctx.lineTo(X(pts.length - 1), cv.height - pad);
    ctx.lineTo(X(0), cv.height - pad);
    ctx.closePath();
    ctx.fillStyle = 'rgba(224,57,57,.10)'; ctx.fill();
    // line
    ctx.beginPath();
    pts.forEach((p, i) => (i ? ctx.lineTo(X(i), Y(p.v)) : ctx.moveTo(X(i), Y(p.v))));
    ctx.strokeStyle = RED; ctx.lineWidth = 3; ctx.lineJoin = 'round'; ctx.stroke();
    // points
    ctx.fillStyle = RED;
    pts.forEach((p, i) => { ctx.beginPath(); ctx.arc(X(i), Y(p.v), 4, 0, 7); ctx.fill(); });
    // labels
    ctx.fillStyle = '#77767c'; ctx.font = '15px sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(max.toFixed(1) + unit, pad - 8, Y(max) + 5);
    ctx.fillText(min.toFixed(1) + unit, pad - 8, Y(min) + 5);
    ctx.textAlign = 'left'; ctx.fillText(pts[0].label, pad, cv.height - 16);
    ctx.textAlign = 'right'; ctx.fillText(pts[pts.length - 1].label, cv.width - pad + 20, cv.height - 16);
  }

  function barChart(cv, vals, labels) {
    const ctx = cv.getContext('2d');
    ctx.clearRect(0, 0, cv.width, cv.height);
    if (!vals.some((v) => v > 0)) { emptyChart(ctx, cv, 'Log workouts to see your weekly volume'); return; }
    const pad = 44;
    const max = Math.max.apply(null, vals.concat([1]));
    const n = vals.length;
    const gap = 14;
    const bw = (cv.width - pad * 2 - gap * (n - 1)) / n;
    gridlines(ctx, cv, pad);
    vals.forEach((v, i) => {
      const h = (v / max) * (cv.height - pad * 2);
      const x = pad + i * (bw + gap);
      const y = cv.height - pad - h;
      ctx.fillStyle = v > 0 ? RED : '#e7e7ea';
      roundRect(ctx, x, y, bw, Math.max(h, 3), 6); ctx.fill();
      ctx.fillStyle = '#77767c'; ctx.font = '13px sans-serif'; ctx.textAlign = 'center';
      if (v > 0) ctx.fillText(String(v), x + bw / 2, y - 6);
      ctx.fillText(labels[i], x + bw / 2, cv.height - 16);
    });
  }

  function gridlines(ctx, cv, pad) {
    ctx.strokeStyle = '#eee'; ctx.lineWidth = 1;
    for (let g = 0; g <= 4; g++) {
      const y = pad / 1.6 + (g * (cv.height - pad * 1.8)) / 4;
      ctx.beginPath(); ctx.moveTo(pad, y); ctx.lineTo(cv.width - pad + 20, y); ctx.stroke();
    }
  }
  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, 0);
    ctx.lineTo(x, y + h); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }
  function emptyChart(ctx, cv, msg) {
    ctx.fillStyle = '#9a9aa0'; ctx.font = '19px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(msg, cv.width / 2, cv.height / 2);
  }

  /* ---------- templates (in Progress) ---------- */
  async function renderTemplates() {
    const box = $('#tplList'); if (!box) return;
    box.textContent = '';
    let tpls = []; try { tpls = await DB.getTemplates(); } catch (e) {}
    tpls.forEach((t) => {
      const card = el('div', 'card tpl');
      const head = el('div');
      head.appendChild(el('span', 'chip', t.level || 'All levels'));
      head.appendChild(el('b', '', t.name));
      const desc = el('p', 'sub', t.description || ''); desc.style.margin = '6px 0 10px';
      head.appendChild(desc);
      card.appendChild(head);
      const ex = el('div', 'ex');
      (t.exercises || []).forEach((x) => {
        const row = el('div');
        row.appendChild(el('b', '', x.name + ' '));
        row.appendChild(document.createTextNode(x.sets ? x.sets + '×' + (x.reps || '') : (x.reps || '')));
        ex.appendChild(row);
      });
      const btnRow = el('div'); btnRow.style.marginTop = '10px';
      const logBtn = el('button', 'btn-small', '🏋️ Log this plan');
      let logged = false;
      logBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (logged) { go('log'); return; }
        logBtn.disabled = true;
        try {
          const exs = (t.exercises || []).map((x) => ({ name: x.name, sets: x.sets || null, reps: x.reps ? String(x.reps) : null, weight: null, note: x.note || '' }));
          await DB.addWorkout({ date: fmtISO(new Date()), title: String(t.name || 'Workout').slice(0, 100), exercise: summaryOf(exs.map((x) => x.name), t.name || 'Workout'), exercises: exs, notes: '' });
          logged = true; logBtn.textContent = '✅ Logged! Open My Log →';
          renderWorkouts(); renderDash();
          setTimeout(() => { logged = false; logBtn.textContent = '🏋️ Log this plan'; }, 12000);
        } catch (err) {
          logBtn.textContent = 'Could not log. Tap to try again';
          setTimeout(() => { logBtn.textContent = '🏋️ Log this plan'; }, 3000);
        }
        logBtn.disabled = false;
      });
      btnRow.appendChild(logBtn);
      ex.appendChild(btnRow);
      card.appendChild(ex);
      card.addEventListener('click', () => card.classList.toggle('open'));
      box.appendChild(card);
    });
  }

  /* ---------- LIBRARY (exercises + workouts) ---------- */
  let libMode = 'exercises', exGroup = 'All', exEquip = 'All', exData = null;

  $$('#libSeg button').forEach((b) => b.addEventListener('click', () => {
    libMode = b.dataset.t;
    $$('#libSeg button').forEach((x) => x.classList.toggle('sel', x === b));
    renderLibrary();
  }));
  $('#exSearch').addEventListener('input', renderExercises);

  function renderLibrary() {
    $('#libExercises').style.display = libMode === 'exercises' ? '' : 'none';
    $('#libWorkouts').style.display = libMode === 'workouts' ? '' : 'none';
    $('#libMeals').style.display = libMode === 'meals' ? '' : 'none';
    if (libMode === 'exercises') renderExercises(); else if (libMode === 'meals') renderMeals(); else renderTemplates();
  }

  function fillFilters(list) {
    const uniq = (k) => ['All'].concat(list.map((x) => x[k]).filter((g, i, arr) => g && arr.indexOf(g) === i));
    const gbox = $('#exGroups'); gbox.textContent = '';
    uniq('muscle_group').forEach((g) => {
      const b = el('button', g === exGroup ? 'sel' : '', g);
      b.addEventListener('click', () => {
        exGroup = g;
        $$('#exGroups button').forEach((x) => x.classList.toggle('sel', x === b));
        renderExercises();
      });
      gbox.appendChild(b);
    });
    const sel = $('#exEquip'); sel.textContent = '';
    uniq('equipment').forEach((g) => {
      const o = el('option', '', g === 'All' ? 'All equipment' : g); o.value = g; sel.appendChild(o);
    });
    sel.value = exEquip;
  }
  $('#exEquip').addEventListener('change', (e) => { exEquip = e.target.value; renderExercises(); });

  async function renderExercises() {
    if (!exData) {
      exData = (await DB.getExercises().catch(() => [])).filter((x) => !x.mine);
      fillFilters(exData);
    }
    const q = $('#exSearch').value.trim().toLowerCase();
    const box = $('#exLibList'); box.textContent = '';
    const list = exData.filter((x) => (exGroup === 'All' || x.muscle_group === exGroup)
      && (exEquip === 'All' || x.equipment === exEquip)
      && exMatch(x, q));
    if (!list.length) { box.appendChild(el('p', 'note', 'No exercises match.')); return; }
    list.forEach((x) => {
      const card = el('div', 'card exlib');
      card.appendChild(el('span', 'chip', x.muscle_group));
      card.appendChild(el('span', 'chip eq', x.equipment));
      card.appendChild(el('b', '', x.name));
      const akaHit = exAkaHit(x, q);
      if (akaHit) card.appendChild(el('div', 'aka-hit', 'Also called "' + akaHit + '"'));
      const how = el('div', 'how'); how.appendChild(document.createTextNode(x.how_to));
      if (exAkas(x).length) how.appendChild(el('div', 'aka', 'Also called: ' + exAkas(x).join(', ')));
      card.appendChild(how);
      const acts = el('div', 'exlib-acts');
      acts.appendChild(ytLink(x.name));
      if (authed) {
        const addBtn = el('button', 'btn-small addlog', '+ Add to my workout'); addBtn.type = 'button';
        let added = false;
        addBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (added) { go('log'); return; }
          const r = addToWorkout(x);
          added = true; addBtn.textContent = r === 'dup' ? 'Already in your workout · Open My Log →' : '✅ Added · Open My Log →';
          setTimeout(() => { added = false; addBtn.textContent = '+ Add to my workout'; }, 12000);
        });
        acts.appendChild(addBtn);
      }
      card.appendChild(acts);
      card.addEventListener('click', () => card.classList.toggle('open'));
      box.appendChild(card);
    });
  }

  /* ---------- LIBRARY: meals (recipes, 7-day plans, foods) ---------- */
  let mealSub = 'recipes', mealType = 'All', mealCache = null;
  const MEAL_TYPES = ['All', 'breakfast', 'lunch', 'dinner', 'snack'];
  const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
  const r1 = (n) => Math.round(Number(n) * 10) / 10;
  const macroLine = (k, p, c, f) => Math.round(k) + ' kcal · P ' + r1(p) + ' g · C ' + r1(c) + ' g · F ' + r1(f) + ' g';

  $$('#mealSeg button').forEach((b) => b.addEventListener('click', () => {
    mealSub = b.dataset.m;
    $$('#mealSeg button').forEach((x) => x.classList.toggle('sel', x === b));
    renderMeals();
  }));
  $('#mealSearch').addEventListener('input', renderMeals);

  async function loadMeals() {
    if (mealCache) return mealCache;
    const [recipes, foods, mp] = await Promise.all([
      DB.getRecipes().catch(() => []), DB.getFoods().catch(() => []), DB.getMealPlans().catch(() => ({ plans: [], items: [] }))
    ]);
    mealCache = { recipes, foods, plans: mp.plans, items: mp.items };
    return mealCache;
  }

  function fillMealTypes() {
    const box = $('#mealTypes'); box.textContent = '';
    box.style.display = mealSub === 'recipes' ? '' : 'none';
    MEAL_TYPES.forEach((t) => {
      const b = el('button', t === mealType ? 'sel' : '', t === 'All' ? 'All' : cap(t));
      b.addEventListener('click', () => { mealType = t; renderMeals(); });
      box.appendChild(b);
    });
  }

  function listBlock(title, arr, ordered) {
    const wrap = el('div');
    wrap.appendChild(el('h4', '', title));
    const l = el(ordered ? 'ol' : 'ul');
    (arr || []).forEach((x) => l.appendChild(el('li', '', x)));
    wrap.appendChild(l);
    return wrap;
  }

  async function renderMeals() {
    const data = await loadMeals();
    const box = $('#mealList'); box.textContent = '';
    $('#mealSearchBox').style.display = mealSub === 'plans' ? 'none' : '';
    $('#mealSearch').placeholder = mealSub === 'foods' ? 'Search foods' : 'Search recipes';
    fillMealTypes();
    const q = $('#mealSearch').value.trim().toLowerCase();
    const hit = (x) => !q || x.name.toLowerCase().indexOf(q) !== -1;

    if (mealSub === 'recipes') {
      const list = data.recipes.filter((x) => (mealType === 'All' || x.meal_type === mealType) && hit(x));
      if (!list.length) { box.appendChild(el('p', 'note', data.recipes.length ? 'No recipes match.' : 'Meals are not available yet.')); return; }
      list.forEach((x) => {
        const card = el('div', 'card exlib');
        card.appendChild(el('span', 'chip', cap(x.meal_type)));
        if (x.prep_min) card.appendChild(el('span', 'chip eq', x.prep_min + ' min'));
        card.appendChild(el('b', '', x.name));
        card.appendChild(el('div', 'mealmacro', macroLine(x.kcal, x.protein, x.carbs, x.fat) + ' per serving'));
        const how = el('div', 'how');
        if (x.description) how.appendChild(el('p', '', x.description));
        how.appendChild(listBlock('Ingredients', x.ingredients, false));
        how.appendChild(listBlock('Method', x.steps, true));
        if ((x.tags || []).length) how.appendChild(el('div', 'mealmacro', x.tags.join(' · ')));
        card.appendChild(how);
        card.addEventListener('click', () => card.classList.toggle('open'));
        box.appendChild(card);
      });
    } else if (mealSub === 'foods') {
      const list = data.foods.filter(hit);
      if (!list.length) { box.appendChild(el('p', 'note', data.foods.length ? 'No foods match.' : 'Meals are not available yet.')); return; }
      list.forEach((x) => {
        const f = Number(x.serving_g) / 100;
        const card = el('div', 'card exlib');
        card.appendChild(el('span', 'chip eq', x.serving_label));
        card.appendChild(el('b', '', x.name));
        card.appendChild(el('div', 'mealmacro', macroLine(x.kcal * f, x.protein * f, x.carbs * f, x.fat * f) + ' per serving'));
        card.appendChild(el('div', 'how', 'Per 100 g: ' + macroLine(x.kcal, x.protein, x.carbs, x.fat)));
        card.addEventListener('click', () => card.classList.toggle('open'));
        box.appendChild(card);
      });
    } else {
      if (!data.plans.length) { box.appendChild(el('p', 'note', 'Meals are not available yet.')); return; }
      const byId = {}; data.recipes.forEach((r) => { byId[r.id] = r; });
      data.plans.forEach((p) => {
        const card = el('div', 'card exlib');
        card.appendChild(el('span', 'chip', p.goal));
        card.appendChild(el('span', 'chip eq', p.kcal + ' kcal a day'));
        card.appendChild(el('b', '', p.name));
        card.appendChild(el('div', 'mealmacro', p.description));
        const how = el('div', 'how');
        const seg = el('div', 'seg');
        const dayBox = el('div');
        const items = data.items.filter((i) => i.template_id === p.id);
        const showDay = (d) => {
          Array.from(seg.children).forEach((b) => b.classList.toggle('sel', Number(b.dataset.d) === d));
          dayBox.textContent = '';
          let tk = 0, tp = 0;
          items.filter((i) => i.day === d).sort((a, b) => a.sort - b.sort).forEach((i) => {
            const r = byId[i.recipe_id]; if (!r) return;
            const sv = Number(i.servings);
            tk += r.kcal * sv; tp += r.protein * sv;
            const row = el('div');
            row.appendChild(el('b', '', cap(i.meal_type) + ': '));
            row.appendChild(document.createTextNode(r.name + ' (' + r1(sv) + ' serving' + (sv === 1 ? '' : 's') + ', ' + Math.round(r.kcal * sv) + ' kcal)'));
            dayBox.appendChild(row);
          });
          dayBox.appendChild(el('div', 'mealmacro', 'Day total: ' + Math.round(tk) + ' kcal · ' + r1(tp) + ' g protein'));
        };
        for (let d = 1; d <= 7; d++) {
          const b = el('button', '', 'Day ' + d); b.dataset.d = d;
          b.addEventListener('click', (e) => { e.stopPropagation(); showDay(d); });
          seg.appendChild(b);
        }
        how.appendChild(seg); how.appendChild(dayBox);
        how.addEventListener('click', (e) => e.stopPropagation());
        card.appendChild(how);
        let shown = false;
        card.addEventListener('click', () => { card.classList.toggle('open'); if (!shown) { shown = true; showDay(1); } });
        box.appendChild(card);
      });
    }
  }

  /* ---------- PROFILE ---------- */
  /* ---------- health and allergy form + consent ---------- */
  const HEALTH_VERSION = '2026-10-v1';      // change this when the wording changes, so everyone is asked again
  const HEALTH_MAX_DAYS = 365;              // asked again once a year
  let healthRec;                            // undefined = unknown (offline), null = none yet, object = saved form
  const healthOk = () => !!(healthRec && healthRec.consent_version === HEALTH_VERSION &&
    (Date.now() - new Date(healthRec.consented_at).getTime()) < HEALTH_MAX_DAYS * 86400000);
  const measBlocked = () => authed && healthRec !== undefined && !(healthRec && healthRec.consent_measurements);   // weight/body fat tracking is off
  let measConfirm = false;                  // second tap needed when un-ticking the weight and body fat box
  function pushHealthOnce() {   // push the form once per browser session when the app is reopened
    try { if (sessionStorage.getItem('mygym_health_pushed')) return false; sessionStorage.setItem('mygym_health_pushed', '1'); } catch (e) {}
    return true;
  }
  let healthOpen = false, healthDirty = false;
  function paintLocks() { document.body.classList.toggle('hlock', !!(authed && healthRec !== undefined && !healthOk())); }
  function openHealth(locked) {              // send the member to the Health & safety card on their Profile page
    healthOpen = true; healthDirty = false;
    go('profile'); pTab('health');
    setTimeout(() => {
      const c = $('#healthCard'); if (c) c.scrollIntoView({ behavior: 'smooth', block: 'start' });
      if (locked) toast($('#hMsg'), 'Complete this form to unlock Bookings, Log and Progress.', true);
    }, 80);
  }
  const hKeys = () => $$('#healthForm [data-k]');
  function paintHealthLogic() {
    const any = hKeys().some((c) => c.checked);
    $('#hAdvice').style.display = any ? 'block' : 'none';
    $('#hOtherWrap').style.display = any ? 'block' : 'none';
  }
  function renderHealth() {
    const rec = healthRec || null;
    const a = (rec && rec.answers) || {};
    hKeys().forEach((c) => { c.checked = !!a[c.dataset.k]; });
    $('#hNone').checked = !!a.none;
    $('#hNoAllergy').checked = !!(rec && rec.no_allergies);
    $('#hAllergy').value = (rec && rec.allergies) || '';
    $('#hAllergy').disabled = $('#hNoAllergy').checked;
    $('#hOther').value = (rec && rec.other_details) || '';
    $('#hConsent').checked = false; $('#hTrue').checked = false;   // consent is always a fresh tick
    $('#hMeas').checked = !!(rec && rec.consent_measurements);       // shows the current setting of the optional box
    measConfirm = false;
    $('#hErr').textContent = '';
    paintHealthLogic();
  }
  hKeys().forEach((c) => c.addEventListener('change', () => { if (c.checked) $('#hNone').checked = false; paintHealthLogic(); }));
  $('#hNone').addEventListener('change', () => { if ($('#hNone').checked) { hKeys().forEach((c) => { c.checked = false; }); paintHealthLogic(); } });
  $('#hNoAllergy').addEventListener('change', () => { if ($('#hNoAllergy').checked) $('#hAllergy').value = ''; $('#hAllergy').disabled = $('#hNoAllergy').checked; });
  $('#hAllergy').addEventListener('input', () => { if ($('#hAllergy').value.trim()) $('#hNoAllergy').checked = false; });
  $('#hMeas').addEventListener('change', () => { measConfirm = false; });
  $('#healthForm').addEventListener('input', () => { healthDirty = true; });
  $('#healthForm').addEventListener('change', () => { healthDirty = true; });
  $('#hLater').addEventListener('click', () => { healthOpen = false; healthDirty = false; go('home'); });
  $('#healthBannerBtn').addEventListener('click', () => openHealth(false));
  $('#healthForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#hErr');
    const anyTick = hKeys().some((c) => c.checked), none = $('#hNone').checked;
    const allergy = $('#hAllergy').value.trim(), noAllergy = $('#hNoAllergy').checked;
    if (!anyTick && !none) return toast(err, 'Please tick what applies to you, or tick "None of these apply to me".', true);
    if (!allergy && !noAllergy) return toast(err, 'Please tick "I have no allergies", or write what you are allergic to.', true);
    if (!$('#hConsent').checked || !$('#hTrue').checked) return toast(err, 'Please tick both boxes in the consent section to continue.', true);
    const wasOn = !!(healthRec && healthRec.consent_measurements), nowOn = $('#hMeas').checked;
    if (wasOn && !nowOn && !measConfirm) { measConfirm = true; return toast(err, 'Un-ticking the weight and body fat box will delete your saved measurements. Tap Save again to confirm, or tick the box to keep them.', true); }
    const answers = { none: none };
    hKeys().forEach((c) => { answers[c.dataset.k] = c.checked; });
    $('#hSave').disabled = true; $('#hSave').textContent = 'Saving…';
    try {
      healthRec = await DB.saveHealth({
        answers, no_allergies: noAllergy, allergies: allergy, other_details: anyTick ? $('#hOther').value.trim() : '',
        consent_health: true, consent_truthful: true, consent_version: HEALTH_VERSION, consented_at: new Date().toISOString(),
        consent_measurements: nowOn, measurements_consented_at: nowOn ? ((healthRec && healthRec.consent_measurements && healthRec.measurements_consented_at) || new Date().toISOString()) : null
      }, healthRec);
      measConfirm = false; healthDirty = false; healthOpen = false;
      paintLocks(); renderHealthProfile(); renderProfile(); renderDash();
      toast($('#hMsg'), 'Thank you. Your form is saved. Bookings, Log and Progress are unlocked.');
      const c0 = $('#healthCard'); if (c0) c0.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (x) {
      toast(err, 'Could not save. Please check your connection and try again.', true);
    }
    $('#hSave').disabled = false; $('#hSave').textContent = 'Save and continue';
  });
  function renderHealthProfile() {
    const done = healthOk();
    const unknown = healthRec === undefined;
    paintLocks();
    const showForm = !unknown && (!done || healthOpen);
    $('#hBody').style.display = showForm ? 'block' : 'none';
    $('#hLockNote').style.display = (!unknown && !done) ? 'block' : 'none';
    if (showForm && !healthDirty) renderHealth();
    if (unknown) { $('#hStatus').textContent = 'Could not check right now. Please try again later.'; $('#hEdit').style.display = 'none'; $('#hWithdraw').style.display = 'none'; }
    else {
      $('#hStatus').textContent = done
        ? 'Completed on ' + new Date(healthRec.consented_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) + '. We ask again once a year.'
        : (healthRec ? 'Please update and re-confirm your form.' : 'Not done yet. It takes about 2 minutes.');
      $('#hEdit').style.display = done ? '' : 'none';
      $('#hEdit').textContent = showForm ? 'Close the form' : 'View or update my answers';
      $('#hWithdraw').style.display = healthRec ? '' : 'none';
      $('#hWithdraw').textContent = 'Withdraw consent and delete my answers'; $('#hWithdraw').dataset.armed = '';
    }
    // weight and body fat switch (separate consent)
    const mOn = !!(healthRec && healthRec.consent_measurements);
    const sw = $('#mSwitch');
    sw.setAttribute('aria-checked', mOn ? 'true' : 'false');
    sw.disabled = unknown || !healthRec;
    $('#mStatus').textContent = unknown ? ''
      : !healthRec ? 'Locked until the form above is complete.'
      : mOn ? 'On. You consented to MY GYM London keeping the weight and body fat you log. Switch off to delete them.'
      : 'Off. Switch on to consent to MY GYM London keeping the weight and body fat you log, so you can track your progress.';
  }
  $('#hEdit').addEventListener('click', () => {
    if ($('#hBody').style.display === 'block' && healthOk()) { healthOpen = false; healthDirty = false; renderHealthProfile(); return; }
    healthOpen = true; healthDirty = false; renderHealthProfile();
  });
  $('#mSwitch').addEventListener('click', async () => {
    const sw = $('#mSwitch');
    if (sw.disabled || !healthRec) return;
    const on = sw.getAttribute('aria-checked') === 'true';
    if (!on) {
      sw.disabled = true; sw.setAttribute('aria-checked', 'true'); $('#mStatus').textContent = 'Saving…';
      try {
        await DB.turnOnMeasurements(HEALTH_VERSION);
        healthRec = Object.assign({}, healthRec, { consent_measurements: true, measurements_consented_at: new Date().toISOString() });
        renderHealthProfile(); renderProfile(); renderDash();
        toast($('#hMsg'), 'Weight and body fat tracking is on. You will find it in the Log tab.');
      } catch (x) { toast($('#hMsg'), 'Could not switch it on right now. Please try again.', true); sw.setAttribute('aria-checked', 'false'); sw.disabled = false; renderHealthProfile(); }
      return;
    }
    if (sw.dataset.armed !== '1') {
      sw.dataset.armed = '1';
      $('#mStatus').textContent = 'Tap the switch again to turn it off and DELETE your saved weight and body fat.';
      setTimeout(() => { if (sw.dataset.armed === '1') { sw.dataset.armed = ''; renderHealthProfile(); } }, 6000);
      return;
    }
    sw.dataset.armed = ''; sw.disabled = true; sw.setAttribute('aria-checked', 'false'); $('#mStatus').textContent = 'Deleting your measurements…';
    try {
      await DB.turnOffMeasurements(HEALTH_VERSION);
      healthRec = Object.assign({}, healthRec, { consent_measurements: false, measurements_consented_at: null });
      profile = Object.assign(profile || {}, { weight_kg: null });
      renderHealthProfile(); renderProfile(); renderDash();
      toast($('#hMsg'), 'Tracking is off and your saved weight and body fat records have been deleted.');
    } catch (x) { toast($('#hMsg'), 'Could not do that right now. Please try again or email us.', true); renderHealthProfile(); }
  });
  $('#hWithdraw').addEventListener('click', async () => {
    const b = $('#hWithdraw');
    if (b.dataset.armed !== '1') {
      b.dataset.armed = '1'; b.textContent = 'Tap again to confirm: delete my answers';
      setTimeout(() => { if (b.dataset.armed === '1') { b.dataset.armed = ''; b.textContent = 'Withdraw consent and delete my answers'; } }, 6000);
      return;
    }
    b.disabled = true; b.textContent = 'Deleting…';
    try {
      await DB.withdrawHealth(HEALTH_VERSION);
      healthRec = null; healthOpen = false; healthDirty = false; profile = Object.assign(profile || {}, { weight_kg: null }); paintLocks(); renderHealthProfile(); renderProfile(); renderDash();
      toast($('#hMsg'), 'Done. Your health answers have been deleted. You will need to fill the form again before booking.');
    } catch (x) { toast($('#hMsg'), 'Could not delete right now. Please try again or email us.', true); }
    b.disabled = false;
  });

  /* ---------- class reminders (push, one hour before a booking) ---------- */
  const VAPID = (window.MYGYM_CONFIG || {}).VAPID_PUBLIC_KEY || '';
  const pushOk = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && !!VAPID;
  const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const b64ToBytes = (b64) => {
    const pad = '='.repeat((4 - (b64.length % 4)) % 4);
    const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(raw, (c) => c.charCodeAt(0));
  };
  async function currentSub() {
    try { const reg = await navigator.serviceWorker.ready; return await reg.pushManager.getSubscription(); } catch (e) { return null; }
  }
  function paintReminders(on, note, disabled) {
    const sw = $('#remSwitch');
    sw.setAttribute('aria-checked', on ? 'true' : 'false');
    sw.disabled = !!disabled;
    $('#remNote').textContent = note || '';
  }
  async function renderReminders() {
    if (!DB.isLive() || !pushOk()) { paintReminders(false, DB.isLive() ? 'This phone or browser cannot show reminders.' : 'Reminders work in the live app.', true); return; }
    if (isIOS && !standalone()) { paintReminders(false, 'On iPhone, add MY GYM to your Home Screen first (Share → Add to Home Screen), then open the app from there to turn reminders on.', true); return; }
    if (Notification.permission === 'denied') { paintReminders(false, 'Notifications are blocked for this app. Allow them in your phone settings, then come back.', true); return; }
    const sub = await currentSub();
    paintReminders(!!sub && Notification.permission === 'granted', sub ? 'On for this phone. You will get a reminder one hour before each booking.' : '');
  }
  async function turnOnReminders() {
    paintReminders(false, 'Asking for permission…', true);
    try {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') { await renderReminders(); return; }
      const reg = await navigator.serviceWorker.ready;
      let sub = await reg.pushManager.getSubscription();
      if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(VAPID) });
      await DB.savePushSub(sub.toJSON());
    } catch (e) {
      paintReminders(false, 'Could not turn reminders on. Please try again.', false);
      return;
    }
    await renderReminders();
  }
  async function turnOffReminders(quiet) {
    try {
      if (!pushOk()) return;
      const sub = await currentSub();
      if (sub) { const ep = sub.endpoint; await DB.deletePushSub(ep).catch(() => {}); await sub.unsubscribe().catch(() => {}); }
    } catch (e) {}
    if (!quiet) await renderReminders();
  }
  $('#remSwitch').addEventListener('click', async () => {
    if ($('#remSwitch').getAttribute('aria-checked') === 'true') { paintReminders(false, 'Turning off…', true); await turnOffReminders(false); }
    else await turnOnReminders();
  });
  window.addEventListener('hashchange', () => {
    const h = location.hash.slice(1);
    if (authed && h && document.getElementById(h) && document.getElementById(h).classList.contains('view')) go(h);
  });

  /* a new account that confirmed its email: record the news-and-offers choice made on the sign-up screen (ticked by default) */
  async function applyNewsPref() {
    let v = null; try { v = localStorage.getItem('mygym_news_pref'); } catch (_e) { v = null; }
    if (v === null) return;
    try { if (v === '1') await DB.setMarketing(true, 'app-signup'); localStorage.removeItem('mygym_news_pref'); } catch (_e) { /* tried again next time */ }
  }
  /* class reminders: a phone cannot be switched on silently (it must ask permission), so Home offers a one-tap "Turn on" until they choose */
  async function renderRemPrompt() {
    const box = $('#remPrompt'); if (!box) return;
    box.hidden = true; box.textContent = '';
    try {
      if (!authed || !DB.isLive() || !pushOk() || (isIOS && !standalone()) || Notification.permission !== 'default') return;
      if (await currentSub()) return;
      const t = Number(localStorage.getItem('mygym_rem_later') || 0); if (t && Date.now() - t < 14 * 864e5) return;
    } catch (_e) { return; }
    box.hidden = false;
    box.appendChild(el('b', '', 'Get a reminder before your class'));
    box.appendChild(el('p', 'sub', 'We send one notification an hour before each booking, so you never miss a session. Recommended.'));
    const row = el('div', ''); row.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap';
    const on = el('button', 'btn-small', 'Turn on reminders'); on.type = 'button';
    const later = el('button', 'btn-small ghost', 'Not now'); later.type = 'button';
    on.addEventListener('click', async () => { on.disabled = true; await turnOnReminders(); renderRemPrompt(); });
    later.addEventListener('click', () => { try { localStorage.setItem('mygym_rem_later', String(Date.now())); } catch (_e) { /* private window */ } box.hidden = true; });
    row.append(on, later); box.appendChild(row);
  }

  /* Classes: a class membership books freely; everyone else spends one class credit (only once the staff switch is on).
     Ask before spending it, and explain clearly when there is nothing to spend. The database enforces the same rule. */
  async function classAccessOk(c) {
    try {
      const f = await ensureFeatures();
      if (c && c.name !== 'Kids Gym') {
        const fe = await DB.freeEligible();
        if (fe && fe.eligible) {
          if (window.confirm('Your first sessions are free! Request your free class on our website now? We confirm your place by email.')) window.open(CLASSES_URL, '_blank', 'noopener');
          return false;
        }
      }
      if (!f.class_plan_check || f.class_plan || (c && c.name === 'Kids Gym')) return true;
      const m = await DB.getMembership().catch(() => null);
      const n = (m && m.credits) || 0;
      if (n > 0) return window.confirm('This class will use 1 of your ' + n + ' class credit' + (n === 1 ? '' : 's') + '. Continue?');
      window.alert('Classes are for members. Join a plan on our website, or use a class credit if you have one. Paid as you go? You can book on our website.');
      return false;
    } catch (_e) { return true; }   // never block on a lookup problem: the server decides
  }
  /* ---- Free sessions (2 in total, any mix of classes and gym sessions): what was asked for, what happened, and a membership suggestion ---- */
  async function renderFreeSessions(box) {
    let free = [], el0 = {};
    try { [free, el0] = await Promise.all([DB.freeRequests(), DB.freeEligible()]); } catch (_e) { return; }
    if (!free.length && !(el0 && el0.eligible)) return;
    const card = el('div', 'card'); box.appendChild(card);
    card.appendChild(el('h3', '', 'Your free sessions'));
    const left = el0 && el0.remaining != null ? el0.remaining : 2;
    card.appendChild(el('p', 'sub', left > 0 ? 'You have ' + left + ' free ' + (left === 1 ? 'session' : 'sessions') + ' left. Try any class or gym session, in any mix. Request one on our website.' : 'You have used your free sessions.'));
    const LBL = { requested: 'Requested', booked: 'Confirmed', done: 'Done', closed: 'Closed' };
    free.forEach((f) => {
      const r = el('div', ''); r.style.cssText = 'display:flex;justify-content:space-between;align-items:center;gap:10px;padding:10px 0;border-top:1px solid var(--line)';
      const t = el('div', ''); t.appendChild(el('b', '', f.what + (f.date ? ' · ' + fmtShort(f.date) : '')));
      t.appendChild(el('div', 'sub', f.state === 'requested' ? 'We will email you to confirm.' : f.state === 'booked' ? 'Your place is booked.' : f.state === 'done' ? 'Thanks for coming.' : 'This request was closed.'));
      const chip = el('span', '', LBL[f.state] || f.state); chip.style.cssText = 'padding:2px 12px;border-radius:99px;font-size:13px;font-weight:700;background:' + (f.state === 'booked' ? '#e6f5ec' : f.state === 'done' ? 'var(--line)' : '#fff6d6');
      r.append(t, chip); card.appendChild(r);
    });
    if (left > 0) { const b = el('a', 'btn-small', 'Choose a free class →'); b.href = CLASSES_URL; b.target = '_blank'; b.rel = 'noopener'; b.style.cssText = 'display:inline-block;margin-top:10px'; card.appendChild(b); }
    if (free.length) {
      let plans = []; try { plans = await DB.publicPlans(); } catch (_e) { plans = []; }
      const want = free[0].kind === 'gym' ? ['Gym Membership', 'Gym & Exercise Class Membership'] : ['Gym & Exercise Class Membership', 'Exercise Class Only Membership'];
      const pick = want.map((n) => plans.find((p) => p.name === n)).filter(Boolean);
      if (pick.length) {
        const s = el('div', 'card'); box.appendChild(s);
        s.appendChild(el('h3', '', 'Ready to join?'));
        s.appendChild(el('p', 'sub', 'Here is what we suggest after your free ' + (free[0].kind === 'gym' ? 'gym session' : 'class') + '. No joining fee, and monthly plans have no minimum term.'));
        pick.forEach((p, i) => {
          const row = el('div', ''); row.style.cssText = 'display:flex;justify-content:space-between;align-items:center;gap:10px;padding:10px 0;border-top:1px solid var(--line)';
          const t = el('div', ''); t.appendChild(el('b', '', p.name)); t.appendChild(el('div', 'sub', money(p.price) + ' ' + p.per + (i === 0 ? ' · best value' : '')));
          const a = el('a', i === 0 ? 'btn-small' : 'btn-small ghost', 'Join'); a.href = MEMBERSHIPS_URL; a.target = '_blank'; a.rel = 'noopener';
          row.append(t, a); s.appendChild(row);
        });
      }
    }
  }

  /* ---- Member photo: ideally a clear picture of the face, so the team can recognise people at the gym. Shrunk here to a 600 pixel square. ---- */
  const CAMERA_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h3l1.5-2h7L17 8h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13" r="3.5"/></svg>';
  function preparePhoto(file) {
    return new Promise((resolve, reject) => {
      if (!file || !/^image\//.test(file.type || '')) return reject(new Error('Please choose a picture.'));
      const fr = new FileReader();
      fr.onload = () => {
        const img = new Image();
        img.onload = () => {
          try {
            const s = Math.min(img.naturalWidth, img.naturalHeight), out = Math.min(600, s), c = document.createElement('canvas'); c.width = c.height = out;
            c.getContext('2d').drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, out, out);
            c.toBlob((b) => b ? resolve(b) : reject(new Error('We could not read that picture. Please try another.')), 'image/jpeg', 0.82);
          } catch (_e) { reject(new Error('We could not read that picture. Please try another.')); }
        };
        img.onerror = () => reject(new Error('We could not read that picture. Please try another one (JPEG or PNG).'));
        img.src = fr.result;
      };
      fr.onerror = () => reject(new Error('We could not read that picture.'));
      fr.readAsDataURL(file);
    });
  }
  function photoInputs(onFile) {
    const mk = (cap) => { const i = document.createElement('input'); i.type = 'file'; i.accept = 'image/*'; i.hidden = true; if (cap) i.setAttribute('capture', 'user'); i.addEventListener('change', () => { const f = i.files && i.files[0]; i.value = ''; if (f) onFile(f); }); return i; };
    return { cam: mk(true), gal: mk(false) };
  }
  function avatarEl(src) { const a0 = el('div', 'pavatar' + (src ? ' has' : '')); if (src) { const i = document.createElement('img'); i.alt = 'Your photo'; i.src = src; a0.appendChild(i); } else a0.innerHTML = CAMERA_SVG; return a0; }
  async function renderPhotoCard(box, opts) {
    if (!box) return; opts = opts || {};
    box.textContent = '';
    const has = !!(profile && profile.photo_at) || (!DB.isLive() && !!(await DB.photoDataUrl().catch(() => null)));
    if (opts.onlyMissing && has) { box.hidden = true; return; }
    box.hidden = false;
    const src = has ? await DB.photoDataUrl().catch(() => null) : null;
    const c = el('div', 'card photocard' + (has ? ' done' : '')), body = el('div', 'pbody');
    body.appendChild(el('span', 'pchip', has ? 'Photo added' : 'Please add your photo'));
    body.appendChild(el('h3', '', has ? 'Looking good' : 'Add your photo'));
    body.appendChild(el('p', 'sub', has ? 'Thank you. Our team can recognise you when you come to the gym. You can change it any time.' : 'Ideally a clear photo of your face, so we know you are a real person and can recognise you when you come to the gym. We never reject a photo, and you can change it any time.'));
    const msg = el('div', 'err', ''); const acts = el('div', 'acts');
    const pick = photoInputs((f) => {
      msg.textContent = ''; acts.querySelectorAll('button').forEach((b) => { b.disabled = true; });
      preparePhoto(f).then((blob) => DB.uploadPhoto(blob)).then(async () => { profile = Object.assign(profile || {}, { photo_at: new Date().toISOString() }); await renderPhotoCard(box, opts); if (opts.after) opts.after(); })
        .catch((e) => { acts.querySelectorAll('button').forEach((b) => { b.disabled = false; }); msg.textContent = e.message || 'Something went wrong. Please try again.'; });
    });
    const b1 = el('button', 'btn-small', has ? 'Take a new photo' : 'Take a photo'); b1.type = 'button'; b1.addEventListener('click', () => pick.cam.click());
    const b2 = el('button', 'btn-small ghost', has ? 'Choose another' : 'Choose a photo'); b2.type = 'button'; b2.addEventListener('click', () => pick.gal.click());
    acts.append(b1, b2);
    if (has) { const b3 = el('button', 'btn-small ghost', 'Remove'); b3.type = 'button'; b3.addEventListener('click', async () => { if (!window.confirm('Remove your photo?')) return; await DB.removePhoto(); profile = Object.assign(profile || {}, { photo_at: null }); await renderPhotoCard(box, opts); if (opts.after) opts.after(); }); acts.appendChild(b3); }
    body.append(acts, msg, el('p', 'sub', 'Only you and our coaches and management can see your photo. We do not use face recognition.'));
    c.append(avatarEl(src), body, pick.cam, pick.gal); box.appendChild(c);
  }
  /* sign-up: optional picker that keeps the picture until the account exists */
  let signupPhoto = null;
  function renderPhotoPicker() {
    const box = $('#photoRow'); if (!box) return; box.textContent = ''; signupPhoto = null;
    const wrap = el('div', 'ppicker'); let av = avatarEl(null); const body = el('div', 'pbody');
    body.appendChild(el('b', '', 'Add your photo'));
    body.appendChild(el('div', 'sub', 'Ideally a clear photo of your face, so we know you are a real person and can recognise you at the gym. You can change it any time.'));
    const msg = el('div', 'err', '');
    const pick = photoInputs((f) => preparePhoto(f).then((blob) => { signupPhoto = blob; const fr = new FileReader(); fr.onload = () => { const n = avatarEl(fr.result); wrap.replaceChild(n, av); av = n; }; fr.readAsDataURL(blob); msg.textContent = ''; }).catch((e) => { msg.textContent = e.message; }));
    const row = el('div', 'acts'), b1 = el('button', 'btn-small', 'Take a photo'), b2 = el('button', 'btn-small ghost', 'Choose one'); b1.type = b2.type = 'button';
    b1.addEventListener('click', () => pick.cam.click()); b2.addEventListener('click', () => pick.gal.click());
    row.append(b1, b2); body.append(row, msg); wrap.append(av, body, pick.cam, pick.gal); box.appendChild(wrap);
  }

  /* ---- Streak and milestones strip on Home: weeks in a row with at least one session ---- */
  const SESSION_MILESTONES = [10, 25, 50, 100, 250, 500];
  const STREAK_MILESTONES = [2, 4, 8, 12, 26, 52];
  async function renderStreak() {
    const box = $('#streakCard'); if (!box) return;
    let s = null; try { s = await DB.getStreak(); } catch (e) { s = null; }
    box.textContent = '';
    if (!s || !authed) { box.hidden = true; return; }
    box.hidden = false;
    const n = s.streak || 0;
    const top = el('div', 'sk1');
    if (n > 0) top.append(el('b', '', String(n)), el('span', '', n === 1 ? 'week in a row' : 'weeks in a row'));
    else top.append(el('span', '', 'Start your streak this week'));
    box.appendChild(top);
    const dots = el('div', 'dots');
    (s.weeks || []).forEach((on, i, arr) => { const d = el('i', (on ? 'on' : '') + (i === arr.length - 1 ? ' now' : '')); dots.appendChild(d); });
    box.appendChild(dots);
    box.appendChild(el('div', 'sk2', s.this_week ? 'You have trained this week. Keep it going.' : n > 0 ? 'Train this week to keep your streak alive.' : 'Book a class or log a workout to begin.'));
    const nextS = SESSION_MILESTONES.find((m) => m > (s.total || 0));
    const line = (s.total || 0) + (s.total === 1 ? ' session so far' : ' sessions so far') + (nextS ? ' · ' + (nextS - s.total) + ' to reach ' + nextS : '');
    const l2 = el('div', 'sk2', line); l2.style.marginTop = '4px'; box.appendChild(l2);
    const earned = [];
    SESSION_MILESTONES.filter((m) => m <= (s.total || 0)).forEach((m) => earned.push(m + ' sessions'));
    STREAK_MILESTONES.filter((m) => m <= (s.best || 0)).forEach((m) => earned.push(m + '-week streak'));
    if (earned.length) { const b = el('div', 'badges'); earned.forEach((t) => b.appendChild(el('span', '', t))); box.appendChild(b); }
  }

  /* ---- Privacy and data: download a copy, delete account ---- */
  document.addEventListener('click', async (e) => {
    const dl = e.target.closest && e.target.closest('#dlData'); if (!dl) return;
    const msg = $('#dlMsg'); msg.textContent = ''; dl.disabled = true;
    try {
      const data = await DB.exportData();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'mygym-my-data.json'; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    } catch (err) { msg.textContent = err.message; }
    dl.disabled = false;
  });
  document.addEventListener('input', (e) => { if (e.target && e.target.id === 'delWord') $('#delBtn').disabled = e.target.value.trim() !== 'DELETE'; });
  document.addEventListener('click', async (e) => {
    const b = e.target.closest && e.target.closest('#delBtn'); if (!b) return;
    const msg = $('#delMsg'); msg.textContent = ''; b.disabled = true; b.textContent = 'Deleting…';
    try { await DB.deleteAccount(); alert('Your account and data have been deleted.'); location.reload(); }
    catch (err) { msg.textContent = err.message; b.textContent = 'Delete everything'; b.disabled = $('#delWord').value.trim() !== 'DELETE'; }
  });

  /* ---- Account tabs: Membership | Details | Health | Settings ---- */
  function pTab(t) {
    const pv = $('#profile'); if (!pv) return;
    if (['mem', 'det', 'health', 'notif', 'priv'].indexOf(t) === -1) t = 'mem';
    pv.setAttribute('data-tab', t);
    $$('#pTabs button').forEach((b) => b.classList.toggle('sel', b.getAttribute('data-t') === t));
    try { sessionStorage.setItem('mygym_ptab', t); } catch (e) { /* private window */ }
  }
  document.addEventListener('click', (e) => { const b = e.target.closest && e.target.closest('#pTabs button'); if (b) { pTab(b.getAttribute('data-t')); window.scrollTo({ top: 0 }); b.scrollIntoView({ inline: 'center', block: 'nearest' }); } });
  pTab('mem');

  /* ---- Membership hub (Account → Membership): card, usage, billing, manage plan ---- */
  const fmtD = (d) => d ? new Date(String(d).slice(0, 10) + 'T12:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
  const isoPlus = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
  let memSent = '';   // one-time confirmation shown after a request is sent
  const money = (a) => '£' + Number(a).toFixed(a % 1 ? 2 : 0);
  /* the visual membership card: used in the hub and, smaller, on Home */
  function memCardVisual(m) {
    const p = m.plan; const st = p.status === 'paused' ? 'Paused' : p.cancelling ? 'Ending' : 'Active';
    const per = { MONTH: 'every month', WEEK: 'every week', YEAR: 'every year' }[p.unit] || '';
    const c = el('div', 'mcard');
    const top = el('div', 'mt'); top.append(el('span', '', 'MY GYM London'), el('span', 'chip2', st)); c.appendChild(top);
    c.appendChild(el('div', 'mn', p.name));
    if (p.amount) c.appendChild(el('div', 'mp', money(p.amount) + ' ' + per));
    const bt = el('div', 'mb');
    const l = el('div', ''); l.append(el('span', '', 'Member'), el('b', '', (profile && profile.full_name) || ''));
    const r = el('div', ''); r.style.textAlign = 'right'; r.append(el('span', '', 'Member since'), el('b', '', fmtD(m.member_since || p.started)));
    bt.append(l, r); c.appendChild(bt);
    const q = m.request;                   // the latest request, so the member always sees where it stands
    if (q && (q.status === 'received' || ((q.status === 'done' || q.status === 'declined') && q.resolved_at && Date.now() - new Date(q.resolved_at).getTime() < 14 * 864e5))) {
      const what = { pause: 'Pause', cancel: 'Cancellation', change: 'Plan change' }[q.type] || 'Request';
      const state = q.status === 'received' ? 'received' : q.status === 'done' ? 'confirmed' : 'declined';
      const booked = state === 'received' && /^Cancelled by the member with less than/.test(q.reason || '');   // cancelled by the member on the website: nothing waits for us
      const s = el('div', 'mreq ' + state); s.append(el('span', '', booked ? what : what + ' request'), el('b', '', booked ? 'Booked' : state.charAt(0).toUpperCase() + state.slice(1))); c.appendChild(s);
    }
    return c;
  }
  async function renderMembership() {
    const box = $('#memCard'); if (!box) return;
    let m = null; try { m = await DB.getMembership(); } catch (e) { m = null; }
    box.textContent = '';
    if (!m) { box.hidden = true; return; }
    box.hidden = false;
    const p = m.plan;
    if (!p && !m.request && !m.credits) {
      const card = el('div', 'card'); box.appendChild(card);
      card.appendChild(el('h3', '', 'My membership'));
      card.appendChild(el('p', 'sub', 'Your account is ready. You do not have a membership yet. Members book classes and gym slots here. You can also pay as you go for a single class on our website.'));
      const a1 = el('a', 'btn-small', 'See memberships →'); a1.href = MEMBERSHIPS_URL; a1.target = '_blank'; a1.rel = 'noopener'; card.appendChild(a1);
      const a2 = el('a', 'btn-small', 'Pay as you go →'); a2.href = CLASSES_URL; a2.target = '_blank'; a2.rel = 'noopener'; a2.style.marginLeft = '8px'; card.appendChild(a2);
      /* paid with another email? staff check it and link it by hand */
      const hc = el('div', ''); hc.style.cssText = 'margin-top:16px;padding-top:14px;border-top:1px solid var(--line)'; card.appendChild(hc);
      hc.appendChild(el('b', '', 'Paid but cannot see your plan?'));
      hc.appendChild(el('div', 'sub', 'We match your plan by email. If you used a different email at checkout, tell us which one and we will check and link it.'));
      const ho = el('button', 'btn-small ghost', 'Tell us the email I paid with'); ho.type = 'button'; ho.style.marginTop = '8px'; hc.appendChild(ho);
      const hf = el('div', ''); hf.hidden = true; hf.style.marginTop = '10px'; hc.appendChild(hf);
      const hOther = el('input', ''); hOther.type = 'email'; hOther.placeholder = 'The email you used at checkout'; hOther.autocomplete = 'email';
      const hMsg = el('textarea', ''); hMsg.rows = 2; hMsg.maxLength = 500; hMsg.placeholder = 'Anything that helps us find it (optional)';
      const hErr = el('div', 'err', ''); const hSend = el('button', 'cta', 'Send to the gym');
      [['Email used at checkout', hOther], ['', hMsg]].forEach(([l, n]) => { const f = el('div', 'field'); if (l) f.appendChild(el('label', '', l)); f.appendChild(n); hf.appendChild(f); });
      hf.append(hErr, hSend);
      ho.addEventListener('click', () => { hf.hidden = !hf.hidden; });
      hSend.addEventListener('click', async () => {
        hSend.disabled = true; hErr.textContent = '';
        try { await DB.requestPlanHelp(hOther.value.trim(), hMsg.value); hf.textContent = ''; hf.appendChild(el('div', 'ok2', 'Thank you. We will check and email you within 2 working days.')); }
        catch (e) { hErr.textContent = e.message; hSend.disabled = false; }
      });
      renderFreeSessions(box);
      return;
    }
    if (p) box.appendChild(memCardVisual(m));
    const u = m.usage || {};
    const classPlan = !!(p && /class/i.test(p.name || '') && !/payg|pay as you go/i.test(p.name || ''));   // classes are included: credits are only for pay as you go
    const showCredits = !classPlan && m.credits > 0;
    if (p) {
      const st = el('div', 'stats'); st.style.marginTop = '12px';
      [[u.month || 0, 'visits this month'], [u.d30 || 0, 'last 30 days']].concat(showCredits ? [[m.credits, m.credits === 1 ? 'class credit' : 'class credits']] : []).forEach(([n, t]) => { const s = el('div', 'stat'); s.append(el('b', '', String(n)), el('small', '', t)); st.appendChild(s); });
      box.appendChild(st);
    }
    const card = el('div', 'card'); box.appendChild(card);
    if (p) {
      if (p.payment_failed) { const w = el('div', 'err', 'Your last payment did not go through. We try again 5 days after the failed attempt. To avoid your membership being suspended, update your card with the button below.'); w.style.marginBottom = '10px'; card.appendChild(w); }
      const rows = el('div', 'mrows'); card.appendChild(rows);
      const add = (k, v) => { const r = el('div', 'mrow'); r.append(el('span', '', k), el('b', '', v)); rows.appendChild(r); };
      if (p.next_payment && p.status === 'active' && !p.cancelling) add('Next payment', fmtD(p.next_payment) + (p.amount ? ' · ' + money(p.amount) : ''));
      if (p.ends && (p.cancelling || p.status !== 'active')) add(p.cancelling ? 'Ends' : 'Until', fmtD(p.ends));
      add('You can book', p.type === 'gym_classes' ? 'Classes and gym slots' : p.type === 'classes' ? 'Classes' : p.type === 'gym' ? 'Gym slots' : 'See your plan');
      if (u.next) add('Next booking', fmtShort(u.next.date) + ' · ' + (u.next.time || '').slice(0, 5) + ' ' + (u.next.name || ''));
      if (u.last_visit) add('Last visit', fmtShort(u.last_visit));
      const upd = el('a', 'btn-small', 'Update my card or see receipts →'); upd.href = CARD_URL; upd.target = '_blank'; upd.rel = 'noopener'; upd.style.cssText = 'display:inline-block;margin-top:12px'; card.appendChild(upd);
    }
    if (showCredits) { const c = el('div', '', '🎟️ ' + m.credits + (m.credits === 1 ? ' class credit' : ' class credits') + ' available. ' + (feat && feat.class_plan_check ? 'A credit is used automatically when you book a class.' : 'Ask us at the gym to use it.')); c.style.cssText = 'margin-top:12px;background:#e6f5ec;border-radius:12px;padding:10px 12px;font-size:14px'; card.appendChild(c); }
    const q = m.request;
    const lblOf = { pause: 'Pause', cancel: 'Cancellation', change: 'Plan change' };
    const noticeText = 'Monthly plans have no minimum term. To cancel, give us at least 1 week’s notice before your next billing date. Nothing changes until we confirm it by email.';
    if (memSent) { card.appendChild(el('div', 'ok2', memSent)); memSent = ''; }
    if (q && q.status === 'received' && /^Cancelled by the member with less than/.test(q.reason || '')) {
      const b = el('div', ''); b.style.cssText = 'margin-top:12px;border:2px solid var(--acc);border-radius:14px;padding:12px';
      b.append(el('b', '', 'Your cancellation is booked'), el('div', 'sub', 'One more payment is taken on ' + fmtD(q.from_date) + ', then your membership ends after that month. You don’t need to do anything.'));
      const k = el('button', 'btn-small', 'Keep my membership instead'); k.style.marginTop = '8px';
      k.addEventListener('click', async () => { k.disabled = true; try { await DB.withdrawRequest(q.id); memSent = 'Your cancellation was removed. Your membership carries on as normal.'; } catch (e) { k.textContent = e.message; } renderMembership(); });
      b.appendChild(k); card.appendChild(b);
    } else if (q && q.status === 'received') {
      const b = el('div', ''); b.style.cssText = 'margin-top:12px;border:2px solid var(--acc);border-radius:14px;padding:12px';
      const what = q.type === 'change' && q.target ? 'Change plan to ' + q.target : (lblOf[q.type] || q.type);
      b.append(el('b', '', 'Your request: ' + what + ' from ' + fmtD(q.from_date)), el('div', 'sub', 'Received. We reply within 2 working days and nothing changes until we confirm.'));
      const w = el('button', 'btn-small', 'Withdraw this request'); w.style.marginTop = '8px';
      w.addEventListener('click', async () => { w.disabled = true; try { await DB.withdrawRequest(q.id); } catch (e) { w.textContent = e.message; } renderMembership(); });
      b.appendChild(w); card.appendChild(b);
      card.appendChild(el('div', 'notice1', noticeText));
    } else if (p) {
      if (q && (q.status === 'done' || q.status === 'declined') && q.resolved_at && Date.now() - new Date(q.resolved_at).getTime() < 14 * 864e5) {
        const good = q.status === 'done';
        const d = el('div', 'mstat ' + (good ? 'good' : 'bad'));
        d.append(el('b', '', (lblOf[q.type] || q.type) + (good ? ' confirmed' : ' could not be done')), el('span', '', good ? 'Confirmed on ' + fmtD(q.resolved_at) + '.' : 'We could not do this one on ' + fmtD(q.resolved_at) + '.' + (q.note ? ' ' + q.note : ' We will be in touch.')));
        card.appendChild(d);
      }
      card.appendChild(el('b', '', 'Manage my plan')).style.cssText = 'display:block;margin-top:16px';
      card.appendChild(el('div', 'notice1', noticeText));
      const grid = el('div', 'mgrid'); card.appendChild(grid);
      const panel = el('div', ''); panel.style.marginTop = '12px'; card.appendChild(panel);
      const dateInput = () => { const d = el('input', ''); d.type = 'date'; d.min = isoPlus(0); d.max = isoPlus(90); d.value = p.next_payment || isoPlus(7); return d; };
      const whySel = () => { const w = el('select', ''); ['', 'Moving away', 'Cost', 'Injury or health', 'Not enough time', 'Not what I expected', 'Other'].forEach((t) => { const o = el('option', '', t || 'Mind telling us why? (optional)'); o.value = t; w.appendChild(o); }); return w; };
      const field = (l, n) => { const f = el('div', 'field'); if (l) f.appendChild(el('label', '', l)); f.appendChild(n); return f; };
      /* sends the request, then shows a clear confirmation */
      const submit = async (btn, errBox, type, date, why, msg, target, doneText) => {
        btn.disabled = true; errBox.textContent = '';
        try { await DB.requestChange(type, date, why, msg, target); memSent = doneText; renderMembership(); }
        catch (e) { errBox.textContent = e.message; btn.disabled = false; }
      };
      const simple = (type) => {          // pause or cancel: date, reason, message, send
        panel.textContent = '';
        const date = dateInput(), why = whySel(), msg = el('textarea', ''); msg.rows = 3; msg.maxLength = 600; msg.placeholder = 'Anything else? (optional)';
        const err = el('div', 'err', ''); const send = el('button', 'cta', type === 'cancel' ? 'Send cancellation request' : 'Send pause request');
        panel.append(el('b', '', type === 'cancel' ? 'Cancel my membership' : 'Pause my membership'), field('From which date?', date), field('', why), field('', msg),
          el('div', 'sub', type === 'cancel' ? 'This is a request. Your membership carries on as normal until we confirm it by email. Please give at least 1 week’s notice before your next billing date.' : 'This is a request. Your membership carries on as normal until we confirm it by email.'), err, send);
        send.addEventListener('click', () => submit(send, err, type, date.value, why.value, msg.value, null,
          type === 'cancel' ? '✅ Cancellation request received. We will email you within 2 working days to confirm. Until then your membership carries on as normal.' : '✅ Pause request received. We will email you within 2 working days to confirm. Until then your membership carries on as normal.'));
      };
      /* Change plan: your plan beside the others, with a button on each */
      const changeScreen = async () => {
        panel.textContent = ''; panel.appendChild(el('div', 'sub', 'Loading plans…'));
        let opts = []; try { opts = await DB.planOptions(); } catch (e) { opts = []; }
        panel.textContent = '';
        if (!opts.length) { panel.appendChild(el('div', 'err', 'We could not load the plans. Please try again, or email info@mygymlondon.co.uk.')); return; }
        panel.appendChild(el('b', '', 'Change my plan'));
        panel.appendChild(el('div', 'sub', 'Your plan is on the left. Choose a plan and we will confirm the change by email.'));
        const cmp = el('div', 'cmp'); panel.appendChild(cmp);
        const same = (n) => String(n).toLowerCase() === String(p.name).toLowerCase();
        const cur = opts.find((o) => same(o.name)) || { name: p.name, price: p.amount, per: ({ MONTH: 'every month', WEEK: 'every week', YEAR: 'every year' }[p.unit] || ''), includes: [] };
        const mk = (o, isCur) => {
          const c = el('div', 'pc' + (isCur ? ' cur' : ''));
          if (isCur) c.appendChild(el('span', 'pcflag', 'Your plan'));
          c.appendChild(el('div', 'pcn', o.name));
          const pr = el('div', 'pcp'); pr.append(el('b', '', money(o.price)), el('span', '', ' ' + o.per)); c.appendChild(pr);
          const ul = el('ul', ''); (o.includes || []).forEach((x) => ul.appendChild(el('li', '', x))); c.appendChild(ul);
          if (!isCur) {
            const up = Number(o.price) > Number(cur.price) && String(o.per) === String(cur.per);
            const bt = el('button', 'btn-small pcb', up ? 'Upgrade to this' : 'Switch to this'); bt.type = 'button';
            bt.addEventListener('click', () => confirmChange(o)); c.appendChild(bt);
          }
          return c;
        };
        cmp.appendChild(mk(cur, true));
        opts.filter((o) => !same(o.name)).forEach((o) => cmp.appendChild(mk(o, false)));
      };
      const confirmChange = (o) => {
        panel.textContent = '';
        const date = dateInput(), msg = el('textarea', ''); msg.rows = 3; msg.maxLength = 600; msg.placeholder = 'Anything else? (optional)';
        const err = el('div', 'err', ''); const send = el('button', 'cta', 'Send request'); const back = el('button', 'btn-small ghost', '‹ Back to plans'); back.type = 'button';
        back.addEventListener('click', changeScreen);
        panel.append(back, el('b', '', 'Change to ' + o.name), el('div', 'sub', money(o.price) + ' ' + o.per), field('From which date?', date), field('', msg),
          el('div', 'sub', 'This is a request. Nothing changes until we confirm it by email, and your current plan carries on until then.'), err, send);
        send.addEventListener('click', () => submit(send, err, 'change', date.value, null, msg.value, o.name,
          '✅ Plan change request received (' + o.name + '). We will email you within 2 working days to confirm. Until then your current plan carries on as normal.'));
      };
      [['pause', 'Pause', () => simple('pause')], ['change', 'Change plan', changeScreen], ['cancel', 'Cancel', () => simple('cancel')]].forEach(([v, t, fnc]) => {
        const b = el('button', '', t); b.type = 'button';
        b.addEventListener('click', () => { Array.from(card.querySelectorAll('.mgrid button')).forEach((x) => x.classList.toggle('sel', x === b)); fnc(); panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); });
        grid.appendChild(b);
      });
    }
  }
  /* Bring a friend: a personal link that gives a friend a free class (shown once the friend link is switched on) */
  async function renderFriend() {
    const box = $('#friendCard'); if (!box) return;
    const f = await ensureFeatures();
    box.textContent = '';
    if (!f || !f.friend_pass || !f.referral_code) { box.hidden = true; return; }
    box.hidden = false;
    const link = 'https://www.mygymlondon.co.uk/?ref=' + encodeURIComponent(f.referral_code) + '#free-class';
    const card = el('div', 'card');
    card.appendChild(el('h3', '', 'Bring a friend'));
    card.appendChild(el('p', 'sub', 'Send your friend this link. They get a free class, and when they join you get 100% off your next month.'));
    const row = el('div', ''); row.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap';
    const share = el('button', 'btn-small', 'Share the link');
    const copy = el('button', 'btn-small ghost', 'Copy link');
    const msg = 'Come and try MY GYM London with me. Your first class is free: ' + link;
    share.addEventListener('click', async () => {
      if (navigator.share) { try { await navigator.share({ title: 'MY GYM London', text: msg }); return; } catch (e) { if (e && e.name === 'AbortError') return; } }
      window.open('https://wa.me/?text=' + encodeURIComponent(msg), '_blank', 'noopener');
    });
    copy.addEventListener('click', async () => { try { await navigator.clipboard.writeText(link); copy.textContent = 'Copied'; } catch (e) { copy.textContent = link; } });
    row.append(share, copy); card.appendChild(row);
    box.appendChild(card);
  }
  async function renderProfile() {
    renderFriend();
    renderPhotoCard($('#photoCard'), {});
    renderReminders();
    renderMembership();
    renderHealthProfile();
    if (!profile) profile = (await DB.getProfile().catch(() => null)) || {};
    $('#pName').value = profile.full_name || '';
    $('#pPhone').value = profile.phone || '';
    $('#pDob').value = profile.birthdate || '';
    $('#pWeight').value = measBlocked() ? '' : (profile.weight_kg || '');
    $('#pWeight').disabled = measBlocked();
    $('#pWeight').placeholder = measBlocked() ? 'Tracking is off' : '72.5';
    $('#pGoal').value = profile.goal || '';
    $('#pEmail').textContent = (me && me.email) || '';
    $('#pNews').checked = await DB.getMarketing().catch(() => false);
  }
  $('#pNews').addEventListener('change', async () => {
    const box = $('#pNews'), want = box.checked; box.disabled = true;
    try { const now = await DB.setMarketing(want, 'app-profile'); box.checked = now; toast($('#pNewsMsg'), now ? '✅ You will get news and offers.' : '✅ Switched off. You will still get booking emails.'); }
    catch (e) { box.checked = !want; toast($('#pNewsMsg'), (e && e.message) || 'Could not save', true); }
    box.disabled = false;
  });
  $('#pSave').addEventListener('click', async () => {
    const patch = {
      full_name: $('#pName').value.trim(),
      phone: $('#pPhone').value.trim(),
      birthdate: $('#pDob').value || null,
      goal: $('#pGoal').value
    };
    if (!measBlocked()) patch.weight_kg = parseFloat($('#pWeight').value) || null;
    $('#pSave').disabled = true; $('#pSave').textContent = 'Saving…';
    try {
      await DB.saveProfile(patch);
      profile = Object.assign(profile || {}, patch);
      toast($('#pMsg'), '✅ Saved!'); renderDash();
    } catch (e) { toast($('#pMsg'), (e && e.message) || 'Could not save', true); }
    $('#pSave').disabled = false; $('#pSave').textContent = 'Save profile';
  });

  /* ---------- install prompt ---------- */
  let deferredPrompt = null;
  const installBtn = $('#installBtn');
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredPrompt = e; installBtn.style.display = 'block'; });
  installBtn.addEventListener('click', () => {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    deferredPrompt.userChoice.then(() => { deferredPrompt = null; installBtn.style.display = 'none'; });
  });

  /* ---------- offline ---------- */
  const tag = $('#offlineTag');
  function net() { tag.style.display = navigator.onLine ? 'none' : 'block'; }
  window.addEventListener('online', net); window.addEventListener('offline', net); net();

  /* ---------- boot ---------- */
  (async function boot() {
    setNav();
    let blocked = false;
    try {
      me = await DB.getUser();
      if (me && !/type=recovery/.test(location.hash)) blocked = await websiteOnly();
      if (me) {
        authed = true;
        profile = await DB.getProfile().catch(() => null);
        classes = await DB.getClasses().catch(() => []);
        healthRec = await DB.getHealth().catch(() => undefined);
        paintLocks();
        setNav();
      }
    } catch (e) {}
    const h = location.hash.slice(1);
    const map = { book: 'timetable', join: 'home', about: 'home', contact: 'library', templates: 'library' };
    if (blocked) return;
    if (/type=recovery/.test(h)) go('resetpw');
    else if (h && document.getElementById(h)) go(h);
    else if (h && map[h]) go(map[h]);
    else if (authed && healthRec !== undefined && !healthOk() && pushHealthOnce()) openHealth(false);
    else go('home');
  })();

  /* ---------- service worker ---------- */
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(function () {});
})();
