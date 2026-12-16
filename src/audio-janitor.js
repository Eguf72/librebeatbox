/**
 * audio-janitor — räumt VERWAISTEN System-Player-Prozessen auf
 * (ffplay/mpg123/aplay/afplay ohne lebenden Eltern = Überreste gekillter
 * Wiedergaben). Ein hängender alter Player bleibt als dmix-"Master" im
 * ALSA-IPC hängen und blockiert ALLE neuen Player mit
 * 'unable to open slave'. Darum räumen wir vor JEDEM Play die Waisen weg.
 */

const { exec } = require('child_process');

const PLAYERS = ['ffplay', 'mpg123', 'afplay', 'aplay'];

// Todes-Ring: die letzten Schnell-Tode der Player (für die Audio-Diagnose-API)
const DEATHS = [];
function recordDeath(info) {
  try { DEATHS.push(Object.assign({ when: new Date().toISOString() }, info)); if (DEATHS.length > 10) DEATHS.shift(); } catch (e) {}
}
function lastDeaths() { try { return DEATHS.slice(); } catch (e) { return []; } }

function killOrphanedPlayers() {
  if (process.platform === 'linux') {
    const cond = PLAYERS.map((p) => `$3=="${p}"`).join(' || ');
    exec(`ps -eo pid,ppid,comm | awk '($2==1 && (${cond})) {print $1}'`, (err, out) => {
      String(out || '').split('\n').filter(Boolean).forEach((pid) => {
        try { process.kill(parseInt(pid, 10), 'SIGKILL'); console.log('🧹 Verwaisten Player beendet (ppid=1): PID ' + pid); } catch (e) { /* schon weg */ }
      });
    });
  } else {
    const names = PLAYERS.join(' ');
    exec(`/bin/sh -c 'for n in ${names}; do for p in $(pgrep -x $n 2>/dev/null); do pp=$(ps -o ppid= -p $p 2>/dev/null | tr -d " "); if [ "$pp" = "1" ]; then echo $p; fi; done; done'`, (err, out) => {
      String(out || '').split('\n').filter(Boolean).forEach((pid) => {
        try { process.kill(parseInt(pid, 10), 'SIGKILL'); console.log('🧹 Verwaisten Player beendet (ppid=1): PID ' + pid); } catch (e) { /* schon weg */ }
      });
    });
  }
}

module.exports = { killOrphanedPlayers, recordDeath, lastDeaths };
