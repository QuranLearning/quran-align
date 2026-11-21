// First page: choose reciter + recitation type, test streaming, log in, go to the review page.
(async function () {
  const { $, el, toast } = U;
  const C = window.APP_CONFIG;
  let recs = [], member = null;
  const player = new U.Player();

  if (DB.mock) $('#foot').textContent = 'وضع الاختبار (بيانات تجريبية محلية — ?mock=1). كلمة السر: 123456';
  else if (/YOUR-PROJECT-REF/.test(C.SUPABASE_URL)) {
    $('#foot').innerHTML = '<b>لم يُضبط الاتصال بعد:</b> ضع رابط المشروع والمفتاح العام في js/config.js';
  }

  // ---------- reciters
  try { recs = await DB.listRecitations(); } catch (e) { toast(e.message, 'err'); }
  const reciters = [...new Map(recs.map(r => [r.reciter_ar, r])).keys()];
  const saved = localStorage.getItem('qwa_rec');
  const savedRec = recs.find(r => r.id === saved) || recs[0];
  $('#reciter').append(...reciters.map(n => el('option', { value: n }, n)));
  if (savedRec) $('#reciter').value = savedRec.reciter_ar;
  function fillStyles(prefer) {
    const list = recs.filter(r => r.reciter_ar === $('#reciter').value);
    $('#style').replaceChildren(...list.map(r => el('option', { value: r.id }, U.styleLabel(r.style))));
    if (prefer && list.some(r => r.id === prefer)) $('#style').value = prefer;
    showInfo();
  }
  function current() { return recs.find(r => r.id === $('#style').value); }
  function showInfo() {
    const r = current(); if (!r) return;
    localStorage.setItem('qwa_rec', r.id);
    $('#testRes').textContent = '';
    $('#recInfo').replaceChildren(
      el('span', { class: 'badge ' + (r.source === 'own' ? 'ok' : '') }, r.source === 'own' ? 'نسخة المشروع (توقيتات موجودة)' : 'بث من EveryAyah (بدون توقيتات بعد)'),
      el('span', { class: 'muted' }, ' ' + (r.reciter_en || '') + ' · ' + r.id));
  }
  $('#reciter').addEventListener('change', () => fillStyles());
  $('#style').addEventListener('change', showInfo);
  fillStyles(savedRec && savedRec.id);

  // ---------- streaming test: play the verse; tell whether the waveform (CORS fetch) works
  $('#testBtn').addEventListener('click', async () => {
    const r = current(); if (!r) return;
    if (player.playing) { player.stop(); $('#testBtn').textContent = '▶ تجربة البث (آية ٧٨:١)'; return; }
    $('#testRes').textContent = 'جارٍ التحميل…';
    try {
      const t = performance.now();
      const res = await player.load(DB.audioUrl(r, C.TEST_VERSE));
      const ms = Math.round(performance.now() - t);
      $('#testRes').innerHTML = '✓ التشغيل يعمل (' + ms + ' ms) · ' +
        (res.wave ? '✓ الرسم الموجي متاح' : '<span class="warn">✗ الرسم الموجي غير متاح لهذا المصدر (CORS) — الاستماع فقط</span>');
      $('#testBtn').textContent = '■ إيقاف';
      player.play(0, null, 1, () => { $('#testBtn').textContent = '▶ تجربة البث (آية ٧٨:١)'; });
    } catch (e) {
      $('#testRes').innerHTML = '<span class="warn">✗ ' + e.message + '</span>';
    }
  });

  // ---------- login
  function showMember(m) {
    member = m;
    $('#loginForm').hidden = !!m; $('#loggedIn').hidden = !m;
    if (m) { $('#whoName').textContent = m.display_name; $('#whoRole').textContent = U.roleLabel(m.role); }
  }
  showMember(await DB.getMember());
  $('#loginForm').addEventListener('submit', async e => {
    e.preventDefault();
    $('#loginBtn').disabled = true; $('#loginMsg').textContent = 'جارٍ الدخول…';
    try {
      const m = await DB.signIn($('#user').value, $('#pass').value);
      $('#loginMsg').textContent = '';
      showMember(m); go();
    } catch (err) {
      $('#loginMsg').innerHTML = '<span class="warn">' + err.message + '</span>';
    } finally { $('#loginBtn').disabled = false; }
  });
  function go() {
    const r = current();
    if (!r) return toast('اختر القارئ أولًا', 'err');
    location.href = 'review.html?r=' + encodeURIComponent(r.id);
  }
  $('#goBtn').addEventListener('click', go);
  $('#outBtn').addEventListener('click', async () => { await DB.signOut(); showMember(null); });
})();
