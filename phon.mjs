// Keeps only the Portuguese part of the eSpeak data: 18 MB become less than 1 MB
import fs from 'fs'; const [,, from, to] = process.argv;
let js = fs.readFileSync(from + '/piper_phonemize.js', 'utf8'); const data = fs.readFileSync(from + '/piper_phonemize.data');
const m = /loadPackage\(\s*(\{[\s\S]*?"remote_package_size":\s*\d+\s*\})\s*\)/.exec(js) || /loadPackage\(\s*(\{[\s\S]*?remote_package_size['"]?:\s*\d+\s*\})\s*\)/.exec(js);
if (!m) throw new Error('metadata not found'); const meta = Function('return ' + m[1])();
const keep = meta.files.filter(f => /\/(phondata|phonindex|phontab|intonations|pt_dict)$/.test(f.filename) || /\/lang\/roa\/pt/.test(f.filename));
let at = 0; const parts = keep.map(f => { const b = data.subarray(f.start, f.end), x = {filename: f.filename, start: at, end: at += b.length}; return [x, b] });
fs.writeFileSync(to + '/phonemize.data', Buffer.concat(parts.map(p => p[1])));
js = js.replace(m[1], JSON.stringify({files: parts.map(p => p[0]), remote_package_size: at})).replaceAll('piper_phonemize.data', 'phonemize.data').replaceAll('piper_phonemize.wasm', 'phonemize.wasm');
fs.writeFileSync(to + '/phonemize.js', js); fs.copyFileSync(from + '/piper_phonemize.wasm', to + '/phonemize.wasm'); console.log(keep.map(f => f.filename), at);
