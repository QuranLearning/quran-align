// Loads the data layer (real Supabase, or the in-memory test double with ?mock=1), then the page script.
(function () {
  const qs = new URLSearchParams(location.search);
  if (qs.has('mock')) sessionStorage.setItem('qwa_mock', qs.get('mock') === '0' ? '' : '1');
  const mock = !!sessionStorage.getItem('qwa_mock');
  const page = document.currentScript.dataset.page;
  const files = mock ? ['js/mock_data.js', 'js/db_mock.js'] : ['js/vendor/supabase.js', 'js/db.js'];
  files.push('js/common.js');
  if (page === 'review') files.push('js/admin.js');
  files.push('js/' + page + '.js');
  (function next(i) {
    if (i >= files.length) return;
    const s = document.createElement('script');
    s.src = files[i] + '?v=4';
    s.onload = () => next(i + 1);
    s.onerror = () => { document.body.innerHTML = '<p style="padding:2em">تعذّر تحميل ' + files[i] + '</p>'; };
    document.head.appendChild(s);
  })(0);
})();
