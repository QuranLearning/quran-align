# Web app — Quran isolated-word alignment (v2)

Static site (HTML/CSS/JS, no build step). Talks to Supabase with the public (anon/publishable) key. Security is enforced by the database rules: invited members only, plus roles.

| Page | What |
|---|---|
| `index.html` | Choose the sheikh and recitation type, test streaming (also shows whether the waveform works for that source), log in |
| `review.html` | Juz' → surah → verse; waveform with all word regions; zoomed editor for the selected word (drag edges, ±10/50 ms, set from cursor); save / save & next; reviewer/admin: approve / reject; re-recitations as tabs |

- `js/config.js`: project URL + public key + login names → e-mails. The service key never goes here.
- `run_local.bat`: run on this PC (`http://localhost:8790`). Add `?mock=1` for test data without the database (password 123456).
- `publish_webapp.bat`: push to `QuranLearning/quran-align` (GitHub Pages).
- `js/vendor/supabase.js`: supabase-js v2 (bundled, no CDN).
- Tested 2026-11-21 in headless Chrome with the test double: login, bad password, streaming test, waveform, ASR proposal, nudge, save, save & next (Enter), stale-edit refusal, visitor read-only, admin approve, re-recitation tabs, source without audio.

Roles: admin (everything), reviewer (edit + approve), annotator (edit in assigned juz'), viewer (listen/read only).

## v2 (2026-11-22)
- **Live checks** (same rules as the old review app): end ≤ start (E1), duration < 150 ms (E2), unusual seconds per letter (W1), overlap with the previous/next word > 50 ms (W3), short gap 5–100 ms (G1), differs from ASR > 0.25 s (A1). Each one shows a one-click fix where possible ("start at the end of the previous word", "stick to the next word"). Red/amber dots on words, verses and surahs; button **⚠ next with issue**. The codes are stored in `segments.flags` on save.
- **Re-recitations**: **+ re-recitation** (click the waveform where the sheikh repeats first), save → it becomes the primary reading ★ (like the old app), **make primary ★**, **delete reading** (admin). Other readings are drawn on the waveform as ↻.
- **Admin only**: **⤓ Export** (current surah / current juz' / all; done+approved or approved only; JSON bundle v1.1 or CSV) and **⤒ Upload ASR results** (JSON/CSV → validation → preview → stored as suggestions). Suggestions appear dashed on the waveform and pre-filled in the editor; button **◌ next with suggestion**.
- Needs DB migration `online/migrations/004_app_v2.sql`.
- Tested 2026-11-22 (headless Chrome, test data): checks + fixes, re-recitation add/primary/delete, export JSON/CSV, upload preview (new/differs/errors/replaces) + upload + validation by a human, A1 info, annotator sees no admin tools.

## v3 (2026-11-23)
- Editor shows **edited by** (`annotated_by`) and **approved by** (`approved_by`) with dates. Filled by the database trigger (migration `005_editor_approver.sql`), back-filled from the change log.
- Export v1.2: per-verse `takes` (speech segments: re-reading / pause ≥ 0.3 s / unaligned words), `complete`, unit `annotated_by`/`approved_by`, `contributors`; CSV adds `take`, `annotated_by`, `approved_by`.
- Export v1.3: `n_isolated_words`; takes as headers with `pos_from/pos_to` (no per-word times inside takes); `take` on every unit and every reading.
