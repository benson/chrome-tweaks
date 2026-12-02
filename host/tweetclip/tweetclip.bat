@echo off
where py >nul 2>&1
if %errorlevel%==0 (
  py -3 "%~dp0tweetclip.py" %*
  exit /b %errorlevel%
)
if exist "C:\Python313\python.exe" (
  "C:\Python313\python.exe" "%~dp0tweetclip.py" %*
  exit /b %errorlevel%
)
python "%~dp0tweetclip.py" %*
