import { spawn } from "node:child_process";
import { appendFileSync, closeSync, mkdirSync, openSync } from "node:fs";
import { createConnection } from "node:net";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const host = "127.0.0.1";
const port = 3000;
const logPath = path.join(web, "storage", "setup", "qprint-startup.log");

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

async function start() {
    if (await portIsOpen()) {
        console.log(`The local site is already listening at http://${host}:${port}/.`);
        return;
    }

    mkdirSync(path.dirname(logPath), { recursive: true });
    const log = openSync(logPath, "a");
    let server;
    try {
        server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "--hostname", host, "--port", String(port)], {
            cwd: web,
            detached: true,
            windowsHide: true,
            stdio: ["ignore", log, log],
        });
    } finally {
        closeSync(log);
    }

    let launchError;
    server.once("error", (error) => { launchError = error; });
    server.unref();

    for (let attempt = 0; attempt < 40; attempt++) {
        if (await portIsOpen()) {
            console.log(`QPrint is ready at http://${host}:${port}/.`);
            return;
        }
        if (launchError || server.exitCode !== null || server.signalCode !== null) break;
        await delay(500);
    }
    throw new Error(`The website did not start. See ${logPath}`, { cause: launchError });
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
