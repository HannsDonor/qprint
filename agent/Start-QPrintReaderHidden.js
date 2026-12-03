// Windows Script Host starts the paired PowerShell reader without a console.
if (WScript.Arguments.Count() !== 1) {
    WScript.Quit(2);
}

var shell = new ActiveXObject("WScript.Shell");
shell.Run(WScript.Arguments.Item(0), 0, false);
