; Adapted from deepseek-ai/deepseek-harness/apps/desktop/scripts/installer-directories.nsh.
!include "LogicLib.nsh"
!include "${__FILEDIR__}\installer-errors.nsh"

Var dshFinalDirectory
Var dshNewDirectory
Var dshOldDirectory
Var dshOldMoved
Var dshNewMoved
Var dshRenameRetries
Var dshDirectoryOccupants

; Retry brief sharing/locking races before presenting the existing recovery dialog.
; The caller resets the budget on each explicit user Retry.
!macro dshRenameWithRetry SOURCE DESTINATION
  StrCpy $dshRenameRetries 0
  !define DSH_RENAME_RETRY_LABEL dsh_rename_retry_${__LINE__}
  ${DSH_RENAME_RETRY_LABEL}:
  ClearErrors
  ; The ?e flag returns the error from this call. Reading the last error
  ; after Rename reports a later NSIS call, not the failed move.
  System::Call 'kernel32::MoveFileW(w "${SOURCE}", w "${DESTINATION}") i .R3 ?e'
  Pop $R2
  ${If} $R3 == 0
    ${If} $dshRenameRetries < 5
      IntOp $dshRenameRetries $dshRenameRetries + 1
      Sleep 400
      Goto ${DSH_RENAME_RETRY_LABEL}
    ${EndIf}
    SetErrors
  ${Else}
    StrCpy $R2 0
  ${EndIf}
  !undef DSH_RENAME_RETRY_LABEL
!macroend

!macro dshExtractPayload FILE
  !define DSH_EXTRACT_RETRY_LABEL dsh_extract_retry_${__LINE__}
  ${DSH_EXTRACT_RETRY_LABEL}:
  nsExec::ExecToStack '"$PLUGINSDIR\dsh-7za.exe" x -y -bd -bb0 "-o$INSTDIR" "${FILE}"'
  Pop $R0
  Pop $R1
  ${If} $R0 != 0
    !insertmacro dshRetryInstallError "Could not extract application files (7za exit code: $R0).$\r$\n$\r$\nDestination: $INSTDIR$\r$\n$R1$\r$\n$\r$\nCheck free disk space and write permissions, then choose Retry. Cancel stops installation." "应用文件解压失败（7za 退出码：$R0）。$\r$\n$\r$\n目标目录：$INSTDIR$\r$\n$R1$\r$\n$\r$\n请检查磁盘空间和目录写入权限，然后点击“重试”；“取消”将中止安装。" ${DSH_EXTRACT_RETRY_LABEL}
    Call dshRollbackDirectories
    SetErrorLevel 2
    Quit
  ${EndIf}
  !undef DSH_EXTRACT_RETRY_LABEL
!macroend

!macro dshStageApplication
  StrCpy $dshFinalDirectory $INSTDIR
  System::Call 'ole32::CoCreateGuid(g .r0) i .r1'
  ${If} $1 != 0
    !insertmacro dshInstallErrorText "Could not initialize installation (GUID error: $1). Please run the installer again." "无法初始化安装（GUID 错误码：$1），请重新运行安装程序。"
    MessageBox MB_OK|MB_ICONSTOP "$dshInstallError" /SD IDOK
    SetErrorLevel 2
    Quit
  ${EndIf}
  StrCpy $dshNewDirectory "$INSTDIR.new-$0"
  StrCpy $dshOldDirectory "$INSTDIR.old-$0"
  StrCpy $dshOldMoved ""
  StrCpy $dshNewMoved ""
  dsh_stage_mkdir_retry:
  ClearErrors
  CreateDirectory $dshNewDirectory
  ${If} ${Errors}
    !insertmacro dshRetryInstallError "Could not create the staging directory:$\r$\n$dshNewDirectory$\r$\n$\r$\nCheck free disk space and write permissions, then choose Retry. Cancel stops installation." "无法创建安装暂存目录：$\r$\n$dshNewDirectory$\r$\n$\r$\n请检查磁盘空间和目录写入权限，然后点击“重试”；“取消”将中止安装。" dsh_stage_mkdir_retry
    Call dshRollbackDirectories
    SetErrorLevel 2
    Quit
  ${EndIf}
  File /oname=$PLUGINSDIR\dsh-7za.exe "${DSH_SEVENZIP_PATH}"
  StrCpy $INSTDIR $dshNewDirectory
  SetOutPath $INSTDIR
  !insertmacro installApplicationFiles
  File /oname=7zip-installer-LICENSE.txt "${DSH_SEVENZIP_LICENSE_DIR}\LICENSE.txt"
  File /oname=7zip-installer-COPYING.txt "${DSH_SEVENZIP_LICENSE_DIR}\COPYING"
  !ifdef UNINSTALLER_ICON
    File /oname=uninstallerIcon.ico "${UNINSTALLER_ICON}"
  !endif
  StrCpy $INSTDIR $dshFinalDirectory
  SetOutPath $PLUGINSDIR
!macroend

Function .onGUIEnd
  Call dshCleanupDirectories
FunctionEnd

Function dshCleanupDirectories
  ${If} $dshFinalDirectory != ""
    Call dshRollbackDirectories
  ${EndIf}
FunctionEnd

; Rollback touches only this installer's unique staging and backup paths.
Function dshRollbackDirectories
  SetOutPath $PLUGINSDIR
  ${If} $dshNewMoved == "1"
    RMDir /r "\\?\$dshFinalDirectory"
    StrCpy $dshNewMoved ""
  ${EndIf}
  ${If} $dshOldMoved == "1"
    ClearErrors
    Rename $dshOldDirectory $dshFinalDirectory
    ${If} ${Errors}
      DetailPrint "Old application retained at $dshOldDirectory"
      Return
    ${EndIf}
    StrCpy $dshOldMoved ""
  ${EndIf}
  ${If} $dshNewDirectory != ""
    RMDir /r "\\?\$dshNewDirectory"
  ${EndIf}
  StrCpy $INSTDIR $dshFinalDirectory
FunctionEnd

; Double single quotes so an install path can be a PowerShell single-quoted literal.
; Result is $R9. $R7 and $R8 are scratch registers.
Function dshEscapePowerShellLiteral
  StrCpy $R9 ""
  StrCpy $R8 0
  dsh_ps_escape:
  StrCpy $R7 $dshFinalDirectory 1 $R8
  ${If} $R7 == ""
    Return
  ${EndIf}
  ${If} $R7 == "'"
    StrCpy $R9 "$R9''"
  ${Else}
    StrCpy $R9 "$R9$R7"
  ${EndIf}
  IntOp $R8 $R8 + 1
  Goto dsh_ps_escape
FunctionEnd

; A Computer Use helper can keep running from the old directory after the app
; exits. Wait for processes whose executable is inside that directory to exit,
; then stop only those processes. The trailing separator avoids a sibling
; directory that only shares the prefix. Escape PowerShell's PID as $$pid.
; A single dollar sign is an NSIS variable, and makensis treats the unknown
; name "pid" as an error. Do not stop helpers by image name: another product
; on this machine can own an executable with the same file name.
Function dshReleaseInstallDirectory
  nsExec::Exec `"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -Command "exit 0"`
  Pop $R0
  ${If} $R0 != 0
    DetailPrint "PowerShell is unavailable; leaving processes in $dshFinalDirectory for the installer dialog"
    Return
  ${EndIf}
  Call dshEscapePowerShellLiteral
  StrCpy $R1 0
  dsh_release_wait:
  nsExec::Exec `"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -Command "$$found = $$false; try { $$found = @(Get-CimInstance -ClassName Win32_Process | ? { $$_.Path -and $$_.Path.StartsWith('$R9' + '\', 'OrdinalIgnoreCase') -and $$_.ProcessId -ne $$pid }).Count -gt 0 } catch { exit 2 }; if ($$found) { exit 0 } else { exit 3 }"`
  Pop $R0
  ${If} $R0 == 3
    Return
  ${EndIf}
  ${If} $R0 != 0
    DetailPrint "Could not query processes using $dshFinalDirectory (PowerShell exit $R0)"
    Return
  ${EndIf}
  IntOp $R1 $R1 + 1
  ${If} $R1 > 15
    DetailPrint "Processes are still using $dshFinalDirectory"
    Return
  ${EndIf}
  ; The first five seconds are a voluntary exit. Only then stop processes
  ; whose executable is still inside this install directory.
  ${If} $R1 > 5
    DetailPrint "Stopping processes still using $dshFinalDirectory"
    nsExec::Exec `"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -Command "Get-CimInstance -ClassName Win32_Process | ? { $$_.Path -and $$_.Path.StartsWith('$R9' + '\', 'OrdinalIgnoreCase') -and $$_.ProcessId -ne $$pid } | % { Stop-Process -Id $$_.ProcessId -Force -ErrorAction SilentlyContinue }"`
    Pop $R0
  ${Else}
    DetailPrint "Waiting for processes using $dshFinalDirectory to exit"
  ${EndIf}
  Sleep 1000
  Goto dsh_release_wait
FunctionEnd

Function dshDescribeDirectoryOccupants
  StrCpy $dshDirectoryOccupants ""
  Call dshEscapePowerShellLiteral
  nsExec::ExecToStack `"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -Command "$$rows = @(Get-CimInstance -ClassName Win32_Process | ? { $$_.Path -and $$_.Path.StartsWith('$R9' + '\', 'OrdinalIgnoreCase') -and $$_.ProcessId -ne $$pid } | Select-Object -First 5); if ($$rows.Count -eq 0) { exit 3 }; $$rows | % { $$_.Name + ' (' + $$_.ProcessId + ')' }; exit 0"`
  Pop $R0
  Pop $R1
  ${If} $R0 == 0
  ${AndIf} $R1 != ""
    ${If} $LANGUAGE == 2052
      StrCpy $dshDirectoryOccupants "仍在占用该目录的进程：$\r$\n$R1"
    ${Else}
      StrCpy $dshDirectoryOccupants "Still using this directory:$\r$\n$R1"
    ${EndIf}
    Return
  ${EndIf}
  ${If} $R0 == 3
    Return
  ${EndIf}
  ${If} $LANGUAGE == 2052
    StrCpy $dshDirectoryOccupants "无法列出占用进程。请在任务管理器中结束 dsh-cua-windows.exe、dsh-cua-animator.exe 和 dsh-app-cast-helper.exe。"
  ${Else}
    StrCpy $dshDirectoryOccupants "Could not list the processes using this directory. Close dsh-cua-windows.exe, dsh-cua-animator.exe, and dsh-app-cast-helper.exe in Task Manager."
  ${EndIf}
FunctionEnd

Function dshPromoteDirectories
  ; SetOutPath keeps a directory handle open. Release it before either rename.
  SetOutPath $PLUGINSDIR
  ClearErrors
  StrCpy $dshDirectoryOccupants ""
  ${If} ${FileExists} "$dshFinalDirectory\*.*"
    dsh_backup_retry:
    Call dshReleaseInstallDirectory
    !insertmacro dshRenameWithRetry $dshFinalDirectory $dshOldDirectory
    ${If} ${Errors}
      Call dshDescribeDirectoryOccupants
      !insertmacro dshRetryInstallError "Could not back up the installed version (Windows error: $R2).$\r$\n$\r$\nSource: $dshFinalDirectory$\r$\nBackup: $dshOldDirectory$\r$\n$\r$\nClose the application and programs using this directory, then choose Retry. Cancel stops installation." "无法备份旧版本目录（Windows 错误码：$R2）。$\r$\n$\r$\n源目录：$dshFinalDirectory$\r$\n备份目录：$dshOldDirectory$\r$\n$\r$\n请关闭应用及占用该目录的程序，然后点击“重试”；“取消”将中止安装。" dsh_backup_retry
      Call dshRollbackDirectories
      SetErrors
      Return
    ${EndIf}
    StrCpy $dshOldMoved "1"
  ${Else}
    RMDir $dshFinalDirectory
  ${EndIf}
  dsh_promote_retry:
  Call dshReleaseInstallDirectory
  !insertmacro dshRenameWithRetry $dshNewDirectory $dshFinalDirectory
  ${If} ${Errors}
    Call dshDescribeDirectoryOccupants
    !insertmacro dshRetryInstallError "Could not move the new version into place (Windows error: $R2).$\r$\n$\r$\nSource: $dshNewDirectory$\r$\nDestination: $dshFinalDirectory$\r$\n$\r$\nClose programs using these directories and check write permissions, then choose Retry. Cancel stops installation; any previous version is restored if possible." "无法将新版本移到正式安装目录（Windows 错误码：$R2）。$\r$\n$\r$\n源目录：$dshNewDirectory$\r$\n正式目录：$dshFinalDirectory$\r$\n$\r$\n请关闭占用目录的程序并检查写入权限，然后点击“重试”；“取消”将中止安装，并尝试恢复旧版本。" dsh_promote_retry
    Call dshRollbackDirectories
    SetErrors
    Return
  ${EndIf}
  StrCpy $dshNewMoved "1"
  SetOutPath $dshFinalDirectory
  ClearErrors
FunctionEnd

!macro dshFinishDirectories
  StrCpy $dshNewMoved ""
  ${If} $dshOldMoved == "1"
    RMDir /r "\\?\$dshOldDirectory"
    StrCpy $dshOldMoved ""
  ${EndIf}
!macroend
