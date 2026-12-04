const childProcess = require("node:child_process");

// The Next.js dev CLI forks its server after the QPrint launcher hides the CLI.
const { fork } = childProcess;
childProcess.fork = function forkWithoutConsole(modulePath, args, options) {
    if (Array.isArray(args)) return fork(modulePath, args, { ...options, windowsHide: true });
    return fork(modulePath, { ...(args ?? options), windowsHide: true });
};
