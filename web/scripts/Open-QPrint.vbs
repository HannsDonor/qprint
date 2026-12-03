Option Explicit

Dim shell, files, scripts, background, status
Set shell = CreateObject("WScript.Shell")
Set files = CreateObject("Scripting.FileSystemObject")
scripts = files.GetParentFolderName(WScript.ScriptFullName)
background = False
If WScript.Arguments.Count > 0 Then
    background = WScript.Arguments(0) = "--background"
End If

On Error Resume Next
status = shell.Run("cmd.exe /d /c call " & Chr(34) & files.BuildPath(scripts, "Start-QPrintSite.cmd") & Chr(34), 0, True)
If Err.Number <> 0 Then status = 1
On Error GoTo 0

If Not background Then
    If status = 0 Then
        shell.Run "http://127.0.0.1:3000/", 1, False
    Else
        MsgBox "QPrint could not start. Check the startup log in web\storage\setup\qprint-startup.log.", vbExclamation, "QPrint"
    End If
End If

WScript.Quit status
