const $ = id => document.getElementById(id), make = (tag, p = {}, ...c) => { const e = Object.assign(document.createElement(tag), p); e.append(...c); return e };
const PHRASES = ['Bom dia! Eu falo por este aplicativo. Me dê um tempo para digitar.', 'Estou com sede. Você pode pegar um copo de água para mim, por favor?', 'Não estou me sentindo bem. Chame uma ambulância, por favor.', 'Eu te amo. Obrigado por ficar aqui comigo.'];
const CC0 = 'domínio público (CC0)', NC = 'só uso não comercial (CC BY-NC-SA)';
const GROUPS = [
  ['Leves (Piper)', 'As mais prováveis para o app: baixam rápido e falam rápido.', [
    ['faber', 'Faber', 'masculina', 19, 'piper', 'v/faber-medium', 0, CC0], ['faber-full', 'Faber, arquivo completo', 'masculina', 63, 'piper', 'v/faber-full', 0, CC0 + '. Compare com a versão leve: se soar igual, a leve basta'],
    ['cadu', 'Cadu', 'masculina', 18, 'piper', 'v/cadu-medium', 0, CC0], ['jeff', 'Jeff', 'masculina', 18, 'piper', 'v/jeff-medium', 0, CC0],
    ['miro', 'Miro', 'masculina', 19, 'piper', 'v/miro-high', 0, NC], ['dii', 'Dii', 'feminina', 19, 'piper', 'v/dii-high', 0, NC], ['edresson', 'Edresson', 'masculina, qualidade baixa', 19, 'piper', 'v/edresson-low', 0, 'livre com crédito (CC BY 4.0)']]],
  ['Pesadas (Kokoro)', 'Demoram bem mais e podem fechar a página em celulares com pouca memória. As três usam o mesmo download.', [
    ['kokoro-dora', 'Dora', 'feminina', 116, 'kokoro', 'v/kokoro', 0, 'livre (Apache 2.0)'], ['kokoro-alex', 'Alex', 'masculina', 116, 'kokoro', 'v/kokoro', 1, 'livre (Apache 2.0)'], ['kokoro-santa', 'Santa', 'masculina', 116, 'kokoro', 'v/kokoro', 2, 'livre (Apache 2.0)']]],
  ['Pesadas (Supertonic 3)', 'Também demoram e pedem memória. As quatro usam o mesmo download.', [
    ['super-2', 'Feminina 3', 'feminina', 145, 'supertonic', 'v/supertonic', 2, 'livre com regras de uso (OpenRAIL-M)'], ['super-4', 'Feminina 5', 'feminina', 145, 'supertonic', 'v/supertonic', 4, 'livre com regras de uso (OpenRAIL-M)'],
    ['super-5', 'Masculina 1', 'masculina', 145, 'supertonic', 'v/supertonic', 5, 'livre com regras de uso (OpenRAIL-M)'], ['super-8', 'Masculina 4', 'masculina', 145, 'supertonic', 'v/supertonic', 8, 'livre com regras de uso (OpenRAIL-M)']]],
];
let marks = {}; try { marks = JSON.parse(localStorage.vozes || '{}') } catch (e) {}
const keep = () => { try { localStorage.vozes = JSON.stringify(marks) } catch (e) {} };
const num = (n, d = 1) => n.toLocaleString('pt-BR', {maximumFractionDigits: d});
const player = new Audio(), SILENCE = 'data:audio/wav;base64,' + btoa('RIFF\x44\x03\0\0WAVEfmt \x10\0\0\0\x01\0\x01\0\x40\x1f\0\0\x40\x1f\0\0\x01\0\x08\0data\x20\x03\0\0' + '\x80'.repeat(800));
let url = '', worker = null, loaded = '', busy = false, asked = 0, waiting = new Map(), unlocked = false;
/* The iPhone allows sound only if it starts inside the tap */
const unlock = () => { if (!unlocked) { player.src = SILENCE; player.play().then(() => { unlocked = true }).catch(() => {}) } };
const stopAll = () => { player.pause(); window.speechSynthesis?.cancel() };
function start() {
  worker?.terminate(); loaded = ''; worker = new Worker('worker.js', {type: 'module'});
  worker.onmessage = ({data: d}) => { const w = waiting.get(d.id); if (!w) return; if (d.got) return w.tell?.(d.got); waiting.delete(d.id); d.error ? w.bad(new Error(d.error)) : w.ok(d) };
  worker.onerror = e => { for (const w of waiting.values()) w.bad(new Error(e.message || 'o motor não abriu')); waiting.clear() };
}
const ask = (m, tell) => new Promise((ok, bad) => { const id = ++asked; waiting.set(id, {ok, bad, tell}); worker.postMessage({id, ...m}) });
let mp3 = null;
async function toMp3(a, rate) {
  mp3 ||= await import('./lib/lamejs.js'); const enc = new mp3.Mp3Encoder(1, rate, rate > 30000 ? 96 : 64), s = Int16Array.from(a, x => Math.max(-1, Math.min(1, x)) * 32767), out = [];
  for (let i = 0; i < s.length; i += 1152) { const b = enc.encodeBuffer(s.subarray(i, i + 1152)); if (b.length) out.push(b) } const end = enc.flush(); if (end.length) out.push(end);
  return new File(out.map(b => new Uint8Array(b)), 'fala.mp3', {type: 'audio/mpeg'});
}
const buttons = [];
function lock(on) { busy = on; for (const b of buttons) b.disabled = on }
function card([id, name, kind, mb, engine, dir, sid, license]) {
  const state = make('p', {className: 'mut state'}), bar = make('progress', {max: mb * 1e6, value: 0, hidden: true}); state.setAttribute('role', 'status'); bar.setAttribute('aria-label', 'Baixando ' + name);
  const sample = make('button', {type: 'button', textContent: '▶ Ouvir amostra'}), live = make('button', {type: 'button', className: 'go', textContent: 'Testar neste aparelho'}), send = make('button', {type: 'button', textContent: '➤ Enviar este áudio', hidden: true});
  const vote = [['👍', 'Gostei'], ['👎', 'Não gostei']].map(([e, t]) => { const b = make('button', {type: 'button', textContent: e}); b.setAttribute('aria-label', t + ': ' + name); return b });
  const drawVotes = () => vote.forEach(b => b.setAttribute('aria-pressed', marks[id]?.vote === b.textContent)); drawVotes();
  for (const b of vote) b.onclick = () => { const m = marks[id] ||= {}; m.vote = m.vote === b.textContent ? undefined : b.textContent; keep(); drawVotes() };
  const box = make('div', {className: 'card'}, make('div', {className: 'top'}, make('h3', {textContent: name}), ...vote), make('p', {className: 'mut', textContent: `Voz ${kind} · ${mb} MB · ${license}`}), make('div', {className: 'two'}, sample, live), bar, state, send);
  sample.onclick = () => { stopAll(); player.src = `samples/${id}-${$('phrase').value}.mp3`; player.play().then(() => { unlocked = true }).catch(() => { state.textContent = 'Não consegui tocar a amostra.' }) };
  live.onclick = async () => {
    const text = $('text').value.trim(); if (!text) { $('text').focus(); return }
    if (busy) return; stopAll(); unlock(); lock(true); state.classList.remove('bad'); send.hidden = true;
    try {
      if (loaded !== id) {
        document.querySelector('.card.on')?.classList.remove('on'); start(); bar.hidden = false; bar.value = 0; state.textContent = 'Baixando a voz…';
        const r = await ask({load: {engine, dir, sid}}, n => { bar.value = n; state.textContent = n < mb * 1e6 * .98 ? `Baixando: ${num(n / 1e6, 0)} de ${mb} MB` : 'Preparando a voz…' });
        loaded = id; box.classList.add('on'); bar.hidden = true; (marks[id] ||= {}).load = Math.round(r.ms / 100) / 10;
      }
      state.textContent = 'Criando o áudio…'; const r = await ask({say: text}), secs = r.audio.length / r.rate, file = await toMp3(r.audio, r.rate);
      if (url) URL.revokeObjectURL(url); player.src = url = URL.createObjectURL(file);
      Object.assign(marks[id] ||= {}, {made: Math.round(r.ms / 100) / 10, length: Math.round(secs * 10) / 10}); keep();
      state.textContent = `Pronto: levou ${num(r.ms / 1000)} s para criar ${num(secs)} s de fala.`; live.textContent = '▶ Falar de novo';
      await player.play().catch(() => { state.textContent += ' O navegador segurou o som: toque em “Falar de novo”.' });
      let can = false; try { can = !!navigator.canShare?.({files: [file]}) } catch (e) {}
      send.hidden = false; send.textContent = can ? '➤ Enviar este áudio' : '⬇ Baixar este áudio';
      send.onclick = async () => {
        if (can) return navigator.share({files: [file]}).catch(e => { if (e.name !== 'AbortError') state.textContent = 'Não consegui abrir o compartilhamento.' });
        const a = make('a', {href: url, download: 'fala.mp3'}); document.body.append(a); a.click(); a.remove();
      };
    } catch (e) { loaded = ''; bar.hidden = true; state.classList.add('bad'); state.textContent = 'Não funcionou neste aparelho: ' + e.message; (marks[id] ||= {}).error = String(e.message).slice(0, 120); keep() }
    lock(false);
  };
  buttons.push(live); return box;
}
$('phrase').replaceChildren(...PHRASES.map((p, i) => new Option(p, i))); $('text').value = PHRASES[0]; $('phrase').onchange = () => { $('text').value = PHRASES[$('phrase').value] };
for (const [title, about, voices] of GROUPS) $('list').append(make('div', {}, make('h2', {textContent: title}), make('p', {className: 'mut', textContent: about})), ...voices.map(card));
/* Every Portuguese voice that the phone shows to pages, and two tests: the default one, and a lower tone */
function speak(voice, pitch = 1) {
  stopAll(); const u = new SpeechSynthesisUtterance($('text').value); u.lang = 'pt-BR'; u.pitch = pitch; if (voice) u.voice = voice;
  u.onerror = e => { if (!/interrupted|canceled/.test(e.error)) $('phoneNote').textContent = 'A voz falhou: ' + e.error }; speechSynthesis.speak(u);
}
let phoneVoices = [];
function drawPhone() {
  phoneVoices = speechSynthesis.getVoices().filter(v => /^pt/i.test(v.lang));
  const say = (text, ...a) => { const b = make('button', {type: 'button', textContent: text}); b.onclick = () => speak(...a); return b }, br = phoneVoices.find(v => /^pt[-_]BR/i.test(v.lang));
  $('phoneList').replaceChildren(...phoneVoices.map(v => say(v.name + (/BR/i.test(v.lang) ? '' : ' (' + v.lang + ')'), v)), ...(br ? [say(br.name + ', tom grave', br, .6)] : []));
  $('phoneNote').textContent = phoneVoices.length ? '' : 'Este navegador não mostrou nenhuma voz em português.';
}
if (window.speechSynthesis) { drawPhone(); speechSynthesis.onvoiceschanged = drawPhone; setTimeout(drawPhone, 1500); $('phone').onclick = () => speak() } else $('phone').disabled = true;
$('copy').onclick = async () => {
  const lines = GROUPS.flatMap(g => g[2]).filter(v => marks[v[0]]).map(([id, name]) => { const m = marks[id]; return `${name}: ${m.vote || 'sem nota'}${m.made ? `, criou ${m.length} s em ${m.made} s` : ''}${m.load ? `, abriu em ${m.load} s` : ''}${m.error ? `, erro: ${m.error}` : ''}` });
  const text = 'Teste de vozes\n' + (lines.join('\n') || 'Nada marcado ainda') + '\nVozes do aparelho: ' + (phoneVoices.map(v => v.name).join(', ') || 'nenhuma') + '\nAparelho: ' + navigator.userAgent;
  try { await navigator.clipboard.writeText(text); $('note').textContent = 'Copiado. Agora é só colar na conversa.' } catch (e) { $('note').textContent = text }
};
$('clean').onclick = async () => { worker?.terminate(); worker = null; loaded = ''; await caches.delete('vozes-1').catch(() => {}); document.querySelector('.card.on')?.classList.remove('on'); $('note').textContent = 'Vozes apagadas deste aparelho.' };
