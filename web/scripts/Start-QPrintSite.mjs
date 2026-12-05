import { spawn } from "node:child_process";
import { once } from "node:events";
import { appendFileSync, closeSync, mkdirSync, openSync } from "node:fs";
import { createConnection } from "node:net";
import { totalmem } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const host = "127.0.0.1";
const port = 3000;
const logPath = path.join(web, "storage", "setup", "qprint-startup.log");
const mode = process.argv[2];

function portIsOpen() {
    return new Promise((resolve, reject) => {
        const socket = createConnection({ host, port });
        function finish(listening) {
            socket.destroy();
            resolve(listening);
        }
        socket.setTimeout(500, () => finish(false));
        socket.once("connect", () => finish(true));
        socket.once("error", (error) => {
            if (error.code === "EACCES" || error.code === "EPERM") {
                socket.destroy();
                reject(new Error(`This session cannot connect to http://${host}:${port}/.`, { cause: error }));
            } else {
                finish(false);
            }
        });
    });
}

function launchServer(detached) {
    mkdirSync(path.dirname(logPath), { recursive: true });
    const nextArgs = ["node_modules/next/dist/bin/next", "dev", "--hostname", host, "--port", String(port)];
    const onWindows = process.platform === "win32";
    const hiddenLauncher = onWindows && detached;
    const executable = hiddenLauncher ? path.join(process.env.SystemRoot, "System32", "wscript.exe") : process.execPath;
    const env = { ...process.env };
    if (onWindows) {
        if (!hiddenLauncher) nextArgs.unshift("--require", fileURLToPath(new URL("Hide-NextWorkerConsole.cjs", import.meta.url)));
        // Leave room for the native compiler and Laragon on low-memory PCs.
        if (!env.NODE_OPTIONS && totalmem() <= 4 * 1024 ** 3) {
            env.NODE_OPTIONS = "--max-old-space-size=256 --max-semi-space-size=4";
        }
    }
    // Next's Windows worker needs to inherit a hidden console from its parent.
    const args = hiddenLauncher
        ? ["//B", fileURLToPath(new URL("Open-QPrint.vbs", import.meta.url)), "--serve", process.execPath, ...nextArgs]
        : nextArgs;
    const log = hiddenLauncher ? undefined : openSync(logPath, "a");
    try {
        return spawn(executable, args, {
            cwd: web,
            detached,
            env,
            windowsHide: true,
            stdio: ["ignore", log ?? "ignore", log ?? "ignore"],
        });
    } finally {
        if (log !== undefined) closeSync(log);
    }

}

async function waitForSite(server) {
    let launchError;
    server?.once("error", (error) => { launchError = error; });
    server?.unref();

    for (let attempt = 0; attempt < 80; attempt++) {
        if (await portIsOpen()) {
            console.log(`QPrint is ready at http://${host}:${port}/.`);
            return;
        }
        if (launchError || (server && (server.exitCode !== null || server.signalCode !== null))) break;
        await delay(500);
    }
    throw new Error(`The website did not start. See ${logPath}`, { cause: launchError });
}

async function start() {
    if (await portIsOpen()) {
        console.log(`The local site is already listening at http://${host}:${port}/.`);
        return;
    }

    if (mode === "--serve") {
        // Keep the scheduled task attached to the server until it exits.
        const [code, signal] = await once(launchServer(false), "exit");
        throw new Error(`QPrint exited (${signal ?? code}). See ${logPath}`);
    }

    await waitForSite(mode === "--wait" ? undefined : launchServer(true));
}

start().catch((error) => {
    console.error(error.message);
    try {
        mkdirSync(path.dirname(logPath), { recursive: true });
        appendFileSync(logPath, `[${new Date().toISOString()}] Startup failed: ${error.message}\n`);
    } catch (logError) {
        console.error(`Could not write the startup log: ${logError.message}`);
    }
    process.exitCode = 1;
});
