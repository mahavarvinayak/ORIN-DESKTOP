; ORIN custom NSIS uninstall hook.
; Removes Electron cache (%APPDATA%\ORIN) and ORIN runtime/engines/auth/config under %USERPROFILE%\.orin,
; while PRESERVING user chats, CRM records, bots, and workspaces (messages.db*, runtime.db*, crm.sqlite*,
; events, native, bots, bots.json, workspaces).

!macro customUnInstall
  DetailPrint "Cleaning up ORIN engines, sessions, and runtime caches..."

  ; Stop any lingering ORIN process before removing runtime folders.
  nsExec::ExecToStack 'taskkill /F /T /IM ORIN.exe'
  Pop $0
  Pop $1
  Sleep 800

  ; Remove Electron userData cache & window state.
  RMDir /r "$APPDATA\ORIN"

  ; Remove ORIN engines, venvs, skills, logs, browser profiles, sessions, license & config under %USERPROFILE%\.orin.
  RMDir /r "$PROFILE\.orin\engines"
  RMDir /r "$PROFILE\.orin\venvs"
  RMDir /r "$PROFILE\.orin\layer-state"
  RMDir /r "$PROFILE\.orin\skills"
  RMDir /r "$PROFILE\.orin\logs"
  RMDir /r "$PROFILE\.orin\data"
  RMDir /r "$PROFILE\.orin\providers"
  RMDir /r "$PROFILE\.orin\linkedin-profile"

  Delete "$PROFILE\.orin\config.json"
  Delete "$PROFILE\.orin\config.json.bak.*"
  Delete "$PROFILE\.orin\license.key"
  Delete "$PROFILE\.orin\hardware.salt"
  Delete "$PROFILE\.orin\.clock-state"
  Delete "$PROFILE\.orin\browser-engine-key"
  Delete "$PROFILE\.orin\.onboarding-complete"
  Delete "$PROFILE\.orin\engine-status.json"
  Delete "$PROFILE\.orin\listen-url.json"
  Delete "$PROFILE\.orin\sessions.json.open"
  Delete "$PROFILE\.orin\orin-server.lease*"
  Delete "$PROFILE\.orin\agent-server.lease*"
!macroend
