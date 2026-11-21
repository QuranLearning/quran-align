// Data layer — Supabase.  Every page talks to the database only through window.DB.
(function () {
  const C = window.APP_CONFIG;
  const sb = window.supabase.createClient(C.SUPABASE_URL, C.SUPABASE_ANON_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, storageKey: 'qwa-auth' }
  });
  let member = null, members = null;

  // PostgREST returns at most 1000 rows per request -> page through
  async function all(build) {
    let out = [], from = 0;
    for (;;) {
      const { data, error } = await build().range(from, from + 999);
      if (error) throw err(error);
      out = out.concat(data);
      if (data.length < 1000) return out;
      from += 1000;
    }
  }
  function err(e) {
    const m = (e && (e.message || e.error_description)) || String(e);
    if (e && e.code === '40001' || /stale edit/.test(m)) return new Error('STALE: عدّل شخص آخر هذه الكلمة قبل حفظك. أُعيد تحميل الآية — راجع ثم احفظ مرة أخرى.');
    if (e && e.code === '42501' || /row-level security|only reviewers/.test(m)) return new Error('ليست لديك صلاحية لهذا التعديل (الدور أو التكليف لا يسمح).');
    if (/Invalid login credentials/i.test(m)) return new Error('اسم المستخدم أو كلمة السر غير صحيحة.');
    if (/Failed to fetch|NetworkError/i.test(m)) return new Error('تعذّر الاتصال بقاعدة البيانات — تحقّق من الإنترنت.');
    return new Error(m);
  }
  async function q(p) { const { data, error } = await p; if (error) throw err(error); return data; }

  async function loadMember(user) {
    const m = await q(sb.from('members').select('user_id, display_name, role, active').eq('user_id', user.id).maybeSingle());
    if (!m || !m.active) { await sb.auth.signOut(); throw new Error('هذا الحساب غير مفعّل ضمن فريق العمل. تواصل مع المدير.'); }
    return (member = m);
  }

  window.DB = {
    mock: false,
    async signIn(name, password) {
      const key = String(name || '').trim().toLowerCase().replace(/\s+/g, ' ');
      const email = C.USERS[key] || (key.includes('@') ? key : null);
      if (!email) throw new Error('اسم المستخدم غير معروف.');
      const { data, error } = await sb.auth.signInWithPassword({ email, password });
      if (error) throw err(error);
      return loadMember(data.user);
    },
    async signOut() { member = null; members = null; await sb.auth.signOut(); },
    async getMember() {
      if (member) return member;
      const { data } = await sb.auth.getSession();
      if (!data.session) return null;
      try { return await loadMember(data.session.user); } catch (e) { return null; }
    },
    async listMembers() {
      if (!members) members = await q(sb.from('members').select('user_id, display_name, role'));
      return members;
    },
    async listRecitations() {
      return q(sb.from('recitations').select('*').order('sort').order('id'));
    },
    async listJuz() { return q(sb.from('juz_list').select('*').order('juz')); },
    async juzProgress(rid, juz) {
      return all(() => sb.from('verse_progress').select('vid, sura, aya, juz, units, done, approved')
        .eq('recitation_id', rid).eq('juz', juz).order('vid'));
    },
    async loadVerse(rid, vid) {
      const [verse, units, segments] = await Promise.all([
        q(sb.from('verses').select('*').eq('vid', vid).single()),
        q(sb.from('units').select('*').eq('vid', vid).order('pos')),
        q(sb.from('segment_view').select('*').eq('recitation_id', rid).eq('vid', vid).order('rec_n'))
      ]);
      let asr = [];
      if (units.length) {
        try { asr = await q(sb.from('asr_suggestions').select('*').eq('recitation_id', rid).in('unit_id', units.map(u => u.id))); }
        catch (e) { asr = []; }
      }
      return { verse, units, segments, asr };
    },
    // seg = existing row (update with optimistic version check) or null (insert)
    async saveSegment(rid, unitId, seg, fields) {
      if (seg) {
        const { data, error } = await sb.from('segments').update(Object.assign({}, fields, { version: seg.version }))
          .eq('id', seg.id).select();
        if (error) throw err(error);
        if (!data.length) throw err({ code: '42501' });
        return data[0];
      }
      const row = Object.assign({ recitation_id: rid, unit_id: unitId, rec_n: 1, is_primary: true, source: 'human' }, fields);
      const { data, error } = await sb.from('segments').insert(row).select();
      if (error) throw err(error);
      return data[0];
    },
    // make one reading of a word the primary one (one step, same edit rules)
    async setPrimary(segId) { await q(sb.rpc('set_primary', { p_segment: segId })); },
    async deleteSegment(seg) {
      const { data, error } = await sb.from('segments').delete().eq('id', seg.id).select('id');
      if (error) throw err(error);
      if (!data.length) throw err({ code: '42501' });
    },
    // everything needed to export a scope: {juz:[..]} or {sura:n}
    async fetchScope(rid, scope) {
      const f = b => scope.sura ? b.eq('sura', scope.sura) : b.in('juz', scope.juz);
      const [units, segments, audio] = await Promise.all([
        all(() => f(sb.from('unit_view').select('*')).order('vid').order('pos')),
        all(() => f(sb.from('segment_view').select('*').eq('recitation_id', rid)).order('vid').order('pos').order('rec_n')),
        all(() => sb.from('verse_audio').select('vid, file, md5').eq('recitation_id', rid).order('vid'))
      ]);
      return { units, segments, audio };
    },
    // units + human segments + current suggestions of some verses (for the upload preview)
    async unitsFor(rid, vids) {
      const out = { units: [], segments: [], asr: [] };
      for (let i = 0; i < vids.length; i += 120) {
        const part = vids.slice(i, i + 120);
        const [u, s] = await Promise.all([
          all(() => sb.from('unit_view').select('*').in('vid', part).order('vid').order('pos')),
          all(() => sb.from('segment_view').select('id, unit_id, rec_n, start_s, end_s, status, is_primary, vid, pos').eq('recitation_id', rid).in('vid', part))
        ]);
        out.units.push(...u); out.segments.push(...s);
        const ids = u.map(x => x.id);
        for (let j = 0; j < ids.length; j += 300)
          out.asr.push(...await all(() => sb.from('asr_suggestions').select('unit_id, rec_n, start_s, end_s, score').eq('recitation_id', rid).in('unit_id', ids.slice(j, j + 300))));
      }
      return out;
    },
    async upsertSuggestions(rows, onProgress) {
      for (let i = 0; i < rows.length; i += 500) {
        const { error } = await sb.from('asr_suggestions').upsert(rows.slice(i, i + 500), { onConflict: 'recitation_id,unit_id,rec_n' });
        if (error) throw err(error);
        onProgress && onProgress(Math.min(rows.length, i + 500), rows.length);
      }
    },
    audioUrl(rec, vid) { return (rec.audio_base_url || '') + vid + '.mp3'; }
  };
})();
