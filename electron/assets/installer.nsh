; Custom steps for the electron-builder NSIS installer (assisted mode).
;
; - Always installs for the current user (same place as 0.2.0), so the previous
;   version is found and uninstalled, and the "who is this for" page is skipped.
; - Shows the details panel and sets up Vision search after copying the app:
;   Python, the search libraries (CUDA only with an NVIDIA GPU) and the SigLIP
;   model, all into %LOCALAPPDATA%\ProjectExplorer (kept across updates).

!macro customHeader
  ShowInstDetails show
!macroend

!macro customInstallMode
  StrCpy $isForceCurrentInstall "1"
!macroend

!macro customInstall
  DetailPrint "Setting up Vision search (Python, libraries and the SigLIP model)."
  DetailPrint "The first time this downloads several GB and can take a while..."

  ; The installer is 32-bit: Sysnative reaches the 64-bit PowerShell (and nvidia-smi).
  StrCpy $R0 "$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe"
  IfFileExists $R0 +2 0
    StrCpy $R0 "$WINDIR\System32\WindowsPowerShell\v1.0\powershell.exe"

  nsExec::ExecToLog '"$R0" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$INSTDIR\resources\vision-service\runtime\setup.ps1" -ServiceDir "$INSTDIR\resources\vision-service"'
  Pop $R1
  StrCmp $R1 "0" visionSetupDone 0
    DetailPrint "Vision search setup failed ($R1). Log: %LOCALAPPDATA%\ProjectExplorer\runtime\setup.log"
    MessageBox MB_OK|MB_ICONEXCLAMATION "Project Explorer is installed, but Vision search could not be set up (check the internet connection).$\r$\n$\r$\nRun this installer again to retry. Details: %LOCALAPPDATA%\ProjectExplorer\runtime\setup.log" /SD IDOK
  visionSetupDone:
!macroend
