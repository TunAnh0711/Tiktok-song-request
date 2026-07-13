' TikTok Song Request Bot - silent launcher.
' Double-click this: the bot starts with NO window and your browser opens the
' dashboard. Stop it from the dashboard ("Stop the bot" at the bottom).
' If nothing happens, run start-bot.cmd (in the app folder) to see what went
' wrong, or check bot.log next to it.
Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")
dir = fso.GetParentFolderName(WScript.ScriptFullName)

' The bot files sit either next to this launcher (repo layout) or inside the
' "app" folder (shared-zip layout).
If fso.FileExists(dir & "\start-bot.cmd") Then
  workDir = dir
ElseIf fso.FileExists(dir & "\app\start-bot.cmd") Then
  workDir = dir & "\app"
Else
  MsgBox "Could not find the bot files." & vbCrLf & vbCrLf & _
         "Make sure you extracted the WHOLE zip (right-click -> Extract All)" & vbCrLf & _
         "and keep this launcher together with the ""app"" folder.", _
         vbExclamation, "Song Request Bot"
  WScript.Quit 1
End If
shell.CurrentDirectory = workDir

' Keep the log from growing forever: start fresh once it passes ~1 MB.
logPath = workDir & "\bot.log"
On Error Resume Next
If fso.FileExists(logPath) Then
  If fso.GetFile(logPath).Size > 1048576 Then fso.DeleteFile logPath
End If
On Error Goto 0

' .\ prefix: an explicit relative path always resolves, even on systems where
' plain batch names are not looked up in the current directory. Append (>>) so
' an accidental second start cannot wipe the running bot's log.
shell.Run "cmd /c .\start-bot.cmd silent >> bot.log 2>&1", 0, False
