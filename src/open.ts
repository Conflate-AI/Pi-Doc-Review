/**
 * Open a URL in the user's default browser. Linux: xdg-open; macOS: open;
 * Windows: start via cmd. Fire-and-forget — a failure is logged, not thrown,
 * since the URL is also printed to the TUI.
 */

import { spawn } from "node:child_process";
import * as process from "node:process";

export function openInBrowser(url: string): void {
	const platform = process.platform;
	let cmd: string;
	let args: string[];
	if (platform === "darwin") {
		cmd = "open";
		args = [url];
	} else if (platform === "win32") {
		cmd = "cmd";
		args = ["/c", "start", "", url];
	} else {
		cmd = "xdg-open";
		args = [url];
	}

	const child = spawn(cmd, args, { stdio: "ignore", detached: true });
	child.on("error", (err) => {
		console.error(`[pi-doc-review] Failed to open browser (${cmd}): ${err.message}. Open manually: ${url}`);
	});
	child.unref();
}

/**
 * Open the containing folder of a file in the OS file browser.
 * Windows highlights the file itself via `explorer /select`.
 */
export function openInFileManager(filePath: string): void {
	const platform = process.platform;
	let cmd: string;
	let args: string[];
	if (platform === "darwin") {
		cmd = "open";
		args = [filePath];
	} else if (platform === "win32") {
		cmd = "explorer";
		args = [`/select,${filePath}`];
	} else {
		cmd = "xdg-open";
		args = [filePath];
	}

	const child = spawn(cmd, args, { stdio: "ignore", detached: true });
	// explorer.exe famously exits nonzero even on success — errors only logged.
	child.on("error", (err) => {
		console.error(`[pi-doc-review] Failed to open file manager (${cmd}): ${err.message}`);
	});
	child.unref();
}
