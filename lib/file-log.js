// Copies main-process console output to userData/logs/main.log.
// Why (2026-12-19): a kid PC showed a frozen mini timer ("default text, no buttons work") and
// another restarted 46 times during an update; with no log on disk neither could be explained
// afterwards. Size-capped: at MAX_BYTES the file becomes main.old.log (one generation kept).
const fs = require('fs');
const path = require('path');
const util = require('util');

const MAX_BYTES = 2 * 1024 * 1024;

function install(userDataPath) {
  const dir = path.join(userDataPath, 'logs');
  const file = path.join(dir, 'main.log');
  let size = 0;
  let stream = null;

  function open() {
    try {
      fs.mkdirSync(dir, { recursive: true });
      try { size = fs.statSync(file).size; } catch (e) { size = 0; }
      if (size >= MAX_BYTES) {
        fs.renameSync(file, path.join(dir, 'main.old.log'));
        size = 0;
      }
      stream = fs.createWriteStream(file, { flags: 'a' });
      stream.on('error', () => { stream = null; });
    } catch (e) {
      stream = null;
    }
  }

  function write(level, args) {
    if (!stream) return;
    const line = `${new Date().toISOString()} ${level} ${util.format(...args)}\n`;
    size += Buffer.byteLength(line);
    stream.write(line);
    if (size >= MAX_BYTES) {
      const old = stream;
      stream = null;
      old.end(() => open());
    }
  }

  open();
  for (const level of ['log', 'warn', 'error']) {
    const orig = console[level].bind(console);
    console[level] = (...args) => {
      try { write(level.toUpperCase(), args); } catch (e) { /* never break logging */ }
      orig(...args);
    };
  }
  console.log(`---- start pid ${process.pid} argv ${process.argv.slice(1).join(' ')}`);
  return file;
}

// Synchronous one-liner for a process that exits right after (the stream would be lost).
function appendNow(userDataPath, msg) {
  try {
    const dir = path.join(userDataPath, 'logs');
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, 'main.log'), `${new Date().toISOString()} LOG ${msg} (pid ${process.pid})\n`);
  } catch (e) { /* best effort */ }
}

module.exports = { install, appendNow };
