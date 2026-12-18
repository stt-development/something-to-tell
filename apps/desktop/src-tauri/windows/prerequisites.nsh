; Windows11 supplies UCRT/API sets. VC++ v14 x64 is installed separately by the user.
!include "WordFunc.nsh"
!include "FileFunc.nsh"

; Tauri's generated component-terms page requires an explicit selection, not implicit Next.
LangString STT_WEBVIEW2_ACCEPT 1033 "I accept the Microsoft WebView2 Runtime terms."
LangString STT_WEBVIEW2_ACCEPT 1049 "Принимаю условия Microsoft WebView2 Runtime."
!define MUI_LICENSEPAGE_CHECKBOX
!define MUI_LICENSEPAGE_CHECKBOX_TEXT "$(STT_WEBVIEW2_ACCEPT)"

LangString STT_VC_RUNTIME_REQUIRED 1033 "Microsoft Visual C++ v14 Redistributable (x64) is missing or outdated. Install the latest x64 package from Microsoft, then run this installer again.$\r$\n$\r$\nOpen Microsoft's download page? This installation will stop."
LangString STT_VC_RUNTIME_REQUIRED 1049 "Пакет Microsoft Visual C++ v14 Redistributable (x64) отсутствует или устарел. Установите актуальный пакет x64 от Microsoft и снова запустите этот установщик.$\r$\n$\r$\nОткрыть страницу загрузки Microsoft? Эта установка будет остановлена."

; Read the actual native DLL versions, not an x86 or stale registry installation.
!macro STT_CHECK_VC_DLL FILE
  ClearErrors
  GetDLLVersion "$R6\${FILE}" $R0 $R1
  IfErrors stt_vc_runtime_missing
  IntOp $R2 $R0 >> 16
  IntOp $R2 $R2 & 0xFFFF
  IntOp $R3 $R0 & 0xFFFF
  IntOp $R4 $R1 >> 16
  ; NSIS integers are signed: build numbers above32767 need an unsigned WORD mask.
  IntOp $R4 $R4 & 0xFFFF
  IntOp $R5 $R1 & 0xFFFF
  StrCpy $R0 "$R2.$R3.$R4.$R5"
  ${VersionCompare} $R0 "14.40.33810.0" $R1
  StrCmp $R1 "2" stt_vc_runtime_missing
!macroend

Function STT_CheckVCRuntime
  Push $R0
  Push $R1
  Push $R2
  Push $R3
  Push $R4
  Push $R5
  Push $R6
  ; NSIS3's 32-bit installer must bypass WOW64 filesystem redirection.
  !if ${NSIS_PTR_SIZE} = 4
    StrCpy $R6 "$WINDIR\Sysnative"
  !else
    StrCpy $R6 "$SYSDIR"
  !endif
  !insertmacro STT_CHECK_VC_DLL "vcruntime140.dll"
  !insertmacro STT_CHECK_VC_DLL "vcruntime140_1.dll"
  !insertmacro STT_CHECK_VC_DLL "msvcp140.dll"
  Pop $R6
  Pop $R5
  Pop $R4
  Pop $R3
  Pop $R2
  Pop $R1
  Pop $R0
  Return

stt_vc_runtime_missing:
  Pop $R6
  Pop $R5
  Pop $R4
  Pop $R3
  Pop $R2
  Pop $R1
  Pop $R0
  ; Unattended installation must fail without opening UI or launching a browser.
  IfSilent stt_vc_runtime_exit
  MessageBox MB_ICONEXCLAMATION|MB_YESNO|MB_DEFBUTTON2 "$(STT_VC_RUNTIME_REQUIRED)" IDNO stt_vc_runtime_exit
  ExecShell "open" "https://learn.microsoft.com/en-us/cpp/windows/latest-supported-vc-redist"
stt_vc_runtime_exit:
  SetErrorLevel 1603
  Quit
FunctionEnd

; Match the x64 machine and per-user EdgeUpdate locations used by Tauri.
; A running desktop client already uses this runtime. /UPDATE never installs it.
Function STT_ReadWebviewVersion
  ReadRegStr $R1 HKLM "SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}" "pv"
  StrCmp $R1 "" 0 +2
  ReadRegStr $R1 HKCU "SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}" "pv"
FunctionEnd

Function STT_CheckUnattendedWebviewTerms
  Push $R0
  Push $R1
  ${GetParameters} $R0
  IfSilent stt_webview_terms_required
  ClearErrors
  ${GetOptions} $R0 "/P" $R1
  IfErrors stt_webview_terms_done
stt_webview_terms_required:
  ClearErrors
  ${GetOptions} $R0 "/UPDATE" $R1
  IfErrors stt_webview_fresh
  Call STT_ReadWebviewVersion
  StrCmp $R1 "" stt_webview_terms_rejected
  StrCmp $R1 "0.0.0.0" stt_webview_terms_rejected stt_webview_terms_done
stt_webview_fresh:
  ClearErrors
  StrCpy $R1 ""
  ${GetOptions} $R0 "/ACCEPTWEBVIEW2TERMS=" $R1
  IfErrors stt_webview_terms_rejected
  StrCmp $R1 "1" stt_webview_terms_done
stt_webview_terms_rejected:
  Pop $R1
  Pop $R0
  ; Silent/passive page skipping must not silently accept the supplier agreement.
  SetErrorLevel 1603
  Quit
stt_webview_terms_done:
  ClearErrors
  Pop $R1
  Pop $R0
FunctionEnd

; Hooks are included before Tauri's sections. PREINSTALL runs after WebView2,
; so the consent boundary must be an earlier, mandatory hidden section.
Section "-STT_WebviewTerms"
  Call STT_CheckUnattendedWebviewTerms
SectionEnd

!macro NSIS_HOOK_PREINSTALL
  Call STT_CheckVCRuntime
!macroend
