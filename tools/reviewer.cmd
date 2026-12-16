@echo off
rem The reviewer: every film with rendered parts, part by part, with a pass/revise verdict on each.
cd /d "%~dp0..\apps\claude-remotion"
start "" http://127.0.0.1:5199
node scripts\serve-reviewer.mjs
