/* Speaks inside the phone: text -> sounds (eSpeak) -> voice (ONNX). Nothing is sent anywhere */
import * as ort from './lib/ort.wasm.min.mjs';
ort.env.wasm.numThreads = 1; ort.env.wasm.wasmPaths = new URL('./lib/', self.location.href).href;
const T = (type, data, dims) => new ort.Tensor(type, data, dims), ints = a => T('int64', BigInt64Array.from(a, BigInt), [1, a.length]);
let make = null, kind = '', S = {}, cfg = null, extra = {};
/* The file stays saved in the browser, so it is downloaded only once */
async function file(path, tell) {
  const c = await caches.open('vozes-1').catch(() => null), url = new URL(path, self.location.href).href; let r = c && await c.match(url);
  if (r) return new Uint8Array(await r.arrayBuffer());
  r = await fetch(url); if (!r.ok) throw new Error('download ' + r.status);
  /* Straight to the storage, so a large voice is not three times in the memory of the phone */
  let n = 0; const counted = new Response(r.body.pipeThrough(new TransformStream({transform(x, out) { n += x.length; tell?.(n); out.enqueue(x) }})));
  if (!c) return new Uint8Array(await counted.arrayBuffer());
  try { await c.put(url, counted) } catch (e) { return new Uint8Array(await (await fetch(url)).arrayBuffer()) }
  return new Uint8Array(await (await c.match(url)).arrayBuffer());
}
const text = async p => new TextDecoder().decode(await file(p));
const session = async (p, tell) => ort.InferenceSession.create(await file(p, tell), {executionProviders: ['wasm'], graphOptimizationLevel: 'all'});
/* The program is written to run once, so each sentence has its own copy, made from files already in memory */
let phonFiles = null;
async function phonemes(s) {
  if (!make) { const src = await text('lib/phonemize.js'); phonFiles = {wasm: await file('lib/phonemize.wasm'), data: await file('lib/phonemize.data')}; make = Function('self', src.replace(/export default[^;]*;?\s*$/, '') + ';return createPiperPhonemize')(self) }
  return new Promise(async (ok, bad) => {
    try {
      const m = await make({print: l => { try { ok(JSON.parse(l)) } catch (e) { bad(e) } }, printErr: e => console.warn(e), wasmBinary: phonFiles.wasm, getPreloadedPackage: () => phonFiles.data.buffer.slice(0), locateFile: f => 'lib/' + f});
      m.callMain(['-l', 'pt-br', '--input', JSON.stringify([{text: s}]), '--espeak_data', '/espeak-ng-data']);
    } catch (e) { if (e?.name !== 'ExitStatus') bad(e) }
  });
}
const sentences = s => (s.match(/[^.!?;\n]+[.!?;\n]*/g) || [s]).map(x => x.trim()).filter(x => /[\p{L}\p{N}]/u.test(x));
async function load(v, tell) {
  kind = v.engine; S = {};
  if (kind === 'piper') { cfg = JSON.parse(await text(v.dir + '/config.json')); S.m = await session(v.dir + '/model.onnx', tell) }
  if (kind === 'kokoro') {
    extra.map = new Map((await text(v.dir + '/tokens.txt')).split('\n').filter(Boolean).map(l => { const i = l.lastIndexOf(' '); return [l.slice(0, i), Number(l.slice(i + 1))] }));
    extra.voices = new Float32Array((await file(v.dir + '/voices.bin')).buffer); S.m = await session(v.dir + '/model.onnx', tell);
  }
  if (kind === 'supertonic') {
    let sum = 0; for (const n of ['duration_predictor', 'text_encoder', 'vector_estimator', 'vocoder']) { let last = 0; S[n] = await session(v.dir + '/' + n + '.onnx', x => { last = x; tell(sum + x) }); sum += last }
    extra.index = new Int32Array((await file(v.dir + '/unicode_indexer.bin')).buffer); extra.style = new Float32Array((await file(v.dir + '/voice.bin')).buffer, 48);
  }
}
async function piper(s, speed) {
  /* Older voices do not know every sound. Each sound is followed by a 0, which leaves with it */
  const known = new Set(Object.values(cfg.phoneme_id_map).flat()), all = (await phonemes(s)).phoneme_ids, ids = all.filter((x, k) => known.has(x) && !(x === 0 && k && !known.has(all[k - 1]))), i = cfg.inference;
  const o = await S.m.run({input: ints(ids), input_lengths: T('int64', BigInt64Array.of(BigInt(ids.length)), [1]), scales: T('float32', Float32Array.of(i.noise_scale, i.length_scale / speed, i.noise_w), [3])});
  return [o.output.data, cfg.audio.sample_rate];
}
async function kokoro(s, speed, sid) {
  const p = (await phonemes(s)).phonemes.join('').normalize('NFC').replace(/d\u0361?ʒ/g, 'ʤ').replace(/t\u0361?ʃ/g, 'ʧ').replace(/eɪ/g, 'A').replace(/aɪ/g, 'I').replace(/aʊ/g, 'W').replace(/oʊ/g, 'O');
  const ids = [...p].flatMap(c => extra.map.has(c) ? [extra.map.get(c)] : [...c.normalize('NFD')].map(x => extra.map.get(x)).filter(x => x !== undefined)).slice(0, 508), at = (sid * 510 + ids.length) * 256;
  const o = await S.m.run({tokens: ints([0, ...ids, 0]), style: T('float32', extra.voices.slice(at, at + 256), [1, 256]), speed: T('float32', Float32Array.of(speed), [1])});
  return [o.audio.data, 24000];
}
async function supertonic(s, speed, sid, steps = 5) {
  if (!/[.!?;:,]$/.test(s)) s += '.';
  const ids = [...('<pt>' + s.normalize('NFKD') + '</pt>')].map(c => extra.index[c.codePointAt(0)]).filter(x => x >= 0), n = ids.length;
  const ttl = T('float32', extra.style.slice(sid * 12800, (sid + 1) * 12800), [1, 50, 256]), dp = T('float32', extra.style.slice(128000 + sid * 128, 128000 + (sid + 1) * 128), [1, 8, 16]);
  const text_ids = ints(ids), text_mask = T('float32', new Float32Array(n).fill(1), [1, 1, n]);
  const secs = (await S.duration_predictor.run({text_ids, style_dp: dp, text_mask})).duration.data[0] / speed, {text_emb} = await S.text_encoder.run({text_ids, style_ttl: ttl, text_mask});
  const len = Math.ceil(secs * 44100 / 3072), x = Float32Array.from({length: 144 * len}, () => Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random()));
  let latent = T('float32', x, [1, 144, len]); const latent_mask = T('float32', new Float32Array(len).fill(1), [1, 1, len]);
  for (let i = 0; i < steps; i++) latent = (await S.vector_estimator.run({noisy_latent: latent, text_emb, style_ttl: ttl, latent_mask, text_mask, current_step: T('float32', Float32Array.of(i), [1]), total_step: T('float32', Float32Array.of(steps), [1])})).denoised_latent;
  const w = (await S.vocoder.run({latent})).wav_tts.data; return [w.slice(0, Math.min(w.length, Math.round(secs * 44100))), 44100];
}
onmessage = async ({data: {id, load: v, say, speed = 1}}) => {
  try {
    const t0 = performance.now();
    if (v) { await load(v, n => postMessage({id, got: n})); extra.sid = v.sid || 0; return postMessage({id, done: true, ms: performance.now() - t0}) }
    const parts = []; let rate = 0; for (const s of sentences(say)) { const [a, r] = await {piper, kokoro, supertonic}[kind](s, speed, extra.sid); parts.push(a, new Float32Array(Math.round(r * .18))); rate = r }
    const all = new Float32Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { all.set(p, at); at += p.length }
    let top = 0; for (const x of all) top = Math.max(top, Math.abs(x)); if (top > 0) for (let i = 0; i < all.length; i++) all[i] *= .89 / top;
    postMessage({id, done: true, audio: all, rate, ms: performance.now() - t0}, [all.buffer]);
  } catch (e) { postMessage({id, error: String(e?.message || e)}) }
};
