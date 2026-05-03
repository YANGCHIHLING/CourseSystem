@echo off
title Course System Startup
cd /d "%~dp0"

echo ========================================
echo     Student Course System - Startup
echo ========================================
echo.

:: 1. Check Node.js
echo [1/2] Checking Node.js environment...
where node >nul 2>nul
if %errorlevel% neq 0 (
    echo Error: Node.js is not installed or not in PATH.
    echo Please install Node.js from https://nodejs.org/
    pause
    exit /b 1
)
node -v
echo.

:: 2. Start Server
echo [2/2] Starting Server...
:: Use 'start' to open a new window for the server
start "Student Course System - Server" node server.js
echo.

:: 3. Wait and Open Browser
echo Waiting for server to initialize...
timeout /t 3 /nobreak >nul

echo Opening browser at http://localhost:3002
start http://localhost:3002?fresh=1

echo.
echo ========================================
echo   System is now running!
echo   Please DO NOT close the Server window.
echo ========================================
echo.
echo Press any key to close this startup window...
pause >nul

