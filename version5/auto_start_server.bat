@echo off
chcp 65001 >nul

:: 等待系統和 SQL Server 完全啟動
timeout /t 15 /nobreak >nul

cd /d "c:\Users\123\.gemini\antigravity\scratch\CourseSystem"

:: 啟動 Node.js 伺服器（最小化視窗在背景執行）
start /min "學生選課系統-伺服器" node server.js
