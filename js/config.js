// ===== Quran word alignment — web app settings =====
// The project URL and the publishable (anon) key are PUBLIC by design: security comes from the
// database rules (invite-only members, roles). NEVER put the service_role key or the DB password here.
window.APP_CONFIG = {
  SUPABASE_URL: 'https://smkglidbplidhrssbywn.supabase.co',
  SUPABASE_ANON_KEY: 'sb_publishable_vIO24u-90E4eY21L3tBJtw_GMXSL7k9',

  // name typed at login -> account e-mail in Supabase (Authentication -> Users)
  USERS: {
    'admin': 'admin@example.com',
    'ahmad hisham': 'ahmad.hisham@example.com',
    'visitor': 'visitor@example.com'
  },

  // verse used by the "test streaming" button on the first page
  TEST_VERSE: '078001',

  STYLE_LABELS: { murattal: 'مرتل', mujawwad: 'مجود', muallim: 'معلم' },
  ROLE_LABELS: { admin: 'مدير', reviewer: 'مراجع', annotator: 'محرر', viewer: 'زائر (عرض فقط)' }
};
