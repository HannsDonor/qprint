Option Explicit

Dim shell, files, scripts, background, status, command, index, quote
Set shell = CreateObject("WScript.Shell")
Set files = CreateObject("Scripting.FileSystemObject")
scripts = files.GetParentFolderName(WScript.ScriptFullName)
background = False
If WScript.Arguments.Count > 0 Then
    If WScript.Arguments(0) = "--serve" Then
        quote = Chr(34)
        For index = 1 To WScript.Arguments.Count - 1
            command = command & quote & WScript.Arguments(index) & quote & " "
        Next
        On Error Resume Next
        status = shell.Run("cmd.exe /d /s /c " & quote & command & "<nul >> storage\setup\qprint-startup.log 2>&1" & quote, 0, True)
        If Err.Number <> 0 Then status = 1
        WScript.Quit status
    End If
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
