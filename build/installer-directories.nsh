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
Var dshReleaseCode

; Error 5 (access denied) and 32 (sharing violation) are often a scanner or
; indexer holding the directory. The same rename succeeds a few seconds later,
; which is what the Retry button was doing by hand. Wait about 12 seconds
; before the dialog. An existing destination cannot become free by waiting.
; The caller resets this budget on each explicit user Retry.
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
    ${If} $R2 == 5
    ${OrIf} $R2 == 32
      ${IfNot} ${FileExists} "${DESTINATION}"
      ${AndIf} $dshRenameRetries < 15
        IntOp $dshRenameRetries $dshRenameRetries + 1
        DetailPrint "Directory is busy (Windows error $R2). Retrying."
        Sleep 800
        Goto ${DSH_RENAME_RETRY_LABEL}
      ${EndIf}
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

; Helpers can keep running from the old directory after the app exits.
; One PowerShell process waits up to 5 seconds, then stops only processes whose
; executable is inside this install directory, in this Windows session, and not
; reached through a reparse point. The directory is passed in
; DSH_RELEASE_DIRECTORY. PowerShell treats Unicode quotes as string quotes, so
; the path is not spliced into the script. These scripts write no stdout until
; they exit, so nsExec /TIMEOUT is a hard cap on the helper and WaitOne is what
; makes PowerShell return 124. Do not stop helpers by image name.
Function dshReleaseInstallDirectory
  StrCpy $dshReleaseCode "skipped"
  StrLen $R8 $dshFinalDirectory
  ${If} $R8 < 4
    DetailPrint "Refusing to stop processes in a drive root: $dshFinalDirectory"
    Return
  ${EndIf}
  ; The custom include is compiled before common.nsh, so APP_EXECUTABLE_FILENAME
  ; does not exist yet in a real package. PRODUCT_FILENAME is a makensis
  ; command-line define and is the same base name common.nsh uses. Tests that
  ; include this file directly can define APP_EXECUTABLE_FILENAME first.
  !ifdef APP_EXECUTABLE_FILENAME
    StrCpy $R5 "${APP_EXECUTABLE_FILENAME}"
  !else
    StrCpy $R5 "${PRODUCT_FILENAME}.exe"
  !endif
  ${IfNot} ${FileExists} "$dshFinalDirectory\$R5"
    DetailPrint "No $R5 in $dshFinalDirectory; not stopping processes"
    Return
  ${EndIf}
  System::Call 'kernel32::GetCurrentProcessId() i .R6'
  System::Call 'kernel32::SetEnvironmentVariableW(w "DSH_RELEASE_DIRECTORY", w "$dshFinalDirectory")'
  nsExec::Exec /TIMEOUT=45000 `"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -Command "$$ErrorActionPreference='Stop'; $$ps=[PowerShell]::Create(); $$null=$$ps.AddScript({ param($$installer) try { $$root=$$env:DSH_RELEASE_DIRECTORY; if (-not $$root) { return 2 }; $$session=(Get-Process -Id $$PID).SessionId; $$item=Get-Item -LiteralPath $$root -Force; if ($$item.Attributes -band [IO.FileAttributes]::ReparsePoint) { return 0 }; function Owned($$exe) { if (-not $$exe.StartsWith($$root+'\', [StringComparison]::OrdinalIgnoreCase)) { return $$false }; $$dir=Split-Path $$exe; while ($$dir -and $$dir.Length -gt $$root.Length) { $$node=Get-Item -LiteralPath $$dir -Force -ErrorAction Stop; if ($$node.Attributes -band [IO.FileAttributes]::ReparsePoint) { return $$false }; $$next=Split-Path $$dir; if ($$next -eq $$dir) { break }; $$dir=$$next }; return $$true }; function Targets { @(Get-CimInstance -ClassName Win32_Process -OperationTimeoutSec 8 -ErrorAction Stop | ? { $$_.ExecutablePath -and (Owned $$_.ExecutablePath) -and $$_.SessionId -eq $$session -and $$_.ProcessId -ne $$PID -and $$_.ProcessId -ne $$installer }) }; $$watch=[Diagnostics.Stopwatch]::StartNew(); while ($$watch.Elapsed.TotalSeconds -lt 15) { $$found=@(Targets); if ($$found.Count -eq 0) { return 0 }; if ($$watch.Elapsed.TotalSeconds -ge 5) { $$found | % { Stop-Process -Id $$_.ProcessId -Force -ErrorAction SilentlyContinue } }; Start-Sleep -Milliseconds 400 }; if (@(Targets).Count -gt 0) { return 4 } else { return 0 } } catch { return 2 } }).AddArgument($R6); $$handle=$$ps.BeginInvoke(); if (-not $$handle.AsyncWaitHandle.WaitOne(30000)) { $$ps.Stop(); exit 124 }; try { $$result=@($$ps.EndInvoke($$handle)) } catch { exit 2 }; if ($$result.Count -eq 0) { exit 2 }; exit [int]$$result[-1]"`
  Pop $R0
  System::Call 'kernel32::SetEnvironmentVariableW(w "DSH_RELEASE_DIRECTORY", p 0)'
  StrCpy $dshReleaseCode $R0
  ${If} $R0 == 0
    Return
  ${ElseIf} $R0 == 4
    DetailPrint "Processes are still running from $dshFinalDirectory"
  ${ElseIf} $R0 == 2
    DetailPrint "Could not query processes in $dshFinalDirectory"
  ${Else}
    DetailPrint "Process release returned $R0 for $dshFinalDirectory"
  ${EndIf}
FunctionEnd

Function dshDescribeDirectoryOccupants
  StrCpy $dshDirectoryOccupants ""
  ; Same directory variable as the release script. A missing value must not
  ; look like an empty process list.
  System::Call 'kernel32::SetEnvironmentVariableW(w "DSH_RELEASE_DIRECTORY", w "$dshFinalDirectory")'
  nsExec::ExecToStack /TIMEOUT=20000 `"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -Command "$$ErrorActionPreference='Stop'; $$ps=[PowerShell]::Create(); $$null=$$ps.AddScript({ $$root=$$env:DSH_RELEASE_DIRECTORY; if (-not $$root) { throw 'missing install directory' }; $$rows=@(Get-CimInstance -ClassName Win32_Process -OperationTimeoutSec 8 -ErrorAction Stop | ? { $$_.ExecutablePath -and $$_.ExecutablePath.StartsWith($$root+'\', [StringComparison]::OrdinalIgnoreCase) } | Select-Object -First 5); if ($$rows.Count -eq 0) { return 'NONE' }; $$rows | % { $$_.Name+' ('+$$_.ProcessId+')' } }); $$handle=$$ps.BeginInvoke(); if (-not $$handle.AsyncWaitHandle.WaitOne(10000)) { $$ps.Stop(); exit 124 }; try { $$out=@($$ps.EndInvoke($$handle)) } catch { exit 2 }; if ($$out.Count -eq 0) { exit 2 }; if ($$out[0] -eq 'NONE') { exit 3 }; $$out | % { $$_ }; exit 0"`
  Pop $R0
  Pop $R1
  System::Call 'kernel32::SetEnvironmentVariableW(w "DSH_RELEASE_DIRECTORY", p 0)'
  ${If} $R0 == 0
  ${AndIf} $R1 != ""
    ${If} $LANGUAGE == 2052
      StrCpy $dshDirectoryOccupants "仍从该安装目录运行的进程：$\r$\n$R1"
    ${Else}
      StrCpy $dshDirectoryOccupants "Still running from this installation directory:$\r$\n$R1"
    ${EndIf}
    Return
  ${EndIf}
  ${If} $R0 == 3
    Return
  ${EndIf}
  ${If} $LANGUAGE == 2052
    StrCpy $dshDirectoryOccupants "无法列出从该安装目录运行的进程。请在任务管理器中结束 dsh-cua-windows.exe、dsh-cua-animator.exe 和 dsh-app-cast-helper.exe。"
  ${Else}
    StrCpy $dshDirectoryOccupants "Could not list processes running from this installation directory. Close dsh-cua-windows.exe, dsh-cua-animator.exe, and dsh-app-cast-helper.exe in Task Manager."
  ${EndIf}
FunctionEnd

Function dshNoteInstallerInsideDirectory
  StrCpy $R3 "$dshFinalDirectory\"
  StrLen $R4 $R3
  StrCpy $R5 $EXEPATH $R4
  ${If} $R5 == $R3
    ${If} $dshDirectoryOccupants == ""
      ${If} $LANGUAGE == 2052
        StrCpy $dshDirectoryOccupants "请将安装包移到安装目录之外后再运行。"
      ${Else}
        StrCpy $dshDirectoryOccupants "Move the installer out of the installation directory and run it again."
      ${EndIf}
    ${Else}
      ${If} $LANGUAGE == 2052
        StrCpy $dshDirectoryOccupants "$dshDirectoryOccupants$\r$\n请将安装包移到安装目录之外后再运行。"
      ${Else}
        StrCpy $dshDirectoryOccupants "$dshDirectoryOccupants$\r$\nMove the installer out of the installation directory and run it again."
      ${EndIf}
    ${EndIf}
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
      Call dshNoteInstallerInsideDirectory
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
  !insertmacro dshRenameWithRetry $dshNewDirectory $dshFinalDirectory
  ${If} ${Errors}
    Call dshDescribeDirectoryOccupants
    Call dshNoteInstallerInsideDirectory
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
