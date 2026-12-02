@echo off
setlocal
set "BAT_PATH=%~dp0tweetclip.bat"
set "JSON_PATH=%~dp0com.bensonperry.tweetclip.json"
set "BAT_PATH_ESCAPED=%BAT_PATH:\=\\%"

> "%JSON_PATH%" (
  echo {
  echo   "name": "com.bensonperry.tweetclip",
  echo   "description": "tweetclip native host",
  echo   "path": "%BAT_PATH_ESCAPED%",
  echo   "type": "stdio",
  echo   "allowed_origins": [
  echo     "chrome-extension://lamoahdhghmkgfeobjpgoblaoedpahjh/"
  echo   ]
  echo }
)

reg add "HKCU\Software\Google\Chrome\NativeMessagingHosts\com.bensonperry.tweetclip" /ve /t REG_SZ /d "%JSON_PATH%" /f
if %errorlevel%==0 (
  echo.
  echo TweetClip native host registered!
  echo Manifest: %JSON_PATH%
) else (
  echo.
  echo Failed to register native host.
)
pause
