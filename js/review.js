// Review page: juz → surah → verse navigation, waveform, per-word timing editor with live checks,
// re-recitations (several readings of one word), save with version check. Admin tools live in admin.js.
(async function () {
  const { $, $$, el, toast, fmt } = U;
  const S = {                         // page state
    member: null, rec: null, members: {},
    juzList: [], juz: null, prog: [],  // prog = verse_progress rows of the current juz
    sura: null, vid: null, data: null, // data = {verse, units, segments, asr}
    sel: -1,                          // index of the selected unit
    drafts: {},                       // "unitId:rec_n" -> {start, end, from, __dirty} not yet saved
    readingOf: {},                    // unitId -> rec_n being edited (default: the primary reading)
    cursor: null, audioOk: false
  };
  const player = new U.Player();
  const can = () => S.member && ['admin', 'reviewer', 'annotator'].includes(S.member.role);
  const isRev = () => S.member && ['admin', 'reviewer'].includes(S.member.role);
  const isAdmin = () => S.member && S.member.role === 'admin';
  const DONE = ['done', 'reviewed', 'approved'];

  // ---------------------------------------------------------------- boot
  S.member = await DB.getMember();
  if (!S.member) { location.href = 'index.html'; return; }
  const recs = await DB.listRecitations().catch(e => { toast(e.message, 'err'); return []; });
  const rid = new URLSearchParams(location.search).get('r') || localStorage.getItem('qwa_rec');
  S.rec = recs.find(r => r.id === rid) || recs[0];
  if (!S.rec) { toast('لا توجد قراءات في قاعدة البيانات', 'err'); return; }
  localStorage.setItem('qwa_rec', S.rec.id);
  (await DB.listMembers().catch(() => [])).forEach(m => { S.members[m.user_id] = m.display_name; });
  $('#recName').textContent = U.recLabel(S.rec) + (S.rec.source === 'own' ? '' : ' · EveryAyah');
  $('#who').textContent = S.member.display_name;
  $('#role').textContent = U.roleLabel(S.member.role);
  $('#mockTag').hidden = !DB.mock;
  $('#logout').onclick = async () => { await DB.signOut(); location.href = 'index.html'; };
  document.body.classList.toggle('readonly', !can());
  $('#exportBtn').hidden = $('#uploadBtn').hidden = !isAdmin();
  const adminCtx = () => ({ rec: S.rec, juz: S.juz, sura: S.sura, juzList: S.juzList, member: S.member,
    refresh: async () => { S.prog = await DB.juzProgress(S.rec.id, S.juz).catch(() => S.prog); renderSuras(); renderVerses(); if (S.vid) await openVerse(S.vid, true); } });
  $('#exportBtn').onclick = () => ADMIN.openExport(adminCtx());
  $('#uploadBtn').onclick = () => ADMIN.openUpload(adminCtx());

  // ---------------------------------------------------------------- waveforms
  const wave = new U.Wave($('#wave'), {
    labels: true, emptyText: '',
    duration: () => player.duration,
    onClick: (t, r) => {
      S.cursor = t;
      if (r && r.key != null) { if (r.rec_n != null) S.readingOf[S.data.units[r.key].id] = r.rec_n; select(r.key, false); }
      redraw();
    },
    onDrag: (w, t) => { draftOf(cur())[w] = t; syncInputs(); redraw(); },
    onDragEnd: () => markDirty()
  });
  const zoom = new U.Wave($('#zoom'), {
    duration: () => player.duration,
    onClick: (t) => { S.cursor = t; redraw(); },
    onDrag: (w, t) => { draftOf(cur())[w] = t; syncInputs(); redraw(); },
    onDragEnd: () => markDirty()
  });

  // ---------------------------------------------------------------- navigation (juz / surah / verse)
  S.juzList = await DB.listJuz().catch(e => { toast(e.message, 'err'); return []; });
  $('#juzbar').replaceChildren(...S.juzList.map(j => el('button', { class: 'juz', 'data-j': j.juz, onclick: () => openJuz(j.juz) }, 'الجزء ' + U.ar(j.juz))));

  async function openJuz(j, vid) {
    if (!leaveOk()) return;
    S.juz = j;
    $$('.juz').forEach(b => b.classList.toggle('on', +b.dataset.j === j));
    S.prog = await DB.juzProgress(S.rec.id, j).catch(e => { toast(e.message, 'err'); return []; });
    renderSuras();
    const first = vid && S.prog.find(p => p.vid === vid) ? vid : (S.prog[0] && S.prog[0].vid);
    if (first) await openVerse(first, false, true);
  }
  function suraStats() {
    const m = new Map();
    for (const p of S.prog) {
      const s = m.get(p.sura) || { sura: p.sura, units: 0, done: 0, approved: 0, issues: 0, asr: 0 };
      s.units += p.units; s.done += p.done; s.approved += p.approved; s.issues += p.issues || 0; s.asr += p.asr_todo || 0;
      m.set(p.sura, s);
    }
    return [...m.values()];
  }
  function renderSuras() {
    $('#suras').replaceChildren(...suraStats().map(s => {
      const pc = s.units ? Math.round(100 * s.done / s.units) : 0;
      return el('button', { class: 'sura' + (s.sura === S.sura ? ' on' : ''), 'data-s': s.sura, onclick: () => { const v = S.prog.find(p => p.sura === s.sura); v && openVerse(v.vid); } },
        el('span', { class: 'sn' }, U.ar(s.sura) + '. ' + U.suraName(s.sura),
          s.issues ? el('i', { class: 'dot bad', title: s.issues + ' تنبيه' }) : null,
          s.asr ? el('i', { class: 'dot asr', title: s.asr + ' اقتراح ASR بانتظار المراجعة' }) : null),
        el('span', { class: 'bar' }, el('i', { style: 'width:' + pc + '%' })),
        el('span', { class: 'pc' }, U.ar(pc) + '٪'));
    }));
  }
  function renderVerses() {
    const list = S.prog.filter(p => p.sura === S.sura);
    $('#verses').replaceChildren(...list.map(p => {
      const st = p.units && p.approved === p.units ? 'appr' : p.done === p.units ? 'full' : p.done ? 'part' : 'none';
      const cls = ['vbtn', st];
      if (p.issues) cls.push('iss');
      if (p.asr_todo) cls.push('asr');
      if (p.vid === S.vid) cls.push('on');
      const tip = 'منجز ' + p.done + '/' + p.units + (p.issues ? ' · تنبيهات ' + p.issues : '') + (p.asr_todo ? ' · اقتراحات ' + p.asr_todo : '');
      return el('button', { class: cls.join(' '), 'data-v': p.vid, title: tip, onclick: () => openVerse(p.vid) }, U.ar(p.aya));
    }));
    const on = $('#verses .on'); on && on.scrollIntoView({ block: 'nearest' });
  }
  function leaveOk() {
    const n = Object.values(S.drafts).filter(d => d.__dirty).length;
    return !n || confirm('توجد ' + n + ' تعديلات غير محفوظة في هذه الآية. الانتقال وتجاهلها؟');
  }
  function jumpNext(test, none) {
    const i = S.prog.findIndex(p => p.vid === S.vid);
    const n = S.prog.slice(i + 1).find(test) || S.prog.slice(0, Math.max(0, i)).find(test);
    if (n) openVerse(n.vid); else toast(none);
  }

  // ---------------------------------------------------------------- verse
  async function openVerse(vid, keepSel, skipLeave) {
    if (!keepSel && !skipLeave && vid !== S.vid && !leaveOk()) return;
    player.stop();
    const sameVerse = vid === S.vid;
    S.vid = vid; S.sura = Number(vid.slice(0, 3));
    if (!sameVerse) { S.drafts = {}; S.readingOf = {}; S.cursor = null; }
    localStorage.setItem('qwa_vid_' + S.rec.id, vid);
    history.replaceState(null, '', '#v=' + vid);
    renderSuras(); renderVerses();
    $('#vTitle').textContent = U.suraName(S.sura) + ' ' + U.ar(S.sura) + ':' + U.ar(Number(vid.slice(3)));
    try { S.data = await DB.loadVerse(S.rec.id, vid); } catch (e) { toast(e.message, 'err'); return; }
    S.data.asr.forEach(a => { if (a.rec_n == null) a.rec_n = 1; });
    if (!sameVerse || !keepSel) S.sel = -1;
    // audio
    $('#audioNote').hidden = true;
    if (!sameVerse || !S.audioOk) {
      S.audioOk = false; wave.setBuffer(null); zoom.setBuffer(null); wave.o.emptyText = 'جارٍ تحميل الصوت…'; redraw();
      try {
        const res = await player.load(DB.audioUrl(S.rec, vid));
        if (S.vid !== vid) return;
        S.audioOk = true;
        wave.setBuffer(player.buf); zoom.setBuffer(player.buf);
        wave.o.emptyText = 'الرسم الموجي غير متاح لهذا المصدر — الاستماع والتعديل بالأرقام متاحان';
        if (!res.wave) { $('#audioNote').hidden = false; $('#audioNote').textContent = 'المصدر لا يسمح بقراءة الملف (CORS): لا يوجد رسم موجي، والإيقاف عند نهاية الكلمة تقريبي.'; }
      } catch (e) {
        wave.o.emptyText = 'الصوت غير متاح';
        $('#audioNote').hidden = false;
        $('#audioNote').textContent = 'تعذّر تحميل صوت هذه الآية' + (S.rec.source === 'own' ? ' — ربما ليست ضمن الأجزاء المرفوعة حاليًا (active.json).' : '.');
      }
    }
    wave.setView(0, player.duration || 1);
    if (S.sel < 0) {
      const firstTodo = S.data.units.findIndex(u => !isDone(u));
      select(firstTodo >= 0 ? firstTodo : 0, false);
    } else select(S.sel, false);
    updateVStat();
  }
  function updateVStat() {
    const n = S.data.units.length, d = S.data.units.filter(isDone).length;
    const chk = verseChecks(), iss = chk.filter(c => c.some(x => x.count)).length;
    const todo = S.data.units.filter(asrTodo).length;
    $('#vStat').replaceChildren('منجز ' + U.ar(d) + ' من ' + U.ar(n),
      iss ? el('span', { class: 'warn' }, ' · ⚠ ' + U.ar(iss)) : '',
      todo ? el('span', { class: 'asrc' }, ' · اقتراحات ' + U.ar(todo)) : '');
    const p = S.prog.find(x => x.vid === S.vid);
    if (p) {
      p.done = d; p.approved = S.data.units.filter(u => { const s = primary(u); return s && s.status === 'approved'; }).length;
      p.issues = iss; p.asr_todo = todo;
      renderSuras(); renderVerses();
    }
  }
  const segsOf = u => S.data.segments.filter(s => s.unit_id === u.id).sort((a, b) => a.rec_n - b.rec_n);
  const primary = u => { const ss = segsOf(u); return ss.find(s => s.is_primary) || ss[0] || null; };
  const isDone = u => { const s = primary(u); return !!(s && DONE.includes(s.status) && s.start_s != null); };
  const recN = u => S.readingOf[u.id] != null ? S.readingOf[u.id] : (primary(u) ? primary(u).rec_n : 1);
  const editing = u => segsOf(u).find(s => s.rec_n === recN(u)) || null;   // null = a reading not saved yet
  const asrOf = (u, n) => S.data.asr.find(a => a.unit_id === u.id && a.rec_n === n);
  const dkey = u => u.id + ':' + recN(u);
  const cur = () => S.data && S.data.units[S.sel];
  // the word still has an ASR suggestion to review: it is not done and has one, or ASR suggests a re-reading
  // (rec_n > 1) that the word does not have yet (2026-12-21)
  const asrTodo = u => S.data.asr.some(a => a.unit_id === u.id &&
    (a.rec_n > 1 ? !segsOf(u).some(x => x.rec_n === a.rec_n) : !isDone(u)));

  // effective times of the primary reading of unit i (an unsaved draft of that reading counts)
  function eff(i) {
    const u = S.data.units[i]; if (!u) return null;
    const p = primary(u), n = p ? p.rec_n : 1, d = S.drafts[u.id + ':' + n];
    if (d && (d.__dirty || !p)) return d.__dirty ? { start: d.start, end: d.end } : null;
    return p && p.start_s != null ? { start: +p.start_s, end: +p.end_s } : null;
  }

  // ---------------------------------------------------------------- live checks (same rules as the old review app)
  const LET = s => (s.replace(/[^ء-يٱ]/g, '').length) || 1;
  function unitChecks(i) {
    const u = S.data.units[i], e = eff(i), out = [];
    if (!e) return suggestionChecks(i);
    const dur = e.end - e.start;
    if (!(e.end > e.start)) out.push({ code: 'E1', sev: 'bad', count: true, msg: 'النهاية ليست بعد البداية' });
    else if (dur < 0.15) out.push({ code: 'E2', sev: 'bad', msg: 'مدة قصيرة جدًا (' + dur.toFixed(2) + ' ث)' });
    const pl = dur / LET(u.text);
    if (dur > 0 && (pl < 0.12 || pl > 1.2)) out.push({ code: 'W1', sev: 'warn', msg: 'مدة الحرف غير معتادة (' + pl.toFixed(2) + ' ث/حرف)' });
    const pe = eff(i - 1), ne = eff(i + 1);
    if (pe) {
      const g = e.start - pe.end;
      if (g < -0.05) out.push({ code: 'W3', sev: 'bad', count: true, msg: 'تداخل مع الكلمة السابقة ' + (-g).toFixed(2) + ' ث', fix: ['start', pe.end, 'ابدأ عند نهاية السابقة'] });
      else if (g > 0.005 && g < 0.1) out.push({ code: 'G1', sev: 'warn', count: true, msg: 'فراغ قصير مع السابقة ' + g.toFixed(3) + ' ث', fix: ['start', pe.end, 'ألصق بالسابقة'] });
      else if (g >= 0.1 && g < 0.3) out.push({ code: 'G2', sev: 'warn', msg: 'فراغ ' + g.toFixed(2) + ' ث مع السابقة: هل هو وقف فعلًا؟', fix: ['start', pe.end, 'ألصق بالسابقة'] });
    }
    if (ne) {
      const g = ne.start - e.end;
      if (g < -0.05) out.push({ code: 'W3n', sev: 'bad', msg: 'تداخل مع الكلمة التالية ' + (-g).toFixed(2) + ' ث', fix: ['end', ne.start, 'انتهِ عند بداية التالية'] });
      else if (g > 0.005 && g < 0.1) out.push({ code: 'G1n', sev: 'warn', msg: 'فراغ قصير مع التالية ' + g.toFixed(3) + ' ث', fix: ['end', ne.start, 'ألصق بالتالية'] });
      else if (g >= 0.1 && g < 0.3) out.push({ code: 'G2n', sev: 'warn', msg: 'فراغ ' + g.toFixed(2) + ' ث مع التالية: هل هو وقف فعلًا؟', fix: ['end', ne.start, 'ألصق بالتالية'] });
    }
    const p = primary(u), a = p && asrOf(u, p.rec_n);
    if (p && a && DONE.includes(p.status) && Math.max(Math.abs(a.start_s - e.start), Math.abs(a.end_s - e.end)) > 0.25)
      out.push({ code: 'A1', sev: 'info', msg: 'يختلف عن اقتراح ASR بأكثر من 0.25 ث' });
    return out;
  }
  // a word not done yet: check its ASR suggestion against the neighbours (done words or their suggestions)
  function sugg(i) {
    const u = S.data.units[i]; if (!u || isDone(u) || !asrOf(u, 1)) return null;
    const p = proposal(u, i, 1); return { start: p.start, end: p.end };
  }
  function suggestionChecks(i) {
    const s = sugg(i), out = []; if (!s) return out;
    const pe = eff(i - 1) || sugg(i - 1), ne = eff(i + 1) || sugg(i + 1);
    if (pe) { const g = s.start - pe.end;
      if (g < -0.05) out.push({ code: 'S3', sev: 'warn', msg: 'اقتراح ASR يتداخل مع السابقة ' + (-g).toFixed(2) + ' ث' });
      else if (g > 0.005 && g < 0.3) out.push({ code: 'S1', sev: 'info', msg: 'اقتراح ASR: فراغ ' + g.toFixed(2) + ' ث مع السابقة' }); }
    if (ne) { const g = ne.start - s.end;
      if (g < -0.05) out.push({ code: 'S3n', sev: 'warn', msg: 'اقتراح ASR يتداخل مع التالية ' + (-g).toFixed(2) + ' ث' });
      else if (g > 0.005 && g < 0.3) out.push({ code: 'S1n', sev: 'info', msg: 'اقتراح ASR: فراغ ' + g.toFixed(2) + ' ث مع التالية' }); }
    return out;
  }
  const verseChecks = () => S.data.units.map((u, i) => unitChecks(i));
  const storedFlags = i => unitChecks(i).map(c => c.code.replace(/n$/, '')).filter((c, k, a) => a.indexOf(c) === k);

  function renderUnits() {
    const chk = verseChecks();
    $('#units').replaceChildren(...S.data.units.map((u, i) => {
      const s = primary(u), d = S.drafts[u.id + ':' + (s ? s.rec_n : 1)];
      const cls = ['unit', 'st-' + (s && s.start_s != null ? s.status : 'pending')];
      if (Object.keys(S.drafts).some(k => k.startsWith(u.id + ':') && S.drafts[k].__dirty)) cls.push('dirty');
      if (chk[i].some(c => c.sev === 'bad')) cls.push('bad'); else if (chk[i].some(c => c.sev === 'warn')) cls.push('warnu');
      if (segsOf(u).length > 1) cls.push('multi');
      if (asrTodo(u)) cls.push('hasasr');
      if (i === S.sel) cls.push('sel');
      const tip = s && s.start_s != null ? fmt(s.start_s) + ' – ' + fmt(s.end_s) : 'غير منجزة';
      return el('span', { class: cls.join(' '), 'data-i': i, title: tip + (chk[i].length ? '\n' + chk[i].map(c => c.msg).join('\n') : ''),
        onclick: () => { delete S.readingOf[u.id]; select(i, true); } }, u.text);
    }));
  }

  // ---------------------------------------------------------------- unit selection / draft
  function proposal(u, i, n) {
    const a = asrOf(u, n);
    if (a) {
      // ASR suggestion, glued to the neighbours that are already accepted/edited (user rule 2026-12-09):
      // start = end of the previous word, end = start of the next word — unless there is a real pause (> SNAP)
      let st = +a.start_s, en = +a.end_s;
      if (n === 1) {
        const prev = i > 0 && eff(i - 1), next = eff(i + 1);
        if (prev && st - prev.end < SNAP) st = prev.end;
        if (next && next.start - en < SNAP && next.start > st) en = next.start;
      }
      return { start: round(st), end: round(en), from: 'asr' };
    }
    const dur = player.duration || 0;
    if (n > 1) {                      // a new re-recitation: start at the cursor (or after the last reading)
      const last = segsOf(u).filter(s => s.start_s != null).pop(), len = last ? last.end_s - last.start_s : 0.8;
      const st = S.cursor != null ? S.cursor : (last ? +last.end_s + 0.5 : 0);
      return { start: round(st), end: round(Math.min(dur || st + len, st + len)), from: 'new' };
    }
    const prev = i > 0 && eff(i - 1), next = eff(i + 1);
    if (prev && next && next.start > prev.end) return { start: prev.end, end: next.start, from: 'gap' };
    const tot = S.data.units.reduce((s, x) => s + LET(x.text), 0), before = S.data.units.slice(0, i).reduce((s, x) => s + LET(x.text), 0);
    const lead = 0.3, span = Math.max(0.5, dur - lead - 0.2);
    const st = prev ? prev.end : lead + span * before / tot;
    return { start: round(st), end: round(Math.min(dur || st + 1, st + span * LET(u.text) / tot)), from: 'est' };
  }
  const round = t => Math.round(t * 1000) / 1000;
  const SNAP = 0.35;   // gap (s) under which an ASR suggestion is glued to an accepted neighbour
  function draftOf(u) {
    if (!u) return {};
    const k = dkey(u);
    if (!S.drafts[k]) {
      const s = editing(u);
      if (s && s.start_s != null) S.drafts[k] = { start: +s.start_s, end: +s.end_s };
      else { const p = proposal(u, S.data.units.indexOf(u), recN(u)); S.drafts[k] = { start: p.start, end: p.end, from: p.from, __dirty: recN(u) > 1 && !s }; }
    }
    return S.drafts[k];
  }
  function select(i, play) {
    if (!S.data || !S.data.units.length) { $('#editor').hidden = true; return; }
    S.sel = Math.max(0, Math.min(S.data.units.length - 1, i));
    const u = cur(), d = draftOf(u);
    renderUnits(); renderEditor();
    zoom.setView(d.start - 0.6, d.end + 0.6);
    redraw();
    const chip = $('#units .sel'); chip && chip.scrollIntoView({ block: 'nearest' });
    if (play) playUnit();
  }
  const statusLabel = st => ({ pending: 'غير منجزة', draft: 'مسودة', done: 'منجزة', reviewed: 'منجزة', approved: 'معتمدة', rejected: 'مرفوضة' }[st] || st);
  function renderEditor() {
    const u = cur(); if (!u) return;
    $('#editor').hidden = false;
    const s = editing(u), d = draftOf(u), ss = segsOf(u), n = recN(u);
    $('#uText').textContent = u.text;
    $('#uMeta').textContent = 'الموضع ' + U.ar(u.pos) + ' · الكلمات ' + U.ar(u.word_from) + (u.word_to !== u.word_from ? '–' + U.ar(u.word_to) : '');
    // readings (re-recitations)
    const tabs = ss.map(x => el('button', { class: 'rd' + (x.rec_n === n ? ' on' : ''), onclick: () => { S.readingOf[u.id] = x.rec_n; select(S.sel, false); } },
      'القراءة ' + U.ar(x.rec_n) + (x.is_primary ? ' ★' : '')));
    if (!s && n > 1) tabs.push(el('button', { class: 'rd on new' }, 'القراءة ' + U.ar(n) + ' (جديدة)'));
    const asrMore = S.data.asr.filter(a => a.unit_id === u.id && a.rec_n > 1 && !ss.some(x => x.rec_n === a.rec_n));
    const rr = [];
    if (tabs.length > 1 || (tabs.length && n > 1)) rr.push(...tabs);
    if (can()) {
      rr.push(el('button', { class: 'rd add', title: 'الشيخ أعاد نطق هذه الكلمة: ضع المؤشر على الإعادة ثم اضغط', onclick: addReading }, '+ إعادة نطق'));
      asrMore.forEach(a => rr.push(el('button', { class: 'rd add asrbtn', onclick: () => { S.readingOf[u.id] = a.rec_n; select(S.sel, false); } }, 'ASR يقترح القراءة ' + U.ar(a.rec_n))));
      if (s && !s.is_primary) rr.push(el('button', { class: 'rd star', onclick: () => setPrimary(s) }, 'اجعلها المعتمدة ★'));
      if (s && ss.length > 1 && isAdmin()) rr.push(el('button', { class: 'rd del', onclick: () => delReading(s) }, 'حذف هذه القراءة'));
    }
    $('#readings').replaceChildren(...rr);
    syncInputs();
    // info line
    const a = asrOf(u, n), info = [];
    info.push(el('span', { class: 'badge st-' + (s && s.start_s != null ? s.status : 'pending') }, statusLabel(s && s.start_s != null ? s.status : 'pending')));
    if (s) {
      info.push(el('span', {}, 'المصدر: ' + ({ legacy: 'البيانات الأصلية', human: 'تحرير يدوي', asr: 'ASR' }[s.source] || s.source)));
      const who = id => S.members[id] || '؟', when = t => t ? new Date(t).toLocaleString('ar-EG', { dateStyle: 'short', timeStyle: 'short' }) : '';
      if (s.annotated_by) info.push(el('span', {}, 'حرّرها: ', el('b', {}, who(s.annotated_by)), el('span', { class: 'muted' }, ' · ' + when(s.annotated_at))));
      if (s.approved_by) info.push(el('span', { class: 'apprc' }, 'اعتمدها: ', el('b', {}, who(s.approved_by)), el('span', { class: 'muted' }, ' · ' + when(s.approved_at))));
      if (s.updated_by && s.updated_by !== s.annotated_by && s.updated_by !== s.approved_by)
        info.push(el('span', { class: 'muted' }, 'آخر تعديل: ' + who(s.updated_by) + ' · ' + when(s.updated_at)));
      const old = (s.flags || []).filter(f => !/^(E1|E2|W1|W3|G1|G2|A1)$/.test(f));
      if (old.length) info.push(el('span', { class: 'muted' }, 'فحص قديم: ' + old.join(' ')));
    } else if (d.from) {
      info.push(el('span', { class: d.from === 'asr' ? 'asrc' : 'muted' }, 'مقترح: ' + ({ asr: 'من ASR — استمع وعدّل ثم احفظ', gap: 'الفراغ بين الجارتين', est: 'تقدير بعدد الحروف', new: 'من موضع المؤشر' }[d.from])));
    }
    if (a) info.push(el('span', { class: 'asrc' }, 'ASR: ' + fmt(a.start_s) + '–' + fmt(a.end_s) + (a.score != null ? ' (' + U.ar(a.score) + ')' : '') + ' ',
      s && s.start_s != null && can() ? el('button', { class: 'link', onclick: () => { Object.assign(draftOf(u), { start: +a.start_s, end: +a.end_s }); markDirty(); select(S.sel, false); } }, 'استخدمه') : ''));
    $('#uInfo').replaceChildren(...info);
    renderChecks();
    const ro = !can();
    $('#roNote').hidden = !ro;
    $$('#editor input, #editor .nb, #save, #saveNext, #revert').forEach(b => { b.disabled = ro; });
    $('#approve').hidden = $('#reject').hidden = !isRev();
    zoom.o.readonly = wave.o.readonly = ro;
    updateDirtyUI();
  }
  function renderChecks() {
    const u = cur(); if (!u) return;
    // checks concern the primary reading; for another reading only its own duration is checked
    const isPrim = !editing(u) ? false : editing(u).is_primary || segsOf(u).length === 0;
    const list = isPrim || (!editing(u) && segsOf(u).length === 0) ? unitChecks(S.sel) : [];
    $('#uChecks').replaceChildren(...list.map(c => el('div', { class: 'chk ' + c.sev },
      el('span', {}, (c.sev === 'bad' ? '⛔ ' : c.sev === 'warn' ? '⚠ ' : 'ℹ ') + c.msg),
      c.fix && can() ? el('button', { class: 'link', onclick: () => setEdge(c.fix[0], c.fix[1]) }, c.fix[2]) : '')));
  }
  function syncInputs() {
    const d = draftOf(cur());
    if (document.activeElement !== $('#inStart')) $('#inStart').value = d.start != null ? d.start.toFixed(3) : '';
    if (document.activeElement !== $('#inEnd')) $('#inEnd').value = d.end != null ? d.end.toFixed(3) : '';
  }
  function markDirty() {
    const u = cur(); if (!u) return;
    const d = draftOf(u), s = editing(u);
    d.__dirty = !s || s.start_s == null || Math.abs(d.start - s.start_s) > 0.0005 || Math.abs(d.end - s.end_s) > 0.0005;
    renderUnits(); syncInputs(); renderChecks(); updateDirtyUI(); redraw(); updateVStatLight();
  }
  function updateVStatLight() { const iss = verseChecks().filter(c => c.some(x => x.count)).length; const w = $('#vStat .warn'); if (w) w.textContent = iss ? ' · ⚠ ' + U.ar(iss) : ''; }
  function updateDirtyUI() { const d = draftOf(cur()); $('#save').classList.toggle('pulse', !!d.__dirty); }
  function setEdge(which, t) {
    const d = draftOf(cur()); if (t == null || isNaN(t)) return;
    t = round(Math.max(0, Math.min(player.duration || 1e9, t)));
    if (which === 'start' && t >= d.end) return toast('البداية يجب أن تسبق النهاية', 'err');
    if (which === 'end' && t <= d.start) return toast('النهاية يجب أن تأتي بعد البداية', 'err');
    d[which] = t; markDirty();
    if (which === 'start' || which === 'end') zoom.setView(Math.min(zoom.t0, d.start - 0.3), Math.max(zoom.t1, d.end + 0.3));
    redraw();
  }

  // ---------------------------------------------------------------- re-recitations
  function addReading() {
    const u = cur(); if (!u) return;
    const ss = segsOf(u);
    if (!ss.length) return toast('احفظ القراءة الأولى أولًا، ثم أضف الإعادة', 'err');
    // 2026-12-26: the smallest free number (fills the gap a deleted reading left); untouched drafts don't count
    // only ONE unsaved new reading at a time: pressing again re-uses it instead of jumping to the next number
    const pend = Object.keys(S.drafts).filter(k => k.startsWith(u.id + ':')).map(k => +k.split(':')[1]).filter(m => !ss.some(s => s.rec_n === m));
    const used = new Set(ss.map(s => s.rec_n));
    let n = 2; while (used.has(n)) n++;
    pend.filter(m => m !== n).forEach(m => delete S.drafts[u.id + ':' + m]);
    S.readingOf[u.id] = n;
    if (S.cursor == null) toast('نصيحة: انقر على الرسم الموجي عند موضع الإعادة قبل الضغط، ليبدأ الاقتراح من هناك');
    select(S.sel, false);
  }
  async function setPrimary(s) {
    try { await DB.setPrimary(s.id); } catch (e) { return toast(e.message, 'err'); }
    toast('صارت القراءة ' + U.ar(s.rec_n) + ' هي المعتمدة ★', 'ok');
    await openVerse(S.vid, true);
  }
  async function delReading(s) {
    if (!confirm('حذف القراءة ' + s.rec_n + ' نهائيًا؟')) return;
    try { await DB.deleteSegment(s); } catch (e) { return toast(e.message, 'err'); }
    const u = cur(); delete S.readingOf[u.id];
    Object.keys(S.drafts).forEach(k => { if (k.startsWith(u.id + ':') && (k === u.id + ':' + s.rec_n || !S.drafts[k].__dirty)) delete S.drafts[k]; });
    // 2026-12-26: keep the numbers 1, 2, 3 ... without gaps - readings after the deleted one move down by one
    for (const x of segsOf(u).filter(x => x.id !== s.id && x.rec_n > s.rec_n).sort((a, b) => a.rec_n - b.rec_n)) {
      try { await DB.saveSegment(S.rec.id, u.id, x, { rec_n: x.rec_n - 1 }); } catch (e) { toast('تعذّر إعادة ترقيم القراءة ' + x.rec_n + ': ' + e.message, 'err'); break; }
    }
    if (s.is_primary) { const other = segsOf(u).find(x => x.id !== s.id); if (other) await DB.setPrimary(other.id).catch(() => {}); }
    toast('حُذفت القراءة', 'ok');
    await openVerse(S.vid, true);
  }

  // ---------------------------------------------------------------- drawing
  function regions() {
    const out = [];
    S.data.units.forEach((u, i) => {
      const sel = i === S.sel, n = recN(u);
      for (const s of segsOf(u)) {
        if (s.start_s == null || (sel && s.rec_n === n)) continue;
        out.push({ start: +s.start_s, end: +s.end_s, cls: s.is_primary ? s.status : 'alt', label: (s.is_primary ? '' : '↻') + u.text, key: i, rec_n: s.rec_n });
      }
      if (!isDone(u) && !(sel && n === 1)) {
        const a = asrOf(u, 1);
        if (a && !segsOf(u).length) out.push({ start: +a.start_s, end: +a.end_s, cls: 'asr', dashed: true, label: u.text, key: i });
      }
      if (sel) { const d = draftOf(u); out.push({ start: d.start, end: d.end, cls: 'sel', label: (n > 1 ? '↻' : '') + u.text, key: i, rec_n: n }); }
    });
    return out;
  }
  function redraw() {
    if (!S.data) { wave.draw(); return; }
    const rg = regions(), d = draftOf(cur());
    wave.regions = rg; zoom.regions = rg;
    wave.edit = d; zoom.edit = d;
    wave.cursor = zoom.cursor = S.cursor;
    wave.playhead = zoom.playhead = player.time;
    wave.draw(); zoom.draw();
  }

  // ---------------------------------------------------------------- playback
  const rate = () => Number($('#speed').value);
  function tickLoop() {
    redraw();
    const t = player.time;
    $$('#units .unit.playing').forEach(x => x.classList.remove('playing'));
    if (t != null && S.playMode === 'verse') {
      const i = S.data.units.findIndex(u => segsOf(u).some(s => s.start_s != null && t >= s.start_s && t < s.end_s));
      if (i >= 0) $('#units .unit[data-i="' + i + '"]').classList.add('playing');
    }
    if (player.playing) requestAnimationFrame(tickLoop);
  }
  function play(from, to, mode) {
    if (!S.audioOk) return toast('الصوت غير متاح', 'err');
    S.playMode = mode;
    player.play(from, to, rate(), () => { S.playMode = null; tickLoop(); });
    requestAnimationFrame(tickLoop);
  }
  function playUnit() { const d = draftOf(cur()); if (d.start != null) play(d.start, d.end, 'unit'); }
  $('#playUnit').onclick = playUnit;
  $('#playCtx').onclick = () => { const d = draftOf(cur()); play(Math.max(0, d.start - 1.2), d.end + 1.2, 'ctx'); };
  $('#playVerse').onclick = () => { if (player.playing && S.playMode === 'verse') { player.stop(); return; } play(S.cursor || 0, null, 'verse'); };

  // ---------------------------------------------------------------- editor controls
  $$('.nb[data-d]').forEach(b => b.onclick = () => { const d = draftOf(cur()); setEdge(b.dataset.f, d[b.dataset.f] + Number(b.dataset.d)); });
  $$('.nb[data-set]').forEach(b => b.onclick = () => setEdge(b.dataset.set, player.time != null ? player.time : S.cursor));
  for (const [id, f] of [['#inStart', 'start'], ['#inEnd', 'end']]) {
    $(id).addEventListener('change', e => setEdge(f, parseFloat(e.target.value)));
    $(id).addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); setEdge(f, parseFloat(e.target.value)); e.target.blur(); } });
  }
  $('#revert').onclick = () => { const u = cur(); delete S.drafts[dkey(u)]; if (!editing(u)) delete S.readingOf[u.id]; select(S.sel, false); };
  $('#save').onclick = () => save();
  $('#saveNext').onclick = () => save({ next: true });
  $('#approve').onclick = () => save({ status: 'approved', next: true });
  $('#reject').onclick = () => save({ status: 'rejected' });
  $('#prevV').onclick = () => stepVerse(-1);
  $('#nextV').onclick = () => stepVerse(1);
  $('#nextIssue').onclick = () => jumpNext(p => p.issues > 0, 'لا توجد آيات بها تنبيهات في هذا الجزء');
  $('#nextAsr').onclick = () => jumpNext(p => p.asr_todo > 0, 'لا توجد اقتراحات ASR بانتظار المراجعة في هذا الجزء');

  function stepVerse(k) {
    const i = S.prog.findIndex(p => p.vid === S.vid), n = S.prog[i + k];
    if (n) openVerse(n.vid);
    else { const j = S.juzList.findIndex(x => x.juz === S.juz), nj = S.juzList[j + k]; if (nj) openJuz(nj.juz); }
  }

  let saving = false;
  async function save(opt) {
    opt = opt || {};
    if (!can() || saving) return;
    const u = cur(), d = draftOf(u), s = editing(u), n = recN(u);
    if (!(d.end > d.start)) return toast('النهاية يجب أن تأتي بعد البداية', 'err');
    // save -> "done"; a reviewer/admin keeps an approved word approved; approve / reject are explicit buttons
    const status = opt.status || (isRev() && s && s.status === 'approved' ? 'approved' : 'done');
    const source = !s || d.__dirty ? 'human' : s.source;
    const isNewReading = !s && n > 1;
    saving = true; $('#save').disabled = $('#saveNext').disabled = true;
    try {
      const fields = { start_s: d.start, end_s: d.end, status, source };
      if (isNewReading) Object.assign(fields, { rec_n: n, is_primary: false });
      else if (!s) Object.assign(fields, { rec_n: 1, is_primary: true });
      // flags = live checks with the new values (for the primary reading)
      const prevDirty = d.__dirty; d.__dirty = true;
      if (!isNewReading && (!s || s.is_primary)) fields.flags = storedFlags(S.sel);
      d.__dirty = prevDirty;
      const row = await DB.saveSegment(S.rec.id, u.id, s, fields);
      const k = S.data.segments.findIndex(x => x.id === row.id);
      const merged = Object.assign({}, k >= 0 ? S.data.segments[k] : { vid: S.vid, pos: u.pos }, row);
      if (k >= 0) S.data.segments[k] = merged; else S.data.segments.push(merged);
      delete S.drafts[u.id + ':' + n];
      // the words next to it that are not done yet: drop their untouched draft so the suggestion is re-glued to this word
      [S.sel - 1, S.sel + 1].forEach(j => { const v = S.data.units[j]; if (v && !editing(v)) { const kk = v.id + ':' + recN(v); if (S.drafts[kk] && !S.drafts[kk].__dirty) delete S.drafts[kk]; } });
      if (isNewReading) {
        // like the old app: the later (complete) re-reading becomes the primary one — can be changed with ★
        const later = segsOf(u).filter(x => x.id !== row.id && x.start_s != null).every(x => +x.start_s < +row.start_s);
        if (later) {
          await DB.setPrimary(row.id).catch(e => toast(e.message, 'err'));
          toast('أُضيفت القراءة ' + U.ar(n) + ' وصارت المعتمدة ★ لأنها الأخيرة زمنيًا (يمكن تغييرها)', 'ok');
        } else {
          toast('أُضيفت القراءة ' + U.ar(n) + ' — وهي قبل القراءة المعتمدة زمنيًا، فبقيت المعتمدة كما هي ★', 'ok');
        }
        await openVerse(S.vid, true);
        return;
      }
      toast(status === 'approved' ? 'اعتُمدت ✓' : status === 'rejected' ? 'رُفضت' : 'حُفظت ✓', 'ok');
      updateVStat();
      if (opt.next && S.sel < S.data.units.length - 1) { delete S.readingOf[S.data.units[S.sel + 1].id]; select(S.sel + 1, false); } else select(S.sel, false);
    } catch (e) {
      toast(e.message.replace(/^STALE: /, ''), 'err');
      if (/^STALE/.test(e.message)) { delete S.drafts[u.id + ':' + n]; await openVerse(S.vid, true); }
    } finally { saving = false; $('#save').disabled = $('#saveNext').disabled = !can(); }
  }

  // ---------------------------------------------------------------- keyboard
  document.addEventListener('keydown', e => {
    if (document.querySelector('dialog[open]')) return;
    const typing = /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName);
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); save(); return; }
    if (typing) return;
    if (e.key === ' ') { e.preventDefault(); if (player.playing) player.stop(); else if (e.shiftKey) $('#playVerse').click(); else playUnit(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); if (cur()) delete S.readingOf[(S.data.units[S.sel + 1] || {}).id]; select(S.sel + 1, true); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); if (cur()) delete S.readingOf[(S.data.units[S.sel - 1] || {}).id]; select(S.sel - 1, true); }
    else if (e.key === 'PageDown') { e.preventDefault(); stepVerse(1); }
    else if (e.key === 'PageUp') { e.preventDefault(); stepVerse(-1); }
    else if (e.key === '[') setEdge('start', player.time != null ? player.time : S.cursor);
    else if (e.key === ']') setEdge('end', player.time != null ? player.time : S.cursor);
    else if (e.key === 'Enter') { e.preventDefault(); save({ next: true }); }
    else if (e.key === 'Escape') player.stop();
  });
  window.addEventListener('beforeunload', e => { if (Object.values(S.drafts).some(d => d.__dirty)) { e.preventDefault(); e.returnValue = ''; } });
  window.REVIEW_STATE = S;   // for debugging / tests

  // ---------------------------------------------------------------- start (last: every helper above is defined)
  const hashV = (location.hash.match(/v=(\d{6})/) || [])[1];
  const startVid = hashV || localStorage.getItem('qwa_vid_' + S.rec.id);
  const startJuz = S.juzList.find(j => startVid && Number(startVid.slice(0, 3)) >= j.first_sura && Number(startVid.slice(0, 3)) <= j.last_sura);
  if (S.juzList.length) await openJuz((startJuz || S.juzList[S.juzList.length - 1]).juz, startVid);
  else $('#units').textContent = 'لا توجد آيات في قاعدة البيانات بعد.';
})();
