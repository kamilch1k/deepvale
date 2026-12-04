@echo off
rem Starts Deepvale on http://127.0.0.1:5173 and opens it. Sound starts off: turn it on in Esc > Settings.
cd /d "%~dp0"
if not exist node_modules call npm install
start "" http://127.0.0.1:5173/
call npm run dev
