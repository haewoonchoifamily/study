@echo off
rem 관리자 권한으로 허용목록 메뉴를 엽니다. 이 파일을 바탕화면에 바로가기로 만들어 두고 더블클릭하세요.
powershell -NoProfile -ExecutionPolicy Bypass -Command "Start-Process powershell -Verb RunAs -ArgumentList '-NoExit','-ExecutionPolicy','Bypass','-File','%~dp0AllowlistFirewall.ps1'"
