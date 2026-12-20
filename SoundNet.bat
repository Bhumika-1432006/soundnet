@echo off
setlocal
cd /d "%~dp0"
title SoundNet
call :findjava
if not defined JDK (
  echo SoundNet needs Java JDK 21 or newer. Get it from https://adoptium.net and run this file again.
  pause
  exit /b 1
)
if /i "%~1"=="test" goto test
echo Building SoundNet...
call :compile || (pause & exit /b 1)
"%JDK%java" -cp build\classes soundnet.Main %*
if errorlevel 1 pause
exit /b

:test
call :compile || exit /b 1
"%JDK%javac" -encoding UTF-8 -cp build\classes -d build\test test\soundnet\*.java || exit /b 1
"%JDK%java" -Dstdout.encoding=UTF-8 -cp build\classes;build\test soundnet.SelfTest
exit /b

:compile
"%JDK%javac" -encoding UTF-8 -d build\classes src\soundnet\*.java || exit /b 1
xcopy /y /q /i web build\classes\web >nul
exit /b

:findjava
set "JDK="
if defined JAVA_HOME if exist "%JAVA_HOME%\bin\javac.exe" set "JDK=%JAVA_HOME%\bin\"
if defined JDK exit /b
for /d %%d in ("%USERPROFILE%\soundnet-jdk\jdk-*") do if exist "%%d\bin\javac.exe" set "JDK=%%d\bin\"
if defined JDK exit /b
where javac >nul 2>nul && for /f "delims=" %%j in ('where javac') do if not defined JDK set "JDK=%%~dpj"
exit /b
