#!/usr/bin/env node
// drive: step-by-step control of the easier68k IDE for agents and scripts.
// Each call is one command against a long-lived session (Clerk-less build + Chromium).
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { current, send, start, stop } from './client.js';

const HELP = `usage: npm run drive -- <command> [args]   (or: node test/driver/drive.js …)

session   start [--headed] · stop · status · info · reset (fresh profile) · reload · open [path]
          tab new | tab <n> | tab list
input     load <sample|file>            samples: hello subroutine input divzero spin memory broken
          click "<label>"               button/link/label text; "File > Save as…" opens menus; css=<selector>
          mouse move|down|up|click "<label|css=…>" [x y]   pointer at element-relative x,y (default: centre)
          press <key>                   Playwright key names: F9, F5, F10, F11, Control+S, Enter, Tab
          type <text>                   into the focused element
          fill "<label|css=…>" <text>   replace an input's value
          select "<label|css=…>" <value>
          act <action> [args]           shared in-page action: load mutate key sim view file switch answer cursor
          dialog accept [text] | dialog dismiss   answer the next prompt()/confirm()
          upload source|project|data|bin <file…>
read      read state | registers | memory <addr> [rows] | console | breakpoints | editor | status
          read text <css> | storage | clipboard | downloads | dialogs | errors | choosers
wait      wait <css> [text] [ms] · wait download <n> [ms] · wait chooser <n> [ms] · wait clipboard <text> [ms]
          (n counts from 0: "wait download 2" waits for the third download and prints it)
other     screenshot <path> · eval <js>

The session is private to this checkout (DRIVE_SESSION=<dir> selects another) and is
reached only with its token. Commands run one at a time and time out after 120 s; a
command that times out keeps the session until it finishes (drive stop ends it).

Results print as text or JSON. A failed command prints the reason and exits 1.`;

const [cmd, ...args] = process.argv.slice(2);
const print = value => console.log(typeof value === 'string' ? value : JSON.stringify(value, null, 2));

try {
  if (!cmd || cmd === 'help' || cmd === '--help') print(HELP);
  else if (cmd === 'start') { const s = await start({ headed: args.includes('--headed') }); print(`session ready: ${s.app}`); }
  else if (cmd === 'stop') print(await stop());
  else if (cmd === 'status') { const s = await current(); print(s ? `running: ${s.app} (pid ${s.pid})` : 'no session'); }
  else {
    if (!await current()) console.error('drive: starting a session (build + Chromium)…');
    // Paths are resolved here, relative to the caller, before they reach the daemon.
    const fixed = [...args];
    if (cmd === 'screenshot' && fixed[0]) fixed[0] = resolve(fixed[0]);
    if (cmd === 'upload') for (let i = 1; i < fixed.length; i++) fixed[i] = resolve(fixed[i]);
    if (cmd === 'load' && fixed[0] && existsSync(fixed[0])) fixed[0] = resolve(fixed[0]);
    print(await send(cmd, ...fixed));
  }
} catch (error) {
  console.error(`drive: ${error.message}`);
  process.exit(1);
}
