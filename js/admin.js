// Admin tools (shown to role "admin" only): export results, upload ASR results as suggestions.
(function () {
  const { $, el, toast } = U;
  const DONE = ['done', 'reviewed', 'approved'];
  const today = () => new Date().toISOString().slice(0, 10);
  const r3 = t => t == null ? null : Math.round(Number(t) * 1000) / 1000;

  function dialog(title, body, foot) {
    const d = el('dialog', { class: 'dlg' },
      el('div', { class: 'dlg-h' }, el('h3', {}, title), el('button', { class: 'btn ghost sm', onclick: () => d.close() }, '✕')),
      el('div', { class: 'dlg-b' }, body), el('div', { class: 'dlg-f' }, foot));
    d.addEventListener('close', () => d.remove());
    document.body.append(d); d.showModal();
    return d;
  }
  function download(name, text, type) {
    const a = el('a', { href: URL.createObjectURL(new Blob([text], { type })), download: name });
    document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  const radio = (name, items, checked) => el('div', { class: 'opt' }, ...items.map(([v, label]) =>
    el('label', {}, el('input', { type: 'radio', name, value: v, checked: v === checked }), label)));
  const val = (d, name) => (d.querySelector('input[name="' + name + '"]:checked') || {}).value;

  // ================================================================ EXPORT
  function openExport(ctx) {
    const juzAll = ctx.juzList.map(j => j.juz);
    const body = el('div', {},
      el('fieldset', {}, el('legend', {}, 'النطاق'), radio('scope', [
        ['sura', 'السورة الحالية (' + U.suraName(ctx.sura) + ')'],
        ['juz', 'الجزء الحالي (' + U.ar(ctx.juz) + ')'],
        ['all', 'كل الأجزاء المتاحة (' + juzAll.map(U.ar).join('، ') + ')']], 'juz')),
      el('fieldset', {}, el('legend', {}, 'الكلمات المصدَّرة بتوقيتاتها'), radio('st', [
        ['done', 'كل المنجز (منجزة + معتمدة)'], ['approved', 'المعتمد فقط']], 'done')),
      el('fieldset', {}, el('legend', {}, 'الصيغة'), radio('fmt', [
        ['json', 'JSON — صيغة المشروع (بيانات القارئ والرواية + السور والآيات والكلمات)'], ['csv', 'CSV — جدول بسيط يفتح في Excel']], 'json')),
      el('p', { class: 'fmt-help' }, 'القارئ: ', el('b', {}, U.recLabel(ctx.rec)), ' · الكلمات غير المصدَّرة تظهر بحالة pending وبدون أوقات.'),
      el('div', { id: 'expMsg', class: 'muted' }));
    const go = el('button', { class: 'btn primary', onclick: run }, 'تصدير');
    const d = dialog('تصدير النتائج', body, [go, el('button', { class: 'btn ghost', onclick: () => d.close() }, 'إلغاء')]);

    async function run() {
      const scopeT = val(d, 'scope'), stT = val(d, 'st'), fmt = val(d, 'fmt');
      const scope = scopeT === 'sura' ? { sura: ctx.sura } : { juz: scopeT === 'juz' ? [ctx.juz] : juzAll };
      go.disabled = true; $('#expMsg', d).textContent = 'جارٍ جلب البيانات…';
      try {
        const data = await DB.fetchScope(ctx.rec.id, scope);
        const names = {}; (await DB.listMembers().catch(() => [])).forEach(m => { names[m.user_id] = m.display_name; });
        data.names = names;
        const keep = s => s.start_s != null && (stT === 'approved' ? s.status === 'approved' : DONE.includes(s.status));
        const label = scopeT === 'sura' ? 'sura' + String(ctx.sura).padStart(3, '0') : 'juz' + scope.juz.join('-');
        const base = ctx.rec.id + '_' + label + '_' + stT + '_' + today();
        if (fmt === 'csv') download(base + '.csv', toCSV(data, keep), 'text/csv;charset=utf-8');
        else download(base + '.json', JSON.stringify(toJSON(ctx, data, keep, scope, stT), null, 1), 'application/json');
        $('#expMsg', d).textContent = '✓ تم إنشاء الملف (' + data.units.length + ' كلمة).';
      } catch (e) { $('#expMsg', d).textContent = ''; toast(e.message, 'err'); }
      go.disabled = false;
    }
  }

  function groupSegs(segs) { const m = new Map(); segs.forEach(s => { (m.get(s.unit_id) || m.set(s.unit_id, []).get(s.unit_id)).push(s); }); return m; }

  // ---- speech segments ("takes"): the verse as the sheikh actually read it, in time order.
  // A new take starts when he goes back in the text (re-reading), pauses >= PAUSE s, or words in between are not aligned.
  const PAUSE = 0.3;
  // takes are "headers" only: times live once, in units (each reading carries its take number)
  function computeTakes(units, segsByUnit, keep, verseText) {
    const words = String(verseText || '').split(/\s+/).filter(w => w && w !== '۞');
    const R = [];
    for (const u of units) for (const s of (segsByUnit.get(u.id) || []).filter(keep))
      R.push({ pos: u.pos, rec_n: s.rec_n, start: +s.start_s, end: +s.end_s, wf: u.word_from, wt: u.word_to });
    R.sort((a, b) => a.start - b.start || a.wf - b.wf);
    const takes = [], take = {};
    let prev = null, t = null;
    for (const r of R) {
      let why = null;
      if (!prev) why = 'start';
      else if (r.wf <= prev.wt) why = 'reread';
      else if (r.wf > prev.wt + 1) why = 'unaligned_words';
      else if (r.start - prev.end >= PAUSE) why = 'pause';
      if (why) {
        t = { n: takes.length + 1, start: r3(r.start), end: r3(r.end), pos_from: r.pos, pos_to: r.pos, word_from: r.wf, word_to: r.wt, text: '' };
        if (prev) { t.starts_after = why; t.pause_before = r3(r.start - prev.end); }
        takes.push(t);
      }
      t.end = r3(r.end); t.pos_to = Math.max(t.pos_to, r.pos); t.word_to = Math.max(t.word_to, r.wt);
      take[r.pos + ':' + r.rec_n] = t.n;
      prev = r;
    }
    takes.forEach(x => { x.text = words.slice(x.word_from - 1, x.word_to).join(' '); });
    return { takes, take };
  }
  function byVerse(units) { const m = new Map(); units.forEach(u => { (m.get(u.vid) || m.set(u.vid, []).get(u.vid)).push(u); }); return m; }

  function toJSON(ctx, data, keep, scope, stT) {
    const segs = groupSegs(data.segments), audio = new Map(data.audio.map(a => [a.vid, a])), names = data.names || {};
    const nm = id => id ? (names[id] || 'unknown') : null;
    const contrib = { annotated: {}, approved: {} };
    const verseUnits = byVerse(data.units);
    const st = { surahs: 0, verses: 0, units: 0, units_timed: 0, units_approved: 0, verses_complete: 0, units_with_rerecitation: 0, takes: 0, verses_with_reread: 0 };
    const surahs = [];
    let curS = null, curV = null;
    for (const u of data.units) {
      if (!curS || curS.sura !== u.sura) { curS = { sura: u.sura, name_ar: U.suraName(u.sura), verses: [] }; surahs.push(curS); st.surahs++; }
      if (!curV || curV.verse_key !== u.sura + ':' + u.aya) {
        const a = audio.get(u.vid) || {};
        const vu = verseUnits.get(u.vid);
        const tk = computeTakes(vu, segs, keep, u.verse_text);
        curV = { aya: u.aya, verse_key: u.sura + ':' + u.aya, juz: u.juz, text: u.verse_text,
                 audio: { file: a.file || u.vid + '.mp3', md5: a.md5 || null }, n_words: u.n_words, n_isolated_words: vu.length,
                 complete: null, units: [], takes: tk.takes };
        curV._take = tk.take;
        curS.verses.push(curV); st.verses++; st.takes += tk.takes.length;
        if (tk.takes.some(x => x.starts_after === 'reread')) st.verses_with_reread++;
      }
      const all = (segs.get(u.id) || []).filter(keep).sort((a, b) => a.rec_n - b.rec_n);
      const prim = all.find(s => s.is_primary) || all[0];
      const unit = { pos: u.pos, text: u.text, word_from: u.word_from, word_to: u.word_to,
                     start: prim ? r3(prim.start_s) : null, end: prim ? r3(prim.end_s) : null,
                     status: prim ? (prim.status === 'reviewed' ? 'done' : prim.status) : 'pending' };
      if (prim) unit.take = curV._take[u.pos + ':' + prim.rec_n] || null;
      if (prim && prim.annotated_by) { unit.annotated_by = nm(prim.annotated_by); contrib.annotated[unit.annotated_by] = (contrib.annotated[unit.annotated_by] || 0) + 1; }
      if (prim && prim.approved_by) { unit.approved_by = nm(prim.approved_by); contrib.approved[unit.approved_by] = (contrib.approved[unit.approved_by] || 0) + 1; }
      if (all.length > 1) { unit.recitations = all.map(s => ({ n: s.rec_n, start: r3(s.start_s), end: r3(s.end_s), primary: s === prim, take: curV._take[u.pos + ':' + s.rec_n] || null })); st.units_with_rerecitation++; }
      curV.units.push(unit); st.units++;
      if (prim) st.units_timed++;
      if (prim && prim.status === 'approved') st.units_approved++;
    }
    surahs.forEach(s => s.verses.forEach(v => {
      v.complete = v.units.every(x => x.start != null);
      if (v.complete) st.verses_complete++;
      delete v._take;
    }));
    st.percent_timed = st.units ? Math.round(1000 * st.units_timed / st.units) / 10 : 0;
    const r = ctx.rec;
    return {
      format: 'quran-isolated-word-alignment', format_version: '1.3', layout: 'bundle',
      dataset_id: r.id, version: 'online-' + today(), created: new Date().toISOString(),
      exported_by: ctx.member.display_name, scope, status_filter: stT === 'approved' ? 'approved' : 'done+approved',
      reciter: { id: r.id.split('-')[0], name_ar: r.reciter_ar, name_en: r.reciter_en },
      recitation: { id: r.id, qiraa: r.qiraa || 'Asim', riwaya: r.riwaya || 'Hafs', style: r.style },
      text: { script: 'Uthmani (KFGQPC Hafs)', word_numbering: '1-based index of the space-separated words of the verse text; standalone symbols (e.g. ۞) are not counted' },
      units: { definition: 'An isolated word is a word, or a short group of words, that can be pronounced on its own without co-articulation with its neighbours. Each unit covers words [word_from..word_to] of the verse; pos is its position among the isolated words (1..n_isolated_words).',
               time_unit: 'seconds from the start of the verse audio file',
               status_values: { done: 'timed by a human annotator', approved: 'checked and approved by a reviewer', pending: 'not exported / not aligned yet (start/end null)' } },
      audio: { base_url: r.audio_base_url, file_pattern: '{sura:03d}{aya:03d}.mp3', checksums: 'md5 per verse (audio.md5) where known' },
      takes: { definition: 'The verse as actually recited, in time order. A new take starts when the reciter goes back in the text (re-reading), pauses >= ' + PAUSE + ' s, or words in between are not aligned. Takes hold no times per word: each unit (and each reading in recitations) carries its take number.',
               pause_threshold_s: PAUSE, starts_after_values: ['reread', 'pause', 'unaligned_words'] },
      contributors: contrib,
      license: 'TO BE DECIDED', stats: st, surahs
    };
  }

  function toCSV(data, keep) {
    const q = v => v == null ? '' : /[",\n]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v);
    const segs = groupSegs(data.segments), names = data.names || {}, verseUnits = byVerse(data.units), takeOf = {};
    verseUnits.forEach((us, vid) => { const tk = computeTakes(us, segs, keep, us[0].verse_text); takeOf[vid] = tk.take; });
    const nm = id => id ? (names[id] || 'unknown') : '';
    const rows = [['verse_key', 'sura', 'aya', 'juz', 'pos', 'word_from', 'word_to', 'text', 'rec_n', 'primary', 'take', 'start', 'end', 'status', 'annotated_by', 'approved_by']];
    for (const u of data.units) {
      const all = (segs.get(u.id) || []).filter(keep).sort((a, b) => a.rec_n - b.rec_n);
      const base = [u.sura + ':' + u.aya, u.sura, u.aya, u.juz, u.pos, u.word_from, u.word_to, u.text];
      if (!all.length) rows.push(base.concat(['', '', '', '', '', 'pending', '', '']));
      const prim = all.find(s => s.is_primary) || all[0];
      all.forEach(s => rows.push(base.concat([s.rec_n, s === prim ? 1 : 0, takeOf[u.vid][u.pos + ':' + s.rec_n] || '', r3(s.start_s), r3(s.end_s),
        s.status === 'reviewed' ? 'done' : s.status, nm(s.annotated_by), nm(s.approved_by)])));
    }
    return '﻿' + rows.map(r => r.map(q).join(',')).join('\r\n') + '\r\n';
  }

  // ================================================================ UPLOAD (ASR -> suggestions)
  function openUpload(ctx) {
    let parsed = [], checked = [];
    const file = el('input', { type: 'file', accept: '.json,.csv,.txt', multiple: true });
    const body = el('div', {},
      el('p', {}, 'تُحفظ النتائج ', el('b', {}, 'كاقتراحات فقط'), ' للقارئ: ', el('b', {}, U.recLabel(ctx.rec)),
        '. لا تغيّر أي توقيت بشري؛ يراجعها المحرر كلمة كلمة ثم يحفظ.'),
      file,
      el('div', { class: 'fmt-help' },
        el('div', {}, 'الصيغ المقبولة:'),
        el('div', {}, '• JSON بصيغة المشروع (ملف سورة، أو ملف تصدير مجمّع) — تؤخذ الكلمات التي لها ', el('code', {}, 'start/end'), '، وإعادات النطق من ', el('code', {}, 'recitations'), '.'),
        el('div', {}, '• CSV بعناوين أعمدة: ', el('code', {}, 'verse,pos,start,end'), ' واختياري ', el('code', {}, 'score,text,rec_n'), ' — الآية بصيغة ', el('code', {}, '78:1'), ' أو ', el('code', {}, '078001'), '.')),
      el('div', { id: 'upRes' }));
    const send = el('button', { class: 'btn primary', disabled: true, onclick: upload }, 'رفع الاقتراحات');
    const d = dialog('رفع نتائج ASR للمراجعة البشرية', body, [send, el('span', { id: 'upMsg', class: 'muted' }), el('button', { class: 'btn ghost', onclick: () => d.close() }, 'إغلاق')]);

    file.addEventListener('change', async () => {
      send.disabled = true; $('#upRes', d).replaceChildren(el('p', { class: 'muted' }, 'جارٍ القراءة والتحقق…'));
      try {
        parsed = [];
        for (const f of file.files) parsed.push(...parseFile(f.name, await f.text()));
        if (!parsed.length) throw new Error('لم أجد صفوفًا لها بداية ونهاية في الملف.');
        checked = await validate(ctx, parsed);
        renderPreview();
      } catch (e) { $('#upRes', d).replaceChildren(el('p', { class: 'warn' }, '✗ ' + e.message)); }
    });

    function renderPreview() {
      const c = k => checked.filter(x => x.cat === k).length;
      const ok = checked.filter(x => x.cat !== 'err');
      $('#upRes', d).replaceChildren(
        el('div', { class: 'cats' },
          el('span', { class: 'cat new' }, el('b', {}, U.ar(c('new'))), ' جديد (بلا توقيت بشري)'),
          el('span', { class: 'cat same' }, el('b', {}, U.ar(c('same'))), ' يطابق البشري'),
          el('span', { class: 'cat diff' }, el('b', {}, U.ar(c('diff'))), ' مختلف عن البشري'),
          el('span', { class: 'cat appr' }, el('b', {}, U.ar(c('appr'))), ' كلمة معتمدة (للمقارنة فقط)'),
          el('span', { class: 'cat err' }, el('b', {}, U.ar(c('err'))), ' أخطاء (لن تُرفع)'),
          el('span', { class: 'cat' }, el('b', {}, U.ar(checked.filter(x => x.replaces).length)), ' تستبدل اقتراحًا سابقًا')),
        el('p', { class: 'fmt-help' }, 'التوقيت البشري لا يتغير أبدًا. «جديد» يظهر للمحرر مقترحًا معبّأً؛ «مختلف» يظهر كتنبيه للمقارنة فقط.'),
        previewTable());
      send.disabled = !ok.length;
      send.textContent = 'رفع ' + U.ar(ok.length) + ' اقتراحًا';
    }
    function previewTable() {
      const order = { err: 0, diff: 1, appr: 2, new: 3, same: 4 };
      const rows = checked.slice().sort((a, b) => order[a.cat] - order[b.cat] || a.vid.localeCompare(b.vid) || a.pos - b.pos).slice(0, 400);
      const lab = { new: 'جديد', same: 'يطابق', diff: 'مختلف', appr: 'معتمد', err: 'خطأ' };
      return el('table', { class: 'prev' },
        el('tr', {}, ...['الآية', 'الموضع', 'الكلمة', 'القراءة', 'البداية', 'النهاية', 'الدرجة', 'الحالة'].map(h => el('th', {}, h))),
        ...rows.map(x => el('tr', { class: x.cat === 'err' ? 'err' : '' },
          el('td', {}, x.key), el('td', {}, x.pos), el('td', { class: 'q' }, x.text || ''), el('td', {}, x.rec_n),
          el('td', { class: 'n' }, x.start != null ? Number(x.start).toFixed(3) : ''), el('td', { class: 'n' }, x.end != null ? Number(x.end).toFixed(3) : ''),
          el('td', {}, x.score != null ? x.score : ''), el('td', {}, lab[x.cat] + (x.note ? ' — ' + x.note : '')))),
        checked.length > 400 ? el('tr', {}, el('td', { colspan: 8, class: 'muted' }, '… و' + (checked.length - 400) + ' صفًا آخر')) : '');
    }
    async function upload() {
      const rows = checked.filter(x => x.cat !== 'err').map(x => ({
        recitation_id: ctx.rec.id, unit_id: x.unit_id, rec_n: x.rec_n, start_s: r3(x.start), end_s: r3(x.end),
        score: x.score != null && !isNaN(x.score) ? Math.max(0, Math.min(100, Math.round(x.score))) : null,
        asr_text: x.asr_text || null, batch: [...file.files].map(f => f.name).join(', ').slice(0, 200)
      }));
      send.disabled = true;
      try {
        await DB.upsertSuggestions(rows, (n, t) => { $('#upMsg', d).textContent = 'رُفع ' + n + ' من ' + t; });
        $('#upMsg', d).textContent = '✓ تم رفع ' + rows.length + ' اقتراحًا';
        toast('تم رفع ' + rows.length + ' اقتراحًا — استخدم «◌ التالية باقتراح» للمراجعة', 'ok');
        await ctx.refresh();
      } catch (e) { toast(e.message, 'err'); send.disabled = false; }
    }
  }

  // ---------- parsing
  function vidOf(v, sura, aya) {
    if (sura != null && aya != null && v == null) return String(sura).padStart(3, '0') + String(aya).padStart(3, '0');
    v = String(v == null ? '' : v).trim();
    let m = v.match(/^(\d{1,3})\s*[:_.-]\s*(\d{1,3})$/);
    if (m) return m[1].padStart(3, '0') + m[2].padStart(3, '0');
    m = v.match(/^(\d{6})$/);
    return m ? m[1] : null;
  }
  function parseFile(name, text) {
    text = text.replace(/^﻿/, '');
    if (/^\s*[[{]/.test(text)) return parseJSON(JSON.parse(text));
    return parseCSV(text);
  }
  function parseJSON(j) {
    const out = [];
    const fromSurah = s => (s.verses || []).forEach(v => (v.units || []).forEach(u => {
      const vid = vidOf(v.verse_key, s.sura, v.aya) || vidOf(null, s.sura, v.aya);
      const score = u.score != null ? u.score : u.asr_score;
      if (u.recitations && u.recitations.length) u.recitations.forEach(r => out.push({ vid, pos: u.pos, text: u.text, rec_n: r.n || 1, start: r.start, end: r.end, score: r.score != null ? r.score : score }));
      else if (u.start != null && u.end != null) out.push({ vid, pos: u.pos, text: u.text, rec_n: 1, start: u.start, end: u.end, score });
    }));
    if (Array.isArray(j)) j.forEach(r => out.push({ vid: vidOf(r.verse_key || r.verse || r.vid, r.sura, r.aya), pos: r.pos, text: r.text, rec_n: r.rec_n || 1, start: r.start, end: r.end, score: r.score }));
    else if (j.surahs) j.surahs.forEach(fromSurah);
    else if (j.verses) fromSurah(j);
    else throw new Error('ملف JSON غير معروف الصيغة (لا يحتوي verses أو surahs).');
    return out;
  }
  function parseCSV(text) {
    const lines = text.split(/\r?\n/).filter(l => l.trim());
    if (lines.length < 2) return [];
    const sep = (lines[0].match(/\t/) ? '\t' : lines[0].match(/;/) && !lines[0].match(/,/) ? ';' : ',');
    const split = l => { const r = []; let cur = '', q = false; for (const ch of l) { if (ch === '"') q = !q; else if (ch === sep && !q) { r.push(cur); cur = ''; } else cur += ch; } r.push(cur); return r.map(x => x.trim()); };
    const H = split(lines[0]).map(h => h.toLowerCase());
    const col = (...names) => H.findIndex(h => names.includes(h));
    const ci = { v: col('verse', 'verse_key', 'vid', 'ayah', 'audio_name'), s: col('sura', 'surah'), a: col('aya'), p: col('pos', 'position'),
      st: col('start', 'start_s', 'begin'), en: col('end', 'end_s'), sc: col('score', 'asr_score'), t: col('text', 'word'), r: col('rec_n', 'recitation') };
    if (ci.p < 0 || ci.st < 0 || ci.en < 0 || (ci.v < 0 && (ci.s < 0 || ci.a < 0))) throw new Error('عناوين أعمدة CSV ناقصة: أحتاج verse (أو sura و aya) و pos و start و end.');
    return lines.slice(1).map(l => { const c = split(l); return {
      vid: ci.v >= 0 ? vidOf(c[ci.v]) : vidOf(null, c[ci.s], c[ci.a]), pos: Number(c[ci.p]), text: ci.t >= 0 ? c[ci.t] : null,
      rec_n: ci.r >= 0 && c[ci.r] ? Number(c[ci.r]) : 1, start: c[ci.st] === '' ? null : Number(c[ci.st]), end: c[ci.en] === '' ? null : Number(c[ci.en]),
      score: ci.sc >= 0 && c[ci.sc] !== '' ? Number(c[ci.sc]) : null }; });
  }

  // ---------- validation against the database
  const letters = s => String(s || '').normalize('NFC').replace(/[ٱأإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/[^ء-ي]/g, '');
  async function validate(ctx, rows) {
    const vids = [...new Set(rows.map(r => r.vid).filter(Boolean))];
    const db = await DB.unitsFor(ctx.rec.id, vids);
    const unitBy = new Map(db.units.map(u => [u.vid + ':' + u.pos, u]));
    const segBy = new Map(db.segments.map(s => [s.unit_id + ':' + s.rec_n, s]));
    const asrBy = new Set(db.asr.map(a => a.unit_id + ':' + a.rec_n));
    const seen = new Set();
    return rows.map(r => {
      const x = Object.assign({ key: r.vid ? Number(r.vid.slice(0, 3)) + ':' + Number(r.vid.slice(3)) : '?' }, r);
      const u = r.vid && unitBy.get(r.vid + ':' + r.pos);
      if (!r.vid) return Object.assign(x, { cat: 'err', note: 'رقم الآية غير مفهوم' });
      if (!u) return Object.assign(x, { cat: 'err', note: 'الآية/الموضع غير موجود في قاعدة البيانات (خارج الأجزاء المتاحة؟)' });
      x.unit_id = u.id; x.text = x.text || u.text;
      if (r.text && letters(r.text) !== letters(u.text)) return Object.assign(x, { cat: 'err', note: 'النص لا يطابق كلمة هذا الموضع (' + u.text + ')' });
      if (!(r.start >= 0) || !(r.end > r.start)) return Object.assign(x, { cat: 'err', note: 'البداية/النهاية غير صالحة' });
      if (!(x.rec_n >= 1)) x.rec_n = 1;
      const k = u.id + ':' + x.rec_n;
      if (seen.has(k)) return Object.assign(x, { cat: 'err', note: 'مكرر في الملف' });
      seen.add(k);
      x.replaces = asrBy.has(k);
      const h = segBy.get(k);
      if (h && h.start_s != null && DONE.includes(h.status)) {
        const diff = Math.max(Math.abs(h.start_s - r.start), Math.abs(h.end_s - r.end));
        if (h.status === 'approved') return Object.assign(x, { cat: 'appr', note: 'الفرق ' + diff.toFixed(2) + ' ث' });
        return Object.assign(x, diff <= 0.05 ? { cat: 'same' } : { cat: 'diff', note: 'الفرق ' + diff.toFixed(2) + ' ث' });
      }
      return Object.assign(x, { cat: 'new' });
    });
  }

  window.ADMIN = { openExport, openUpload, _parse: parseFile };
})();
