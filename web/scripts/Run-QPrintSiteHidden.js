// Task Scheduler owns this process while the local web server is running.
var shell = new ActiveXObject("WScript.Shell");
var files = new ActiveXObject("Scripting.FileSystemObject");
var launcher = files.BuildPath(files.GetParentFolderName(WScript.ScriptFullName), "Start-QPrintSite.cmd");
var commandPrompt = shell.ExpandEnvironmentStrings("%ComSpec%");
WScript.Quit(shell.Run('"' + commandPrompt + '" /d /s /c ""' + launcher + '" --serve"', 0, true));
