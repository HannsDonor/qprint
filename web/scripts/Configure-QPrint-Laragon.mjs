import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const procfile = process.argv[2] ?? "C:\\laragon\\usr\\Procfile";
const web = process.argv[3] ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const launch = `wscript.exe //B ${path.win32.join(web, "scripts", "Open-QPrint.vbs")} --background`;
const previousLauncher = path.win32.join(web, "scripts", "Start-QPrintSite.cmd").toLowerCase();
const entry = `QPrint: autorun "${launch}" PWD=${web}`;
const previousCommand = /^"?[^"\r\n]*node\.exe node_modules\\next\\dist\\bin\\next dev --hostname 127\.0\.0\.1 --port 3000"?$/i;

function isPreviousCommand(command = "") {
    const normalized = command.replace(/^"|"$/g, "").toLowerCase();
    return normalized === "scripts\\start-qprintsite.cmd" || normalized === previousLauncher
        || normalized === `call ${previousLauncher} >nul 2>&1` || previousCommand.test(command)
        || command.toLowerCase() === launch.toLowerCase();
}

function readCachedLauncher(file) {
    try {
        return fs.readFileSync(file, "latin1");
    } catch (error) {
        if (error.code !== "ENOENT") throw error;
        return "";
    }
}

function configure() {
    if (/[\s"&|<>^()%!]/.test(web)) throw new Error("Use a QPrint folder path without spaces or command-line symbols for this Laragon setup.");
    const original = fs.readFileSync(procfile, "latin1");
    const entries = [...original.matchAll(/^[ \t]*QPrint[ \t]*:[^\r\n]*/gim)];
    if (entries.length > 1) throw new Error("Laragon has more than one QPrint startup entry.");

    const [existing] = entries;
    if (existing && existing[0] !== entry) {
        const [, command, directory] = existing[0].match(/^\s*QPrint\s*:\s*autorun\s+(.+)\s+PWD="?([^"]+)"?\s*$/i) ?? [];
        if (!isPreviousCommand(command) || directory?.toLowerCase() !== web.toLowerCase()) {
            throw new Error("Laragon already has a different startup command named QPrint.");
        }
    }

    const cachedLauncher = path.join(path.dirname(procfile), "proc", "auto.QPrint.cmd");
    const [autoRun, workingFolder, command, ...otherLines] = readCachedLauncher(cachedLauncher).trim().split(/\r?\n/);
    const cachedOldCommand = autoRun === ":: AutoRun" && workingFolder?.replaceAll('"', "").toLowerCase() === `:: PWD=${web}`.toLowerCase()
        && isPreviousCommand(command) && otherLines.length === 0;
    if (existing?.[0] !== entry) {
        const newline = original.includes("\r\n") ? "\r\n" : "\n";
        const updated = existing
            ? original.slice(0, existing.index) + entry + original.slice(existing.index + existing[0].length)
            : original + (original && !/[\r\n]$/.test(original) ? newline : "") + entry + newline;
        fs.writeFileSync(procfile, updated, "latin1");
    }
    if (cachedOldCommand) fs.unlinkSync(cachedLauncher);
}

try {
    configure();
    console.log("Saved quiet startup in Laragon.");
} catch (error) {
    const message = ["EPERM", "EACCES"].includes(error.code)
        ? "Windows denied access to Laragon's startup settings."
        : error.message;
    console.error(`QPrint setup: ${message}`);
    process.exitCode = 1;
}
