@echo off
cd /d "%~dp0"
title Testador dxrkProxy
py -m pip install -q -r requirements.txt
if errorlevel 1 (pause & exit /b 1)
start "" https://kvyky.github.io/dxrkproxy/#testar
py app.py
pause
