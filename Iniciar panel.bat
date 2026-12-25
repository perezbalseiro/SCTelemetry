@echo off
setlocal
chcp 65001 >nul
title SC Telemetry - Panel de nave
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo No encuentro Node.js. Instalalo desde https://nodejs.org y vuelve a abrir este lanzador.
  pause
  exit /b 1
)

if not exist "node_modules\" (
  echo Primera vez: instalando dependencias, tarda un poco...
  call npm install
  if errorlevel 1 (
    echo Fallo npm install. Revisa el mensaje de arriba.
    pause
    exit /b 1
  )
)

:menu
echo.
echo ===========================================
echo    SC Telemetry - Panel de nave
echo ===========================================
echo   1. Demo (juego simulado)
echo   2. Juego real
echo   3. Cambiar la passphrase guardada y arrancar
echo   4. Reinstalar dependencias
echo   5. Salir
echo.
choice /c 12345 /n /m "Elige una opcion [1-5]: "
if errorlevel 5 exit /b 0
if errorlevel 4 goto reinstall
if errorlevel 3 goto realpass
if errorlevel 2 goto real
if errorlevel 1 goto demo

:demo
echo Arrancando la demo. Cierra esta ventana o pulsa Ctrl+C para pararla.
call npm run demo
goto fin

:real
set "SC_TELEMETRY_PASSPHRASE="
if exist "passphrase.txt" (
  set /p SC_TELEMETRY_PASSPHRASE=<"passphrase.txt"
  echo Usando la passphrase guardada en passphrase.txt
) else (
  echo No hay passphrase.txt; se buscara en el perfil del juego.
)
echo Arrancando el panel con el juego real. Ctrl+C para pararlo.
call npm start
goto fin

:realpass
set "PASS="
set /p "PASS=Pega la nueva Game Telemetry Passphrase: "
if "%PASS%"=="" goto menu
>"passphrase.txt" (echo %PASS%)
echo Passphrase guardada en passphrase.txt
goto real

:reinstall
call npm install
goto menu

:fin
echo.
echo El panel se ha detenido.
pause
goto menu
