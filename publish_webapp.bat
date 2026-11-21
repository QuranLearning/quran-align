@echo off
if not "%~1"=="__inner" (
  cmd /k ""%~f0" __inner"
  exit /b
)
chcp 65001 >nul
setlocal
cd /d "%~dp0"
set "REPO_URL=https://github.com/QuranLearning/quran-align.git"
echo ============================================================
echo   Publish the web app to GitHub Pages
echo   Repo : %REPO_URL%
echo ============================================================
set "GIT=git"
where git >nul 2>nul || (if exist "C:\Program Files\Git\cmd\git.exe" set "GIT=C:\Program Files\Git\cmd\git.exe")
findstr /C:"YOUR-PROJECT-REF" js\config.js >nul && ( echo *** js\config.js still has the placeholder project URL - fill it first *** & goto end )
if not exist ".git" "%GIT%" init -q
"%GIT%" config core.autocrlf false
"%GIT%" remote get-url origin >nul 2>nul || "%GIT%" remote add origin %REPO_URL%
"%GIT%" fetch -q origin 2>nul
"%GIT%" rev-parse --verify origin/main >nul 2>nul && "%GIT%" reset -q origin/main
"%GIT%" add -A
"%GIT%" -c user.name="QuranLearning" -c user.email="noreply@github.com" commit -q -m "Update web app"
"%GIT%" branch -M main
"%GIT%" push --progress -u origin main
if errorlevel 1 ( echo *** UPLOAD FAILED - copy this window's text to Claude *** & goto end )
echo.
echo   DONE. First time only: repo Settings - Pages - Branch main / (root) - Save
echo   App: https://quranlearning.github.io/quran-align/
:end
echo.
endlocal
