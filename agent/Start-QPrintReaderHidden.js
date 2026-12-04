// Start PowerShell with a hidden console when Windows signs in.
if (WScript.Arguments.Count() !== 1) {
    WScript.Quit(2);
}

var wmi = GetObject("winmgmts:root\\cimv2");
var startup = wmi.Get("Win32_ProcessStartup").SpawnInstance_();
startup.CreateFlags = 16; // CREATE_NEW_CONSOLE
startup.ShowWindow = 0; // SW_HIDE

var processClass = wmi.Get("Win32_Process");
var settings = processClass.Methods_.Item("Create").InParameters.SpawnInstance_();
settings.CommandLine = decodeURIComponent(WScript.Arguments.Item(0));
settings.CurrentDirectory = WScript.ScriptFullName.substring(0, WScript.ScriptFullName.lastIndexOf("\\"));
settings.ProcessStartupInformation = startup;

WScript.Quit(wmi.ExecMethod("Win32_Process", "Create", settings).ReturnValue);
