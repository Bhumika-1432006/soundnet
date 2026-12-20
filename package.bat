@echo off
rem Makes dist\SoundNet, a folder that runs on any 64-bit Windows laptop without installing Java.
rem Usage: package.bat "C:\path\to\jdk"
setlocal
cd /d "%~dp0"
set "BIN=%~1\bin\"
if "%~1"=="" set "BIN=%JAVA_HOME%\bin\"
"%BIN%javac" -encoding UTF-8 -d build\classes src\soundnet\*.java || exit /b 1
xcopy /y /q /i web build\classes\web >nul
if exist dist\SoundNet rmdir /s /q dist\SoundNet
mkdir dist\SoundNet
"%BIN%jar" --create --file dist\SoundNet\soundnet.jar --main-class soundnet.Main -C build\classes . || exit /b 1
"%BIN%jlink" --add-modules java.desktop,jdk.httpserver --strip-debug --no-header-files --no-man-pages --output dist\SoundNet\java || exit /b 1
(
  echo @echo off
  echo cd /d "%%~dp0"
  echo title SoundNet
  echo java\bin\java.exe -jar soundnet.jar
  echo if errorlevel 1 pause
) > dist\SoundNet\SoundNet.bat
echo Done: dist\SoundNet\SoundNet.bat
