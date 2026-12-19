; ORIN custom NSIS uninstall hook.
; Only runs on genuine uninstall (skipped during auto-updates via ${isUpdated}).
; Removes Electron cache (%APPDATA%\ORIN) and ORIN runtime/engines/auth/config under
; both %USERPROFILE%\.orin and (for custom-drive installs) the sibling <parent>\ORIN-data folder,
; while PRESERVING user chats, CRM records, bots, and workspaces (messages.db*, runtime.db*, crm.sqlite*,
; events, native, bots, bots.json, workspaces).

!macro _OrinCleanRuntimeDir TARGET
  ${If} ${FileExists} "${TARGET}\*.*"
    RMDir /r "${TARGET}\engines"
    RMDir /r "${TARGET}\venvs"
    RMDir /r "${TARGET}\uv-cache"
    RMDir /r "${TARGET}\layer-state"
    RMDir /r "${TARGET}\skills"
    RMDir /r "${TARGET}\logs"
    RMDir /r "${TARGET}\data"
    RMDir /r "${TARGET}\providers"
    RMDir /r "${TARGET}\linkedin-profile"
    Delete "${TARGET}\config.json"
    Delete "${TARGET}\config.json.bak.*"
    Delete "${TARGET}\license.key"
    Delete "${TARGET}\hardware.salt"
    Delete "${TARGET}\.clock-state"
    Delete "${TARGET}\browser-engine-key"
    Delete "${TARGET}\.onboarding-complete"
    Delete "${TARGET}\engine-status.json"
    Delete "${TARGET}\listen-url.json"
    Delete "${TARGET}\sessions.json.open"
    Delete "${TARGET}\orin-server.lease*"
    Delete "${TARGET}\agent-server.lease*"
  ${EndIf}
!macroend

!macro customUnInstall
  ${ifNot} ${isUpdated}
    DetailPrint "Cleaning up ORIN engines, sessions, and runtime caches..."

    ; Stop any lingering ORIN or uv process before removing runtime folders.
    nsExec::ExecToStack 'taskkill /F /T /IM ORIN.exe'
    Pop $0
    Pop $1
    nsExec::ExecToStack 'taskkill /F /T /IM uv.exe'
    Pop $0
    Pop $1
    Sleep 800

    ; Remove Electron userData cache & window state.
    RMDir /r "$APPDATA\ORIN"

    ; Clean runtime/engines/auth/config from default profile data folder.
    !insertmacro _OrinCleanRuntimeDir "$PROFILE\.orin"

    ; Clean sibling ORIN-data folder for custom-drive installs (e.g. D:\Programs\ORIN -> D:\Programs\ORIN-data).
    StrCpy $R8 "$INSTDIR"
    StrLen $R7 $R8
    ${If} $R7 > 3
      IntOp $R6 $R7 - 1
      StrCpy $R5 $R8 1 $R6
      ${If} $R5 == "\"
        StrCpy $R8 $R8 $R6
        StrLen $R7 $R8
      ${EndIf}
    ${EndIf}
    ${DoWhile} $R7 > 0
      IntOp $R7 $R7 - 1
      StrCpy $R6 $R8 1 $R7
      ${If} $R6 == "\"
        StrCpy $R8 $R8 $R7
        ${ExitDo}
      ${EndIf}
    ${Loop}
    ${If} $R8 != ""
      !insertmacro _OrinCleanRuntimeDir "$R8\ORIN-data"
    ${EndIf}
  ${endIf}
!macroend
