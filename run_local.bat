@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo ============================================================
echo   Quran word alignment - web app on this PC
echo   http://localhost:8790/            (real Supabase database)
echo   http://localhost:8790/?mock=1     (test data, no database)
echo   Close this window to stop.
echo ============================================================
start "" http://localhost:8790/
where python >nul 2>nul && (python -m http.server 8790 & goto :eof)
py -3 -m http.server 8790
