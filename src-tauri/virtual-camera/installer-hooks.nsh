!include "LogicLib.nsh"

!macro NSIS_HOOK_POSTINSTALL
  nsExec::ExecToLog '"$INSTDIR\virtual-camera\teams_backgrounds_vcam_host.exe" register "$INSTDIR\virtual-camera\teams_backgrounds_vcam.dll"'
  Pop $0
  ${If} $0 != 0
    MessageBox MB_ICONSTOP|MB_OK "Could not register the Teams Backgrounds virtual camera source. The installer will stop; rerun it as an administrator."
    Abort
  ${EndIf}
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  nsExec::ExecToLog '"$INSTDIR\virtual-camera\teams_backgrounds_vcam_host.exe" unregister "$INSTDIR\virtual-camera\teams_backgrounds_vcam.dll"'
  Pop $0
  ${If} $0 != 0
    MessageBox MB_ICONEXCLAMATION|MB_OK "The virtual-camera source could not be unregistered. Windows may keep a stale camera entry until the application is reinstalled."
  ${EndIf}
!macroend
