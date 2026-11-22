// In-memory test double of js/db.js (open any page with ?mock=1). Same API, same permission rules (simplified).
(function () {
  const D = window.MOCK_DATA;
  const USERS = {
    'admin':        { user_id: 'u-admin', display_name: 'admin', role: 'admin', active: true },
    'ahmad hisham': { user_id: 'u-ahmad', display_name: 'Ahmad Hisham', role: 'annotator', active: true },
    'visitor':      { user_id: 'u-visit', display_name: 'visitor', role: 'viewer', active: true }
  };
  const RECS = [
    { id: 'husary-hafs-murattal-64kbps', reciter_ar: 'محمود خليل الحصري', reciter_en: 'Mahmoud Khalil Al-Husary', style: 'murattal', audio_base_url: 'test_audio/', source: 'own', sort: 1 },
    { id: 'minshawy-hafs-murattal-128kbps', reciter_ar: 'محمد صديق المنشاوي', reciter_en: 'Al-Minshawi', style: 'murattal', audio_base_url: 'https://everyayah.com/data/Minshawy_Murattal_128kbps/', source: 'everyayah', sort: 10 },
    { id: 'minshawy-hafs-mujawwad-192kbps', reciter_ar: 'محمد صديق المنشاوي', reciter_en: 'Al-Minshawi', style: 'mujawwad', audio_base_url: 'https://everyayah.com/data/Minshawy_Mujawwad_192kbps/', source: 'everyayah', sort: 11 },
    { id: 'alafasy-hafs-murattal-128kbps', reciter_ar: 'مشاري راشد العفاسي', reciter_en: 'Alafasy', style: 'murattal', audio_base_url: 'https://everyayah.com/data/Alafasy_128kbps/', source: 'everyayah', sort: 30 }
  ];
  const ASSIGNED_JUZ = { 'u-ahmad': [26, 27, 28, 29, 30] };
  let member = JSON.parse(sessionStorage.getItem('qwa_mock_member') || 'null');
  let nextId = 100000;
  const delay = (v) => new Promise(r => setTimeout(() => r(JSON.parse(JSON.stringify(v))), 30));
  const unit = id => D.units.find(u => u.id === id);
  const verseOf = vid => D.verses.find(v => v.vid === vid);
  const store = JSON.parse(sessionStorage.getItem('qwa_mock_segments') || 'null');
  if (store) D.segments = store;
  const astore = JSON.parse(sessionStorage.getItem('qwa_mock_asr') || 'null');
  if (astore) D.asr = astore;
  D.asr.forEach(a => { if (a.rec_n == null) a.rec_n = 1; });
  const persist = () => { sessionStorage.setItem('qwa_mock_segments', JSON.stringify(D.segments)); sessionStorage.setItem('qwa_mock_asr', JSON.stringify(D.asr)); };
  const DONE = ['done', 'reviewed', 'approved'];
  const unitRow = u => { const v = verseOf(u.vid); return Object.assign({}, u, { sura: v.sura, aya: v.aya, juz: v.juz, verse_text: v.text, n_words: v.n_words }); };
  const segRow = s => { const u = unit(s.unit_id), v = verseOf(u.vid); return Object.assign({}, s, { vid: u.vid, pos: u.pos, sura: v.sura, aya: v.aya, juz: v.juz, text: u.text, word_from: u.word_from, word_to: u.word_to }); };
  const canWrite = (rid, unitId) => {
    const role = member && member.role;
    return role === 'admin' || role === 'reviewer' ||
      (role === 'annotator' && rid === 'husary-hafs-murattal-64kbps' && (ASSIGNED_JUZ[member.user_id] || []).includes(verseOf(unit(unitId).vid).juz));
  };

  window.DB = {
    mock: true,
    async signIn(name, password) {
      const m = USERS[String(name || '').trim().toLowerCase().replace(/\s+/g, ' ')];
      if (!m) throw new Error('اسم المستخدم غير معروف.');
      if (password !== '123456') throw new Error('اسم المستخدم أو كلمة السر غير صحيحة.');
      member = m; sessionStorage.setItem('qwa_mock_member', JSON.stringify(m));
      return delay(m);
    },
    async signOut() { member = null; sessionStorage.removeItem('qwa_mock_member'); },
    async getMember() { return member; },
    async listMembers() { return delay(Object.values(USERS)); },
    async listRecitations() { return delay(RECS); },
    async listJuz() {
      const by = {};
      D.verses.forEach(v => { (by[v.juz] = by[v.juz] || { juz: v.juz, verses: 0, first_sura: v.sura, last_sura: v.sura }).verses++; by[v.juz].last_sura = v.sura; });
      return delay(Object.values(by).sort((a, b) => a.juz - b.juz));
    },
    async juzProgress(rid, juz) {
      const out = D.verses.filter(v => v.juz === juz).map(v => {
        const us = D.units.filter(u => u.vid === v.vid);
        const ss = member ? D.segments.filter(s => s.recitation_id === rid && s.is_primary && us.some(u => u.id === s.unit_id)) : [];
        let issues = 0, prevEnd = null;
        us.slice().sort((a, b) => a.pos - b.pos).forEach(u => {
          const p = ss.find(s => s.unit_id === u.id);
          if (p && p.start_s != null) {
            if (p.end_s <= p.start_s || (prevEnd != null && (p.start_s < prevEnd - 0.05 || (p.start_s - prevEnd > 0.005 && p.start_s - prevEnd < 0.1)))) issues++;
          }
          prevEnd = p ? p.end_s : null;
        });
        const asr_todo = member ? us.filter(u => D.asr.some(a => a.recitation_id === rid && a.unit_id === u.id) && !ss.some(s => s.unit_id === u.id && DONE.includes(s.status))).length : 0;
        return { vid: v.vid, sura: v.sura, aya: v.aya, juz: v.juz, units: us.length,
                 done: ss.filter(s => DONE.includes(s.status)).length,
                 approved: ss.filter(s => s.status === 'approved').length, issues, asr_todo };
      });
      return delay(out);
    },
    async loadVerse(rid, vid) {
      const units = D.units.filter(u => u.vid === vid).sort((a, b) => a.pos - b.pos);
      const ids = units.map(u => u.id);
      const segments = member ? D.segments.filter(s => s.recitation_id === rid && ids.includes(s.unit_id))
        .map(s => Object.assign({}, s, { vid, pos: unit(s.unit_id).pos })) : [];
      const asr = member ? D.asr.filter(a => a.recitation_id === rid && ids.includes(a.unit_id)) : [];
      return delay({ verse: verseOf(vid), units, segments, asr });
    },
    async saveSegment(rid, unitId, seg, fields) {
      await delay(0);
      const role = member && member.role;
      const juz = verseOf(unit(unitId).vid).juz;
      const canWrite = role === 'admin' || role === 'reviewer' ||
        (role === 'annotator' && rid === 'husary-hafs-murattal-64kbps' && (ASSIGNED_JUZ[member.user_id] || []).includes(juz));
      if (!canWrite) throw new Error('ليست لديك صلاحية لهذا التعديل (الدور أو التكليف لا يسمح).');
      if (fields.status === 'approved' && !['admin', 'reviewer'].includes(role)) throw new Error('ليست لديك صلاحية لهذا التعديل (الدور أو التكليف لا يسمح).');
      if (fields.end_s != null && fields.start_s != null && fields.end_s <= fields.start_s) throw new Error('نهاية الكلمة يجب أن تكون بعد بدايتها.');
      const now = new Date().toISOString();
      if (seg) {
        const cur = D.segments.find(s => s.id === seg.id);
        if (cur.status === 'approved' && role === 'annotator') throw new Error('ليست لديك صلاحية لهذا التعديل (الدور أو التكليف لا يسمح).');
        if (cur.version !== seg.version) throw new Error('STALE: عدّل شخص آخر هذه الكلمة قبل حفظك. أُعيد تحميل الآية — راجع ثم احفظ مرة أخرى.');
        const timesChanged = (fields.start_s != null && fields.start_s !== cur.start_s) || (fields.end_s != null && fields.end_s !== cur.end_s);
        const wasAppr = cur.status === 'approved';
        Object.assign(cur, fields, { version: cur.version + 1, updated_by: member.user_id, updated_at: now });
        if (timesChanged && cur.start_s != null) Object.assign(cur, { annotated_by: member.user_id, annotated_at: now });
        if (cur.status === 'approved' && (!wasAppr || timesChanged)) Object.assign(cur, { approved_by: member.user_id, approved_at: now });
        if (cur.status !== 'approved') Object.assign(cur, { approved_by: null, approved_at: null });
        persist(); return delay(cur);
      }
      const row = Object.assign({ id: nextId++, recitation_id: rid, unit_id: unitId, rec_n: 1, is_primary: true, source: 'human',
        status: 'draft', flags: [], version: 1, updated_by: member.user_id, updated_at: now,
        annotated_by: member.user_id, annotated_at: now }, fields);
      if (row.status === 'approved') Object.assign(row, { approved_by: member.user_id, approved_at: now });
      D.segments.push(row); persist(); return delay(row);
    },
    async setPrimary(segId) {
      await delay(0);
      const t = D.segments.find(s => s.id === segId);
      if (!canWrite(t.recitation_id, t.unit_id)) throw new Error('ليست لديك صلاحية لهذا التعديل (الدور أو التكليف لا يسمح).');
      D.segments.filter(s => s.recitation_id === t.recitation_id && s.unit_id === t.unit_id).forEach(s => {
        const want = s.id === segId; if (s.is_primary !== want) { s.is_primary = want; s.version++; }
      });
      persist();
    },
    async deleteSegment(seg) {
      await delay(0);
      if (!member || member.role !== 'admin') throw new Error('ليست لديك صلاحية لهذا التعديل (الدور أو التكليف لا يسمح).');
      D.segments = D.segments.filter(s => s.id !== seg.id); persist();
    },
    async fetchScope(rid, scope) {
      const vs = D.verses.filter(v => scope.sura ? v.sura === scope.sura : scope.juz.includes(v.juz)).map(v => v.vid);
      return delay({
        units: D.units.filter(u => vs.includes(u.vid)).map(unitRow),
        segments: member ? D.segments.filter(s => s.recitation_id === rid && vs.includes(unit(s.unit_id).vid)).map(segRow) : [],
        audio: vs.map(vid => ({ vid, file: vid + '.mp3', md5: null }))
      });
    },
    async unitsFor(rid, vids) {
      const us = D.units.filter(u => vids.includes(u.vid));
      const ids = us.map(u => u.id);
      return delay({ units: us.map(unitRow), segments: D.segments.filter(s => s.recitation_id === rid && ids.includes(s.unit_id)).map(segRow),
                     asr: D.asr.filter(a => a.recitation_id === rid && ids.includes(a.unit_id)) });
    },
    async upsertSuggestions(rows, onProgress) {
      await delay(0);
      if (!member || member.role !== 'admin') throw new Error('ليست لديك صلاحية لهذا التعديل (الدور أو التكليف لا يسمح).');
      rows.forEach(r => {
        const k = D.asr.findIndex(a => a.recitation_id === r.recitation_id && a.unit_id === r.unit_id && a.rec_n === r.rec_n);
        if (k >= 0) D.asr[k] = Object.assign(D.asr[k], r); else D.asr.push(Object.assign({}, r));
      });
      persist(); onProgress && onProgress(rows.length, rows.length);
    },
    // test hook: simulate another person editing (for the stale-edit test)
    _bump(segId) { const s = D.segments.find(x => x.id === segId); s.version++; persist(); },
    audioUrl(rec, vid) { return (rec.audio_base_url || '') + vid + '.mp3'; }
  };
})();
