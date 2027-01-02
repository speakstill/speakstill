/* SpeakStill: free text-to-speech app for people who cannot speak.
   Copyright (C) 2026 Arthur Mello. License: GPL-3.0 (see LICENSE). */
'use strict';
const $ = id => document.getElementById(id);
const VERSION = '1.0.7'; /* the same number as in sw.js; the end of the settings shows it, so who asks for help can tell which one they have */
const all = q => document.querySelectorAll(q);

/* ---------- Small helpers ---------- */
const load = (k, d) => { try { return JSON.parse(localStorage.getItem('ss_' + k)) ?? d } catch (e) { return d } };
/* These stay in the memory of the page and are saved whole. `seen` is how this tab last knew each one, to notice when another tab changed it */
const SHARED = ['phrases', 'tags', 'trashed', 'offered', 'recent', 'recentOther', 'lastText', 'helper', 'lang'], seen = {};
const stored = k => { try { return localStorage.getItem('ss_' + k) } catch (e) { return null } };
const save = (k, v) => { try { const s = JSON.stringify(v); localStorage.setItem('ss_' + k, s); if (SHARED.includes(k)) seen[k] = s } catch (e) { notify(t('noSave')) } };
const loadList = k => { const v = load(k, []); return Array.isArray(v) ? v : [] };
const newId = () => self.crypto?.randomUUID?.() || Date.now().toString(36) + Math.random().toString(36).slice(2);
/* Compares texts ignoring case, accents and punctuation. Emoji-only texts are compared as they are. */
const norm = s => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim() || s.trim();
const notify = s => { $('notice').textContent = $('noticeBig').textContent = s };
function make(tag, props = {}, ...children) { const e = Object.assign(document.createElement(tag), props); e.append(...children); return e }
function button(label, action, name, className = '') {
  const b = make('button', {type: 'button', textContent: label, onclick: action, className});
  if (name) { b.setAttribute('aria-label', name); b.title = name }
  return b;
}

const isApple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1), isAndroid = /Android/.test(navigator.userAgent);

/* ---------- Language ---------- */
function deviceLang() {
  for (const l of navigator.languages || [navigator.language || 'en']) { const c = l.slice(0, 2).toLowerCase().replace(/^in$/, 'id'); if (I18N[c]) return c }
  return 'en';
}
let lang = I18N[load('lang', '')] ? load('lang', '') : deviceLang();
/* In the Android app, a text can have its own version, with "App" at the end of the name */
const t = (k, v = {}) => ((window.nativeApp ? I18N[lang][k + 'App'] : undefined) ?? I18N[lang][k] ?? I18N.en[k] ?? k).replace(/\{(\w+)\}/g, (_, n) => v[n] ?? '');
const speechLang = () => (navigator.languages || []).find(l => l.length > 2 && l.toLowerCase().startsWith(lang)) || I18N[lang].speech;
/* Only who has none of our languages needs the translation of the browser */
if (!load('lang', '') && !(navigator.languages || [navigator.language || 'en']).some(l => I18N[l.slice(0, 2).toLowerCase().replace(/^in$/, 'id')])) {
  document.documentElement.removeAttribute('translate'); document.documentElement.classList.remove('notranslate'); document.querySelector('meta[name=google]').remove();
}
function translatePage() {
  document.documentElement.lang = lang === 'zh' ? 'zh-Hans' : lang;
  for (const e of all('[data-t]')) e.textContent = t(e.dataset.t);
  for (const e of all('[data-ta]')) e.setAttribute('aria-label', t(e.dataset.ta));
  for (const e of all('[data-tp]')) e.placeholder = t(e.dataset.tp);
}

/* ---------- Phrases and tags. Every phrase has an id that never changes ---------- */
const COLORS = Object.keys(I18N.en.colorNames);
const hint = s => HINTS.find(h => h[0].test(norm(s)));
const DEFAULT_TAGS = [['urgent', '🚨', 'red'], ['answers', '💬', 'green'], ['needs', '💧', 'blue'], ['talk', '❤️', 'purple']];
const DEFAULT_PHRASES = {
  urgent: ['help', 'pain', 'breath', 'choking', 'ambulance'],
  answers: ['yes', 'no', 'wait', 'thanks', 'please', 'askYesNo', 'notThat', 'again', 'maybe', 'dontKnow'],
  needs: ['bathroom', 'thirsty', 'position', 'cold', 'hot', 'rest', 'unwell', 'suction', 'hungry', 'medicine', 'pillow', 'itch', 'alone'],
  talk: ['love', 'usesApp', 'morning', 'night', 'howAreYou', 'fine', 'stay'],
};
const STARTER_ICONS = {choking: '😮‍💨', suction: '🩺', unwell: '🤢', ambulance: '🚑', askYesNo: '🙋', notThat: '❌', again: '🔁', maybe: '🤷', dontKnow: '❓', hungry: '🍽️', medicine: '💊', pillow: '🛏️', itch: '🖐️', alone: '🚪', usesApp: '📱', morning: '☀️', night: '🌙', howAreYou: '👋', fine: '😊', stay: '🤝'};
const starters = () => Object.entries(DEFAULT_PHRASES).flatMap(([tag, ks]) => ks.map(k => ({id: newId(), text: I18N[lang].phraseSet[k], tag, k})));
let tags = load('tags', null);
if (!Array.isArray(tags)) tags = DEFAULT_TAGS.map(([id, emoji, color]) => ({id, emoji, color, name: I18N[lang].tagSet[id], k: id}));
/* Ready-made phrases already offered on this device. Those that come in a later version are offered once. Up to version 16 there were only these */
const allStarters = () => Object.values(DEFAULT_PHRASES).flat();
const FIRST_STARTERS = ['help', 'pain', 'breath', 'yes', 'no', 'wait', 'thanks', 'please', 'bathroom', 'thirsty', 'position', 'cold', 'hot', 'rest', 'love'];
let phrases = load('phrases', null), offered = load('offered', null);
if (!Array.isArray(offered)) offered = Array.isArray(phrases) ? FIRST_STARTERS : allStarters();
if (!Array.isArray(phrases)) phrases = starters();
save('offered', offered);
save('tags', tags); save('phrases', phrases);
let trashed = loadList('trashed'), recent = loadList('recent'), filter = load('filter', '');
/* Each language has its own history: a sentence in Portuguese must not be read by an English voice. `recent` is the one of the language in use */
/* A huge text in a copy, by accident or on purpose, froze the app, and again each time it opened */
const TEXT_MAX = 20000, PHRASES_MAX = 3000, fits = x => typeof x === 'string' && x.length <= TEXT_MAX;
const isList = v => Array.isArray(v) ? v.filter(x => fits(x) && x.trim()) : [];
const pickLangs = o => Object.fromEntries(Object.keys(I18N).map(l => [l, isList(o?.[l])]).filter(([, v]) => v.length));
let recentOther = pickLangs(load('recentOther', {}));
/* A ready-made phrase can have one recording in each language. The one in use is under its id, and "ids" keeps those of the other languages */
const idsOf = p => [p.id, ...Object.values(p.ids || {})];
const tagOf = id => tags.find(x => x.id === id);
const tagLabel = x => (x.emoji + ' ' + x.name).trim();
const guessTag = s => tagOf(hint(s)?.[2] || 'talk')?.id || '';
const createPhrase = (text, tag) => ({id: newId(), text, tag: tag ?? guessTag(text)});
const iconOf = p => (p.k && p.text === I18N[lang].phraseSet[p.k] && STARTER_ICONS[p.k]) || hint(p.text)?.[1] || tagOf(p.tag)?.emoji || '💬';
/* Order on screen: tags in the chosen order and, inside each one, its phrases */
const inOrder = () => [...tags.flatMap(x => phrases.filter(p => p.tag === x.id)), ...phrases.filter(p => !tagOf(p.tag))];

function setLang(next) {
  const before = lang, old = I18N[lang]; lang = next; save('lang', next);
  /* Starter phrases and tags that were never edited follow the language; anything personal stays as it is */
  for (const p of [...phrases, ...trashed]) {
    const from = p.k && [before, ...Object.keys(I18N)].find(l => I18N[l].phraseSet[p.k] === p.text); if (!from || from === next) continue;
    if (recordings.has(p.id) || p.ids) { p.ids = {...p.ids, [from]: p.id}; p.id = p.ids[next] || newId() }
    p.text = I18N[next].phraseSet[p.k];
  }
  if (next !== before) {
    recentOther[before] = recent; recent = recentOther[next] || []; delete recentOther[next]; save('recentOther', recentOther); save('recent', recent);
    if (saidText) { if (lastText === saidText) { lastText = ''; save('lastText', '') } setText('') }
  }
  for (const x of tags) if (x.k && x.name === old.tagSet[x.k]) x.name = I18N[lang].tagSet[x.k];
  save('phrases', phrases); save('trashed', trashed); save('tags', tags);
  /* The external voices follow too. A cloned or created voice is personal, so it is never replaced */
  save('voiceLang', null); const voices = loadList('extVoices'), mine = voices.find(v => v.id === load('extVoice', '')), ready = voices.filter(v => !v.own);
  if (mine && !mine.own && !mine.langs?.includes(next)) { const other = ready.find(v => v.langs?.[0] === next) || ready.find(v => v.langs?.includes(next)); if (other) save('extVoice', other.id) }
  hush(); renderAll();
}

/* ---------- Audio database ---------- */
const done = r => new Promise((ok, bad) => { r.onsuccess = () => ok(r.result); r.onerror = () => bad(r.error) });
let opening = null, slow = false;
/* If the phone takes long to open it, or closes it later, the app keeps trying instead of losing the recordings */
const openDatabase = () => opening ||= new Promise((ok, bad) => {
  const fail = e => { opening = null; bad(e) };
  try {
    const r = indexedDB.open('speakstill', 1);
    r.onupgradeneeded = () => {
      const missing = n => !r.result.objectStoreNames.contains(n);
      for (const n of ['recordings', 'cache']) if (missing(n)) r.result.createObjectStore(n);
      if (missing('usage')) r.result.createObjectStore('usage').createIndex('time', 'time');
    };
    r.onsuccess = () => { slow = false; r.result.onclose = () => { opening = null }; r.result.onversionchange = () => { r.result.close(); opening = null }; ok(r.result) };
    r.onerror = () => fail(r.error);
  } catch (e) { fail(e) }
});
/* Speech must never wait forever: 4 seconds the first time and, while it is still opening, almost nothing */
function databaseSoon(limit = slow ? 300 : 4000) {
  return new Promise((ok, bad) => {
    const timer = setTimeout(() => { slow = true; bad(new Error('database timeout')) }, limit);
    openDatabase().then(ok, bad).finally(() => clearTimeout(timer));
  });
}
async function db(stores, mode, fn) {
  let tx;
  try { tx = (await databaseSoon()).transaction(stores, mode) }
  catch (e) { if (e.name !== 'InvalidStateError') throw e; opening = null; tx = (await databaseSoon()).transaction(stores, mode) } /* it was closed by the phone */
  const end = new Promise((ok, bad) => { tx.oncomplete = ok; tx.onerror = tx.onabort = () => bad(tx.error || new Error('database')) });
  end.catch(() => {});
  const v = await fn(...[].concat(stores).map(s => tx.objectStore(s))); await end; return v;
}
let recordings = new Map(); /* phrase id -> text that the recording says */
const FIRST_TEXTS = {
  zh: {breath: ['我喘不过气'], choking: ['我噎住了'], yes: ['是'], please: ['麻烦你了', '麻烦您了']},
  ru: {usesApp: ['Я говорю с помощью этого приложения. Дайте мне время напечатать.'], choking: ['Я задыхаюсь']},
  id: {please: ['Tolong, ya'], suction: ['Tolong sedot lendir saya'], again: ['Bisa diulang?'], usesApp: ['Saya berbicara dengan aplikasi ini. Beri saya waktu untuk mengetik.']}
};
const firstIn = p => p.k && Object.keys(FIRST_TEXTS).find(l => FIRST_TEXTS[l][p.k]?.includes(p.text));
async function readRecordings() {
  recordings = await db('recordings', 'readonly', store => new Promise((ok, bad) => {
    const m = new Map(), c = store.openCursor();
    c.onerror = () => bad(c.error);
    c.onsuccess = () => { const x = c.result; if (!x) return ok(m); m.set(x.key, x.value.text); x.continue() };
  }));
}
const putRecording = (id, text, blob) => db('recordings', 'readwrite', s => done(s.put({text, blob, time: Date.now()}, id)));
const getRecording = id => db('recordings', 'readonly', s => done(s.get(id)));
const removeRecording = id => db('recordings', 'readwrite', s => done(s.delete(id)));
/* A recording is used only while it still says what is written in the phrase */
const recordingFits = p => recordings.has(p.id) && norm(recordings.get(p.id)) === norm(p.text);
const phraseWithRecording = (text, id) => phrases.find(p => p.id === id && norm(p.text) === norm(text) && recordingFits(p)) || phrases.find(p => norm(p.text) === norm(text) && recordingFits(p));
const getCached = k => db(['cache', 'usage'], 'readwrite', async (c, u) => { const b = await done(c.get(k)); if (b) u.put({time: Date.now()}, k); return b }).catch(() => undefined);
async function putCached(k, blob) {
  await db(['cache', 'usage'], 'readwrite', (c, u) => { c.put(blob, k); u.put({time: Date.now()}, k) });
  /* Cleaning looks only at dates, without opening the audio */
  await db(['cache', 'usage'], 'readwrite', async (c, u) => {
    const n = await done(u.count()); if (n <= 400) return;
    for (const old of await done(u.index('time').getAllKeys(null, n - 300))) { c.delete(old); u.delete(old) }
  });
}
/* The key of each saved audio contains its sentence. Only those of saved phrases stay */
async function forgetSpoken(only) {
  const keep = new Set(phrases.flatMap(p => [p.text.trim(), ...(p.k ? Object.values(I18N).map(l => l.phraseSet[p.k]) : [])]));
  await db(['cache', 'usage'], 'readwrite', async (c, u) => {
    for (const k of await done(c.getAllKeys())) { const x = k.split('|').slice(3).join('|'); if (!keep.has(x) && (only === undefined || x === only)) { c.delete(k); u.delete(k) } }
  });
}
const clearStores = (...names) => db(names, 'readwrite', (...stores) => { for (const s of stores) s.clear() });
async function tidy() {
  await readRecordings(); askToKeep();
  /* Ready-made phrases corrected after a review: who has the first text gets the new one, unless there is a recording of it */
  const corrected = [...phrases, ...trashed].filter(p => firstIn(p) && !recordings.has(p.id));
  if (corrected.length) { for (const p of corrected) p.text = I18N[firstIn(p)].phraseSet[p.k]; save('phrases', phrases); save('trashed', trashed); drawPhrases() }
  const limit = Date.now() - 30 * 864e5;
  for (const x of trashed.filter(x => x.when < limit)) for (const id of idsOf(x)) await removeRecording(id);
  trashed = trashed.filter(x => x.when >= limit); save('trashed', trashed);
  /* A recording without its phrase: recreate the phrase instead of losing the recording */
  for (const [id, text] of recordings) if (![...phrases, ...trashed].some(p => idsOf(p).includes(id))) { phrases.push({...createPhrase(text), id}); save('phrases', phrases) }
  drawPhrases(); if (!$('editor').hidden) drawList();
}

/* ---------- Photos of the phrases. They have a database of their own, so a page still open with an older version keeps its recordings ---------- */
const PHOTO = 320, PHOTO_MB = 30, photos = new Map(); /* id of the photo -> its address in the memory of the page */
let photoBase = null;
const openPhotos = () => photoBase ||= new Promise((ok, bad) => {
  const r = indexedDB.open('speakstill-photos', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('photos');
  r.onsuccess = () => { r.result.onclose = () => { photoBase = null }; ok(r.result) }; r.onerror = () => bad(r.error);
}).catch(e => { photoBase = null; throw e });
async function photoStore(mode, fn) {
  const tx = (await openPhotos()).transaction('photos', mode), end = new Promise((ok, bad) => { tx.oncomplete = ok; tx.onerror = tx.onabort = () => bad(tx.error || new Error('photos')) });
  end.catch(() => {}); const v = await fn(tx.objectStore('photos')); await end; return v;
}
const getPhoto = id => photoStore('readonly', s => done(s.get(id)));
async function putPhoto(blob) { const id = newId(); await photoStore('readwrite', s => done(s.put(blob, id))); photos.set(id, URL.createObjectURL(blob)); return id }
/* Loads the ones in use. When cleaning, erases those that no phrase uses, here or in another tab */
async function readPhotos(clean) {
  const mine = () => new Set([...phrases, ...trashed, ...loadList('phrases'), ...loadList('trashed')].map(p => p.photo).filter(Boolean));
  if (!clean && ![...mine()].some(id => !photos.has(id))) return;
  for (const id of await photoStore('readonly', s => done(s.getAllKeys()))) {
    if (mine().has(id)) { if (!photos.has(id)) { const b = await getPhoto(id); if (b) photos.set(id, URL.createObjectURL(b)) } continue }
    if (clean) { await photoStore('readwrite', s => done(s.delete(id))); URL.revokeObjectURL(photos.get(id)); photos.delete(id) }
  }
  drawPhrases(); if (!$('editor').hidden && !$('list').contains(document.activeElement)) drawList();
}
/* The middle of the picture, small. Drawing it again also takes away the place and the date that cameras write inside the file */
async function shrinkPhoto(file) {
  const u = URL.createObjectURL(file), i = new Image();
  try {
    i.src = u; await i.decode(); const w = i.naturalWidth, h = i.naturalHeight, s = Math.min(w, h); if (!s) throw new Error('photo');
    const c = make('canvas', {width: PHOTO, height: PHOTO}), d = c.getContext('2d'); d.fillStyle = '#fff'; d.fillRect(0, 0, PHOTO, PHOTO);
    d.drawImage(i, (w - s) / 2, (h - s) / 2, s, s, 0, 0, PHOTO, PHOTO);
    return await new Promise((ok, bad) => c.toBlob(b => b ? ok(b) : bad(new Error('photo')), 'image/jpeg', .85));
  } finally { URL.revokeObjectURL(u) }
}
/* What stands for the phrase: its photo or, without one, the icon */
function pictureOf(p) {
  const u = p.photo && photos.get(p.photo); if (u) return make('img', {className: 'photo', src: u, alt: '', draggable: false});
  const i = make('span', {textContent: iconOf(p)}); i.setAttribute('aria-hidden', 'true'); return i;
}

/* ---------- Speaking ---------- */
const API = 'https://api.elevenlabs.io', canSpeak = 'speechSynthesis' in window, player = new Audio();
const SILENCE = 'data:audio/wav;base64,' + btoa('RIFF\x44\x03\0\0WAVEfmt \x10\0\0\0\x01\0\x01\0\x40\x1f\0\0\x40\x1f\0\0\x01\0\x08\0data\x20\x03\0\0' + '\x80'.repeat(800));
let turn = 0, request = null, currentUrl = '', unlocked = false, utterances = [], now = {phase: '', text: '', since: 0};
const modelNow = () => load('model', 'eleven_flash_v2_5');
/* A name, a medicine or a shortcut can be said in another way. The key of the audio has a short number of what is really said, so a corrected word is made again */
const cacheKey = text => { const x = aloud(text); return [load('extVoice', ''), modelNow(), lang + (x === text ? '' : '~' + sig(x)), text].join('|') };
const externalReady = () => load('source', 'device') === 'eleven' && load('apiKey', '') && load('extVoice', '');

function setPhase(phase, text = '') {
  now = {phase, text, since: Date.now()};
  drawSpeak(); drawSaid();
  for (const b of all('[data-says]')) {
    const me = !!phase && b.dataset.says === text;
    b.classList.toggle('loading', me && phase === 'loading'); b.classList.toggle('speaking', me && phase === 'speaking');
  }
}
let keyOnTest = ''; /* a new key is kept only after ElevenLabs accepts it */
async function callApi(path, options = {}) {
  let r;
  try { r = await fetch(API + path, {cache: 'no-store', credentials: 'omit', ...options, headers: {'xi-api-key': keyOnTest || load('apiKey', ''), ...(options.headers || {})}}) }
  catch (e) { if (e.name === 'AbortError') throw e; throw new Error(t('offline')) }
  if (r.ok) return r;
  let d = {}; try { d = (await r.json()).detail || {} } catch (e) {}
  const code = String(d.status || d.code || ''), msg = typeof d.message === 'string' ? d.message : '';
  if (code.includes('quota')) throw new Error(t('noCredits'));
  if (r.status === 401) throw new Error(t('refused'));
  if (r.status === 429) throw new Error(t('busy'));
  if (r.status === 402) throw Object.assign(new Error(t('needsPlan')), {paidVoice: /library/i.test(msg)});
  const about = code + ' ' + msg, badModel = /model/i.test(about) && [400, 404, 422].includes(r.status);
  /* ElevenLabs retires its ready-made voices during 2027, and a person can also delete a voice there */
  const voiceGone = !badModel && /voice/i.test(about) && /not.?found|does not exist|no longer|expired|deprecated|retired|removed/i.test(about);
  throw Object.assign(new Error(t('apiError', {n: r.status, x: msg})), {badModel, voiceGone});
}
/* ---------- Words that the voice says in another way. The screen keeps what was written, and only the voice changes ---------- */
const WORDS_MAX = 200, WORD = 40, SAID = 200, wordKey = s => s.normalize('NFC').toLowerCase();
const cleanWords = o => Object.fromEntries(Object.keys(I18N).map(l => [l, (Array.isArray(o?.[l]) ? o[l] : [])
  .filter(x => Array.isArray(x) && isText(x[0]) && isText(x[1]) && x[0].length <= WORD && x[1].length <= SAID).map(x => [x[0].trim(), x[1].trim()]).slice(0, WORDS_MAX)]).filter(([, v]) => v.length));
const wordsNow = () => cleanWords(load('words', {}))[lang] || [];
const saveWords = list => save('words', {...cleanWords(load('words', {})), [lang]: list});
/* Whole words only, so "dr" does not change "drink". Chinese has no spaces between words */
function aloud(text) {
  const list = wordsNow(); if (!list.length) return text;
  const say = new Map(list.map(([a, b]) => [wordKey(a), b])), cjk = k => /[\u3400-\u9fff]/.test(k);
  const any = f => [...say.keys()].filter(f).sort((a, b) => b.length - a.length).map(k => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  const spaced = any(k => !cjk(k)), joined = any(cjk), letter = '\\p{L}\\p{M}\\p{N}';
  const re = [spaced && `(^|[^${letter}])(${spaced})(?![${letter}])`, joined && `()(${joined})`].filter(Boolean).join('|');
  return text.normalize('NFC').replace(new RegExp(re, 'giu'), (m, ...g) => { const at = g[1] === undefined ? 2 : 0; return (g[at] || '') + (say.get(wordKey(g[at + 1])) ?? g[at + 1]) });
}
/* Longer texts, usually pasted by mistake, would spend many credits at once */
const PAID_LIMIT = 2000;
async function generate(text, signal) {
  const words = aloud(text); if (words.length > PAID_LIMIT) throw new Error(t('tooLong', {n: PAID_LIMIT}));
  const voice = load('extVoice', ''), model = modelNow(), key = cacheKey(text);
  try {
    const r = await callApi('/v1/text-to-speech/' + encodeURIComponent(voice) + '?output_format=mp3_44100_64',
      {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({text: words, model_id: model, language_code: lang}), signal});
    const blob = await r.blob();
    if (!blob.size || !/^(audio\/|application\/octet-stream)/.test(blob.type)) throw new Error(t('apiError', {n: r.status, x: ''}));
    putCached(key, blob).catch(() => {}); return blob;
  } catch (e) {
    if (e.badModel && model !== 'eleven_flash_v2_5') { save('model', 'eleven_flash_v2_5'); $('model').value = 'eleven_flash_v2_5'; return generate(text, signal) }
    if (e.paidVoice || e.voiceGone) { dropVoice(voice); e.message = t(e.paidVoice ? 'paidVoice' : 'voiceGone') }
    throw e;
  }
}
/* A voice that does not work any more leaves the list. Others may have gone together, so the list is asked again, once. Without any voice left, the phone speaks */
let listedAgain = false;
function dropVoice(id) {
  const left = loadList('extVoices').filter(v => v.id !== id); save('extVoices', left); if (!left.length) save('extVoice', ''); drawExternalVoices();
  if (listedAgain) return; listedAgain = true;
  findVoices(id).catch(e => { if (e.none) { save('extVoices', []); save('extVoice', ''); drawExternalVoices() } });
}
async function play(blob, text, mine) {
  if (currentUrl) URL.revokeObjectURL(currentUrl);
  player.src = currentUrl = URL.createObjectURL(blob);
  player.playbackRate = Number($('rate').value);
  player.onended = () => { if (mine === turn) setPhase('') };
  await player.play(); unlocked = true; if (mine === turn) setPhase('speaking', text);
}
/* iPhone allows sound only if it starts inside the tap */
function unlockAudio() { if (unlocked) return; player.src = SILENCE; player.play().then(() => { unlocked = true }).catch(() => {}) }
/* The same goes for the phone voice, and there the refusal has no error: only silence. When ElevenLabs fails, seconds after the tap,
   it would be too late to ask. So the first tap already asks, with nothing to say */
let voiceUnlocked = false;
function unlockVoice() {
  if (voiceUnlocked || !canSpeak || !isApple) return; voiceUnlocked = true;
  const u = new SpeechSynthesisUtterance(' '); u.volume = 0; speechSynthesis.speak(u); speechSynthesis.cancel();
}
function hush() {
  turn++; if (request) { request.abort(); request = null }
  player.onended = null; player.pause(); utterances = [];
  if (canSpeak) speechSynthesis.cancel();
  setPhase('');
}
/* Long texts freeze the Chrome voice, so they are spoken in pieces. No lookbehind here: iPhones before iOS 16.4 would refuse the whole file */
function pieces(text) {
  const out = []; let cur = '';
  const units = (text.match(/[^.!?;。！？；\n]+[.!?;。！？；\n]*|[.!?;。！？；\n]+/g) || [text])
    .flatMap(s => s.length > 180 ? s.match(/[^, ，、]*[, ，、]|[^, ，、]+$/g) : [s]).flatMap(s => s.length > 180 ? s.match(/[\s\S]{1,180}/g) : [s]);
  for (const u of units) { if ((cur + u).length > 180 && cur.trim()) { out.push(cur); cur = '' } cur += u }
  if (cur.trim()) out.push(cur); return out;
}
/* Apple devices also list joke voices and very robotic ones. They go to the end, because the first of the list speaks until someone chooses */
const oddVoice = v => /eloquence/i.test(v.voiceURI) || /^(Albert|Bad News|Bahh|Bells|Boing|Bubbles|Cellos|Eddy|Flo|Fred|Good News|Grandma|Grandpa|Jacques|Jester|Junior|Kathy|Organ|Ralph|Reed|Rocko|Sandy|Shelley|Superstar|Trinoids|Whisper|Wobble|Zarvox)\b/.test(v.name);
function deviceVoices() {
  /* Old phones call Indonesian "in" */
  const re = lang === 'zh' ? /^(zh|cmn)\b/i : lang === 'id' ? /^(id|in)\b/i : new RegExp('^' + lang + '\\b', 'i'), code = v => v.lang.replace(/_/g, '-');
  const best = speechLang().toLowerCase();
  return speechSynthesis.getVoices().filter(v => re.test(code(v))).sort((a, b) => oddVoice(a) - oddVoice(b) || (code(b).toLowerCase() === best) - (code(a).toLowerCase() === best));
}
/* Google's voices on Android have only a code, and the phone does not say who speaks.
   This list comes from Readium Speech (https://github.com/readium/speech, BSD-3-Clause) */
const WOMEN = 'dfc ruc rue idc idd frc fra vlf caa cac tpc iob iog tpf sfg gba gbc gbg aua auc ena enc jfb sfs afs pte dea nfh eee eea eec esc sfb'.split(' ');
const MEN = 'rud ruf ide dfz frd frb cab cad iom iol tpd rjs gbb gbd aub aud end ene jmn pmj ptd deb deg eed eef esd esf'.split(' ');
const voiceCode = v => /^[a-z]{2,3}-[a-z]{2}-x-([a-z]{3})-/i.exec(v.voiceURI)?.[1].toLowerCase();
/* The same person can be there twice, on the phone and through the internet, so both have the same number */
function voiceTitles(list) {
  const seen = {};
  return list.map(v => {
    const c = voiceCode(v), place = v.lang.split(/[-_]/)[1]; let name = v.name;
    if (c || /-language$/i.test(v.voiceURI)) {
      const kind = WOMEN.includes(c) ? 'female' : MEN.includes(c) ? 'male' : 'voice', all = seen[kind + place] = seen[kind + place] || [];
      if (c && !all.includes(c)) all.push(c);
      name = c ? t(kind) + ' ' + (all.indexOf(c) + 1) : t('deviceDefault');
      if (place) try { name += ' – ' + new Intl.DisplayNames([document.documentElement.lang], {type: 'region'}).of(place.toUpperCase()) } catch (e) {}
    } else if (!window.nativeApp) return name;
    return name + (v.localService === false ? ` (${t('online')})` : '');
  });
}
/* Some voices need the internet. Without it, the same voice speaks from the phone, or the first one that is there */
function offlineVoice(voice) {
  const list = deviceVoices().filter(v => v.localService !== false); return list.find(v => voiceCode(v) && voiceCode(v) === voiceCode(voice)) || list[0];
}
function speakWithDevice(text, mine, wasBusy, instead) {
  if (!canSpeak) { notify(t('noSpeech')); setPhase(''); return }
  const voice = instead || speechSynthesis.getVoices().find(v => v.voiceURI === $('deviceVoice').value); let gaveUp = false;
  const start = () => {
    if (mine !== turn) return;
    utterances = pieces(aloud(text)).map((p, i, list) => {
      const u = new SpeechSynthesisUtterance(p);
      if (voice) u.voice = voice; u.lang = voice ? voice.lang : speechLang(); u.rate = Number($('rate').value);
      if (i === list.length - 1) u.onend = () => { if (mine === turn) setPhase('') };
      u.onerror = e => {
        if (gaveUp || mine !== turn || ['canceled', 'interrupted'].includes(e.error)) return; gaveUp = true;
        const other = !instead && voice?.localService === false && offlineVoice(voice);
        if (other) { speechSynthesis.cancel(); return speakWithDevice(text, mine, true, other) }
        setPhase(''); notify(t('voiceFailed'));
      };
      return u;
    });
    setPhase('speaking', text); utterances.forEach(u => speechSynthesis.speak(u));
  };
  wasBusy ? setTimeout(start, 90) : start(); /* Android swallows the beginning right after a cancel */
}
/* Order: real recording, audio already created, ElevenLabs, phone voice */
async function say(text, id) {
  /* Repeated taps (tremor, hurry) neither restart nor spend credits again */
  if (now.text === text && (now.phase === 'loading' || now.phase === 'speaking' && Date.now() - now.since < 700)) return;
  const wasBusy = canSpeak && (speechSynthesis.speaking || speechSynthesis.pending);
  hush(); notify(''); const mine = turn, external = externalReady(), rec = phraseWithRecording(text, id);
  if (!external && !rec) return speakWithDevice(text, mine, wasBusy);
  unlockAudio(); unlockVoice(); setPhase('loading', text);
  for (const find of [rec && (() => getRecording(rec.id).then(r => r?.blob)), external && (() => getCached(cacheKey(text)))]) {
    if (!find) continue;
    const blob = await find().catch(() => null); if (mine !== turn) return;
    if (blob) try { await play(blob, text, mine); return } catch (e) { if (mine !== turn) return }
  }
  if (!external) return speakWithDevice(text, mine, wasBusy);
  const c = request = new AbortController(), limit = setTimeout(() => c.abort(), 6000);
  try {
    const blob = await generate(text, c.signal); if (mine !== turn) return;
    await play(blob, text, mine);
  } catch (e) {
    if (mine !== turn) return;
    notify(t('usedDevice', {x: e.name === 'AbortError' ? t('slow') : e.name === 'NotAllowedError' ? t('blocked') : e.message}));
    speakWithDevice(text, mine, false);
  } finally { clearTimeout(limit); if (request === c) request = null }
}
const HISTORY = 100;
function remember(text) {
  recent = [text, ...recent.filter(x => x !== text)].slice(0, HISTORY); save('recent', recent);
  if (!$('tab-history').hidden) drawRecent();
  setPhase(now.phase, now.text);
}
function speakNow(text, id) {
  text = text.trim(); if (!text) return;
  /* What is said stays on screen, so the user can show it to someone in a noisy place. A text still being written is not lost: it is only covered while the voice speaks */
  if (!$('text').value.trim() || saidText || $('text').value.trim() === text) keepSaid(text);
  say(text, id); remember(text);
}

/* ---------- One button to speak and to stop ---------- */
const sounding = () => !!now.phase || !player.paused || canSpeak && (speechSynthesis.speaking || speechSynthesis.pending);
const onlyStops = () => $('top').classList.contains('compact');
let pressed = 0, ended = 0;
function drawSpeak() {
  const b = $('speak'), stops = onlyStops() || sounding();
  if (b.classList.contains('stops') && !stops) ended = Date.now();
  b.textContent = t(stops ? 'stop' : 'speak'); b.classList.toggle('stops', stops); b.classList.toggle('loading', now.phase === 'loading');
}
function stopAll() { hush(); stopAlert(); preparing?.abort() }
/* The second tap of a tremor must not undo the first, and a tap to stop that comes just after the end must not start again */
function pressSpeak() {
  const time = Date.now(), again = time - pressed < 700;
  if (onlyStops()) { if (!again) pressed = time; return stopAll() }
  if (again) return;
  if (sounding()) { pressed = time; return stopAll() }
  if (saidText && time - ended < 600) return;
  pressed = time; speakTyped();
}

/* ---------- Text field ---------- */
let lastText = load('lastText', '');
/* The text already said stays in the field, but is not a draft: the next thing typed takes its place */
let saidText = '';
function keepSaid(s) { lastText = s; save('lastText', s); $('text').value = s; saidText = s; save('draft', ''); fitField(); if (document.activeElement === $('text')) selectSaid() }
function selectSaid() { if (saidText) $('text').setSelectionRange(0, $('text').value.length) }
/* While the voice speaks, the text is larger. If the field has another text, the one being said covers it */
function drawSaid() {
  const f = $('text'), on = !!now.phase, cover = on && f.value.trim() !== now.text;
  $('saying').hidden = !cover; $('saying').textContent = cover ? now.text : '';
  f.classList.toggle('said', on && !cover); f.classList.remove('large');
  if (on && !cover) { f.classList.add('large'); if (f.scrollHeight > f.clientHeight) f.classList.remove('large') }
}
function fitField() {
  const f = $('text'), b = $('clearText'), has = !!f.value;
  f.classList.remove('large'); f.style.height = ''; f.style.height = Math.min(220, Math.max(f.offsetHeight, f.scrollHeight + 4)) + 'px'; drawSaid();
  b.hidden = !has && !lastText; b.textContent = has ? '✕' : '↶';
  const n = t(has ? 'clearText' : 'bringText'); b.setAttribute('aria-label', n); b.title = n;
  drawSuggestions();
}
/* Saved phrases and past sentences that match what is being typed. First the ones that begin like it, then the ones that have its words */
function suggestionsFor(typed, max) {
  const q = norm(typed); if (!q) return [];
  const words = q.split(' '), cjk = /[\u3400-\u9fff]/.test(q), seen = new Set([q]), begins = [], has = [];
  for (const x of [...inOrder(), ...recent.map(text => ({text}))]) {
    const n = norm(x.text); if (seen.has(n)) continue;
    if (n.startsWith(q)) begins.push(x);
    else if (cjk ? n.includes(q) : q.length > 1 && words.every(w => (' ' + n).includes(' ' + w))) has.push(x);
    else continue;
    seen.add(n);
  }
  return [...begins, ...has].slice(0, max);
}
let suggestionsHeld = false;
function drawSuggestions() {
  if (suggestionsHeld) return;
  const big = load('simple', false) || load('size', ''), list = load('suggest', true) ? saidText ? [] : suggestionsFor($('text').value, big ? 2 : 3) : [];
  $('suggestions').hidden = !list.length;
  $('suggestions').replaceChildren(...list.map(x => {
    const b = button('', () => {
      /* The row stays for a moment, so the second tap of a double tap does not hit what is below it */
      suggestionsHeld = true; for (const o of $('suggestions').children) o.disabled = true;
      setTimeout(() => { suggestionsHeld = false; drawSuggestions() }, 700);
      keepSaid(x.text); speakNow(x.text, x.id);
    }, x.text);
    b.append(make('span', {textContent: x.text})); return b;
  }));
}
function setText(s) { saidText = ''; $('text').value = s; save('draft', s); fitField() }
function emptyText() { const s = $('text').value; if (s.trim()) { lastText = s; save('lastText', s) } setText('') }
function speakTyped() { const s = $('text').value; if (s.trim()) speakNow(s) }
$('speak').onclick = pressSpeak;
$('text').onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); speakTyped() } };
$('text').onfocus = () => setTimeout(selectSaid);
$('text').oninput = () => { saidText = ''; save('draft', $('text').value); fitField() };
$('clearText').onclick = () => { if ($('text').value) emptyText(); else { setText(lastText); $('text').focus() } };
$('repeat').onclick = $('repeatSimple').onclick = () => { if (recent[0]) speakNow(recent[0]) };
$('saying').onclick = () => { $('saying').hidden = true };
const currentText = () => $('text').value.trim() || recent[0] || '';

/* ---------- Call button: rings until someone taps stop ---------- */
/* The sound is built as a file and played in a loop, so on Android it follows the media volume */
function alertSound() {
  const rate = 22050, n = Math.round(rate * 2.1), d = new DataView(new ArrayBuffer(44 + n * 2));
  const str = (p, s) => { for (let i = 0; i < s.length; i++) d.setUint8(p + i, s.charCodeAt(i)) };
  str(0, 'RIFF'); d.setUint32(4, 36 + n * 2, true); str(8, 'WAVEfmt '); d.setUint32(16, 16, true); d.setUint16(20, 1, true); d.setUint16(22, 1, true);
  d.setUint32(24, rate, true); d.setUint32(28, rate * 2, true); d.setUint16(32, 2, true); d.setUint16(34, 16, true); str(36, 'data'); d.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    const s = i / rate, k = Math.floor(s / .3), x = s - k * .3; let v = 0;
    if (k < 6 && x < .26) v = Math.sign(Math.sin(2 * Math.PI * (k % 2 ? 1000 : 1500) * x)) * Math.min(1, x / .008, (.26 - x) / .008);
    d.setInt16(44 + i * 2, Math.round(v * 32000), true);
  }
  return new Blob([d], {type: 'audio/wav'});
}
const siren = window.nativeApp?.siren || new Audio(); siren.loop = true;
let ringing = null;
const drawCall = () => { $('call').classList.toggle('on', !!ringing); $('call').textContent = t(ringing ? 'stopCall' : 'call'); drawHelper(); drawUpdate() };
/* The page cannot know if the phone is silent, and no browser lets it call by itself. So the call is one tap away while it rings */
function drawHelper() {
  const {name = '', phone = ''} = load('helper', null) || {}, x = name.trim() || phone, was = $('helper').hidden, n = phone.replace(/[^\d+]/g, '');
  $('helper').hidden = !ringing || !n; $('helperNow').textContent = n ? x : '';
  $('callHelper').textContent = t('callHelper', {x}); $('callHelper').href = 'tel:' + n;
  /* Emergency numbers are short, and most do not take messages */
  $('writeHelper').hidden = n.length < 7; $('writeHelper').textContent = t('writeHelper', {x}); $('writeHelper').href = 'sms:' + n + (isApple ? '&' : '?') + 'body=' + encodeURIComponent(t('helpMessage'));
  if (was !== $('helper').hidden) fitTop();
}
for (const id of ['helperName', 'helperPhone']) $(id).oninput = () => { save('helper', {name: $('helperName').value, phone: $('helperPhone').value}); drawHelper() };
const mediaKeys = fn => { if ('mediaSession' in navigator) for (const a of ['pause', 'stop']) try { navigator.mediaSession.setActionHandler(a, fn) } catch (e) {} };
async function keepScreenOn() { try { if (ringing && !document.hidden) ringing.screen = await navigator.wakeLock.request('screen') } catch (e) {} }
function stopAlert() {
  if (!ringing) return;
  const {timer, screen} = ringing; ringing = null; clearInterval(timer); siren.pause();
  screen?.release?.().catch(() => {}); navigator.vibrate?.(0); mediaKeys(null); drawCall();
}
$('call').onclick = async () => {
  if (ringing) { if (Date.now() - ringing.since > 1000) stopAlert(); return } /* a double tap by tremor does not turn it off */
  hush(); notify('');
  if (!siren.src) siren.src = URL.createObjectURL(alertSound());
  siren.volume = 1; siren.currentTime = 0;
  const buzz = () => navigator.vibrate?.([600, 200, 600, 200, 600]);
  /* If a phone call or another app silences it, it comes back */
  ringing = {since: Date.now(), called: 0, quiet: false, screen: null, timer: setInterval(() => { if (ringing.quiet) return; buzz(); if (siren.paused) siren.play().catch(() => {}) }, 2500)};
  drawCall(); mediaKeys(stopAlert); buzz(); keepScreenOn();
  try { await siren.play() } catch (e) { if (ringing && e.name !== 'AbortError') notify(t('callBlocked')) }
};
document.addEventListener('visibilitychange', keepScreenOn);
/* Who answers the call must be able to hear, so the siren is quiet during it and comes back with the person, who may still need help.
   The page only knows that the phone took the screen right after the tap. The Android app sees the real call, in AlarmService */
if (!window.nativeApp) {
  $('callHelper').addEventListener('click', () => { if (ringing) ringing.called = Date.now() });
  document.addEventListener('visibilitychange', () => {
    if (!ringing) return;
    if (document.hidden && Date.now() - ringing.called < 15000) { ringing.quiet = true; siren.pause(); navigator.vibrate?.(0) }
    else if (!document.hidden && ringing.quiet) { ringing.quiet = false; ringing.called = 0; siren.play().catch(() => {}) }
  });
}
if (window.nativeApp) {
  nativeApp.onAlarmStopped = stopAlert;
  if (siren.ringing()) ringing = {since: 0, called: 0, quiet: false, screen: null, timer: 0}; /* the app was closed and opened again while it rang */
}

/* ---------- Full screen ---------- */
function showBig(text) {
  text = text.trim(); if (!text) { notify(t('typeFirst')); return }
  $('stage').replaceChildren(make('div', {textContent: text})); $('stage').classList.remove('flipped');
  if (!$('big').open) $('big').showModal(); fitBig();
}
function fitBig() {
  const s = $('stage'), d = s.firstChild; if (!d) return;
  s.classList.remove('break'); let a = 24, b = 220;
  const fits = m => { s.style.fontSize = m + 'px'; return d.scrollHeight <= s.clientHeight && d.scrollWidth <= d.clientWidth };
  while (b - a > 2) { const m = (a + b) >> 1; fits(m) ? a = m : b = m }
  if (!fits(a)) s.classList.add('break');
}
addEventListener('resize', () => { if ($('big').open) fitBig() });
$('show').onclick = () => showBig(currentText());
$('flip').onclick = () => $('stage').classList.toggle('flipped');
$('speakBig').onclick = () => speakNow($('stage').textContent);
$('closeBig').onclick = () => $('big').close();

/* ---------- Send audio. The file is prepared first because Android only shares right after a tap ---------- */
let sendFile = null, sendText = '', sendTurn = 0;
async function findAudio(text) {
  const p = phraseWithRecording(text), rec = p && await getRecording(p.id); if (rec) return rec.blob;
  if (!externalReady()) {
    if (window.nativeApp) return nativeApp.speechFile(aloud(text), speechLang(), $('deviceVoice').value, Number($('rate').value)).catch(() => { throw new Error(t('voiceFailed')) });
    throw new Error(t('noDeviceFile'));
  }
  const saved = await getCached(cacheKey(text)); if (saved) return saved;
  const c = new AbortController(), limit = setTimeout(() => c.abort(), 20000);
  try { return await generate(text, c.signal) }
  catch (e) { throw e.name === 'AbortError' ? new Error(t('slow')) : e }
  finally { clearTimeout(limit) }
}
/* A file of any kind can be hidden in a copy received from someone. Only audio types leave the app */
const audioType = s => { s = String(s || '').split(';')[0].trim().toLowerCase().replace(/^(video|application)\/(?=(mp4|webm|ogg)$)/, 'audio/'); return /^audio\/[\w.+-]+$/.test(s) ? s : '' };
function asFile(blob, text) {
  const types = {'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/ogg': 'ogg', 'audio/opus': 'opus', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/aac': 'aac', 'audio/webm': 'webm'};
  const mime = audioType(blob.type), named = /\.(mp3|wav|ogg|opus|m4a|aac|webm)$/i.exec(blob.name || '');
  const ext = types[mime] || (named ? named[1].toLowerCase() : 'mp3');
  const base = norm(text).replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 40) || 'audio';
  return new File([blob], base + '.' + ext, {type: mime || (/^o/.test(ext) ? 'audio/ogg' : 'audio/mpeg')});
}
async function openSend(text) {
  text = text.trim(); if (!text) { notify(t('typeFirst')); return }
  const mine = ++sendTurn; sendFile = null; sendText = text;
  $('sendPhrase').textContent = '“' + text + '”'; $('sendStatus').textContent = t('preparingAudio');
  $('share').hidden = $('download').hidden = true;
  if (!$('sendDialog').open) $('sendDialog').showModal();
  try {
    const f = asFile(await findAudio(text), text); if (mine !== sendTurn) return;
    sendFile = f; const can = canShare(f);
    $('share').hidden = !can; $('download').hidden = can && noDownloads();
    $('sendStatus').textContent = t(can ? 'readyShare' : 'noShare');
  } catch (e) { if (mine === sendTurn) $('sendStatus').textContent = e.message }
}
function sent() { remember(sendText); if ($('text').value.trim() === sendText) keepSaid(sendText) }
const canShare = f => { try { return !!navigator.canShare?.({files: [f]}) } catch (e) { return false } };
/* In the app installed on an iPhone, a download opens a screen without a way back, and the app has to be closed by force.
   There, files go through the share sheet, which has "Save to Files" */
const noDownloads = () => isApple && !window.nativeApp && isInstalled();
function downloadFile(f) {
  if (window.nativeApp) return nativeApp.save(f);
  const u = URL.createObjectURL(f), a = make('a', {href: u, download: f.name});
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000);
}
$('send').onclick = () => openSend(currentText());
$('closeSend').onclick = () => $('sendDialog').close();
$('sendDialog').onclose = () => { sendTurn++ };
$('share').onclick = async () => {
  try { await navigator.share({files: [sendFile]}); sent(); $('sendDialog').close() }
  catch (e) { if (e.name !== 'AbortError') { $('download').hidden = false; $('sendStatus').textContent = t('shareFailed') } }
};
$('download').onclick = async () => {
  try { await downloadFile(sendFile); sent(); $('sendStatus').textContent = t('downloaded', {x: sendFile.name}) }
  catch (e) { $('sendStatus').textContent = t('noSave') }
};

/* ---------- Undo and confirm ---------- */
let undoAction = null, undoTimer = 0;
function hideUndo() { undoAction = null; $('undo').hidden = true }
function offerUndo(label, fn) { undoAction = fn; clearTimeout(undoTimer); undoTimer = setTimeout(hideUndo, 45000); $('undo').textContent = '↩ ' + label; $('undo').hidden = false }
$('undo').onclick = async () => { const f = undoAction; hideUndo(); if (f) await f() };
function askTwice(b, question, fn) {
  const reset = () => { clearTimeout(b.dataset.timer); if (b.dataset.before) { b.textContent = b.dataset.before; delete b.dataset.before; b.classList.remove('confirm') } };
  if (b.dataset.before) { if (Date.now() - b.dataset.since > 1000) { reset(); fn() } return } /* a double tap by tremor does not confirm */
  b.dataset.since = Date.now(); b.dataset.before = b.textContent; b.textContent = question; b.classList.add('confirm'); b.dataset.timer = setTimeout(reset, 5000);
}

/* ---------- Drawing phrases ---------- */
function phraseButton(p) {
  const b = button('', () => speakNow(p.text, p.id), '', 'phrase');
  b.dataset.color = tagOf(p.tag)?.color || ''; b.dataset.says = p.text.trim(); b.append(pictureOf(p), make('span', {textContent: p.text}));
  if (recordingFits(p)) { const m = make('span', {className: 'mic', textContent: '🎤', title: t('hasRecording')}); m.setAttribute('aria-label', t('hasRecording')); b.append(m) }
  return b;
}
/* Simple screen: Yes and No always in the same place, and the other phrases a few at a time */
const PER_PAGE = 4;
let page = 0, turnedPage = 0;
function drawSimple() {
  const fixed = [['yes', 'green'], ['no', 'red']].map(([k, color]) => {
    const text = I18N[lang].phraseSet[k], p = phrases.find(x => x.k === k) || phrases.find(x => norm(x.text) === norm(text));
    const b = phraseButton(p || {text, tag: ''}); b.dataset.color = color; return [p, b];
  });
  const rest = inOrder().filter(p => !fixed.some(([f]) => f === p)), total = Math.max(1, Math.ceil(rest.length / PER_PAGE));
  if (page >= total) page = 0;
  $('yesNo').replaceChildren(...fixed.map(([, b]) => b));
  $('simplePhrases').replaceChildren(...rest.slice(page * PER_PAGE, (page + 1) * PER_PAGE).map(phraseButton));
  $('more').textContent = t('more', {n: page + 1, total}); $('more').disabled = total < 2;
}
$('more').onclick = () => {
  if (Date.now() - turnedPage < 500) return; /* a double tap by tremor does not skip a page */
  turnedPage = Date.now(); page++; drawSimple(); setPhase(now.phase, now.text);
};
function drawPhrases() {
  if (filter && !(tagOf(filter) && phrases.some(p => p.tag === filter))) filter = '';
  $('filters').replaceChildren(...[['', t('all')], ...tags.filter(x => phrases.some(p => p.tag === x.id)).map(x => [x.id, tagLabel(x)])].map(([id, n]) => {
    const b = button(n, () => { filter = id; save('filter', id); drawPhrases() }); b.setAttribute('aria-pressed', filter === id); return b;
  }));
  $('phrases').replaceChildren(...inOrder().filter(p => !filter || p.tag === filter).map(phraseButton));
  const simple = load('simple', false); $('phrases').className = 'grid ' + load('cards', '');
  $('filters').parentElement.hidden = $('phrases').hidden = simple; $('simpleView').hidden = !simple; $('top').classList.toggle('simple', simple);
  if (simple) drawSimple();
  drawOffer(); setPhase(now.phase, now.text); fitButtons();
}
/* Three columns when they fit; otherwise each tag takes the width it needs */
function fitFilters() {
  const c = $('filters').parentElement; c.classList.add('three');
  if (c.scrollWidth > c.clientWidth || [...c.querySelectorAll('button')].some(b => b.scrollWidth > b.clientWidth + 1)) c.classList.remove('three');
}
function fitButtons() {
  fitFilters();
  for (const b of all('.phrase')) b.classList.remove('tight');
  for (const b of [...all('.phrase')].filter(b => b.scrollWidth > b.clientWidth)) b.classList.add('tight');
}
addEventListener('resize', fitButtons);
/* Each sentence has its actions behind one button, with their names written, so a finger that slips does not delete or send */
let openSaid = '';
function drawRecent() {
  const others = Object.values(recentOther).flat().length;
  $('clearHistory').disabled = !recent.length && !others;
  $('otherLangs').hidden = !others; $('otherLangs').textContent = t('otherLangs', {n: others});
  if (!recent.includes(openSaid)) openSaid = '';
  $('recent').replaceChildren(...(recent.length ? recent.map(x => {
    const open = x === openSaid, b = button(x, () => speakNow(x)), more = button('⋯', () => { openSaid = open ? '' : x; drawRecent(); setPhase(now.phase, now.text); $('recent').querySelectorAll('.more')[recent.indexOf(x)]?.focus({preventScroll: true}) }, t('optionsOf', {x}), 'more');
    b.dataset.says = x; more.setAttribute('aria-expanded', open);
    const box = make('div', {className: 'item'}, b, more); if (!open) return box;
    const has = phrases.some(p => norm(p.text) === norm(x)), plus = button(has ? '✓ ' + t('saved') : '＋ ' + t('savePhrase'), () => { addPhrase(x); drawRecent() }); plus.disabled = has;
    box.classList.add('open');
    box.append(make('div', {className: 'actions'}, button(t('rewrite'), () => { setText(x); $('text').focus() }, t('editText', {x})), button(t('send'), () => openSend(x), t('sendThis', {x})), plus, button('✕ ' + t('forgetSaid'), () => forgetOne(x), t('deletePhrase', {x}), 'danger')));
    return box;
  }) : [make('p', {className: 'muted', textContent: t('emptyHistory')})]));
}
/* Something private can be deleted without losing the rest. The notice to undo does not show what it was */
function forgetOne(x) {
  const at = recent.indexOf(x); if (at < 0) return;
  if (now.text === x) hush();
  recent = recent.filter(y => y !== x); save('recent', recent);
  for (const l in recentOther) recentOther[l] = recentOther[l].filter(y => y !== x); save('recentOther', recentOther);
  if ($('text').value.trim() === x) setText('');
  if (lastText.trim() === x) { lastText = ''; save('lastText', '') }
  fitField(); drawRecent(); forgetSpoken(x).catch(() => {});
  /* The rows move up: the second tap of a double tap must not speak the next sentence */
  $('recent').classList.add('held'); setTimeout(() => $('recent').classList.remove('held'), 700);
  offerUndo(t('undoSaid'), () => { if (!recent.includes(x)) recent.splice(at, 0, x); recent = recent.slice(0, HISTORY); save('recent', recent); fitField(); drawRecent() });
}
$('clearHistory').onclick = () => {
  const before = recent, othersBefore = recentOther, langBefore = lang, textBefore = lastText; recent = []; recentOther = {}; save('recent', recent); save('recentOther', recentOther); drawRecent();
  lastText = ''; save('lastText', ''); saidText ? setText('') : fitField(); forgetSpoken().catch(() => {});
  offerUndo(t('undoHistory'), () => {
    if (lang !== langBefore) return;
    lastText ||= textBefore; save('lastText', lastText); fitField(); recentOther = othersBefore; save('recentOther', recentOther);
    recent = [...new Set([...recent, ...before])].slice(0, HISTORY); save('recent', recent); drawRecent();
  });
};

/* ---------- Editing tags ---------- */
const fillTagSelect = (s, id) => { s.replaceChildren(...tags.map(x => new Option(tagLabel(x), x.id)), new Option(t('noTag'), '')); s.value = tagOf(id) ? id : '' };
function saveTags() { save('tags', tags); fillTagSelect($('newPhraseTag'), $('newPhraseTag').value); drawPhrases(); drawList() }
const oneEmoji = s => { s = s.trim(); return s ? (self.Intl?.Segmenter ? [...new Intl.Segmenter().segment(s)][0].segment : [...s][0]) : '' };
const ICONS = '🚨 🆘 🤕 🤒 💊 🩺 🏥 🫁 🚽 🚿 🛏️ 😴 💧 ☕ 🍽️ 🍎 🥣 🥶 🥵 👕 👓 💬 👍 👎 🙏 ✋ ❓ 😀 😢 😡 😂 ❤️ 👨‍👩‍👦 👵 👴 👶 🧑‍⚕️ 🐶 🏠 🚗 📞 📺 🎵 📖 ⚽ 🕯️ 💰 💼 📅 ⏰ ☀️ 🌙 ⭐ 🏷️'.split(' ');
let onIcon = null;
function chooseIcon(current, fn) {
  onIcon = fn; $('otherIcon').value = '';
  $('iconGrid').replaceChildren(...ICONS.map(e => { const b = button(e, () => useIcon(e)); b.setAttribute('aria-pressed', e === current); return b }));
  $('iconsDialog').showModal();
}
function useIcon(e) { $('iconsDialog').close(); if (e) onIcon?.(e) }
$('useIcon').onclick = () => useIcon(oneEmoji($('otherIcon').value));
$('closeIcons').onclick = () => $('iconsDialog').close();
function drawTags() {
  $('tags').replaceChildren(...tags.map((x, i) => {
    const icon = button(x.emoji || '＋', () => chooseIcon(x.emoji, e => { x.emoji = e; icon.textContent = e; saveTags() }), t('changeIcon', {x: x.name}));
    const name = make('input', {type: 'text', id: 't-' + x.id, value: x.name, autocomplete: 'off', maxLength: 24}); name.setAttribute('aria-label', t('tagName'));
    const color = make('select'); color.replaceChildren(...COLORS.map(c => new Option(t('color', {x: I18N[lang].colorNames[c]}), c))); color.value = x.color; color.setAttribute('aria-label', t('tagColor', {x: x.name}));
    name.oninput = () => { const n = name.value.trim(); if (n) { x.name = n; save('tags', tags) } };
    name.onchange = () => { if (!name.value.trim()) name.value = x.name; saveTags() };
    color.onchange = () => { x.color = color.value; box.dataset.color = x.color; saveTags() };
    const move = d => () => { const j = tags.indexOf(x), k = j + d; [tags[j], tags[k]] = [tags[k], tags[j]]; saveTags(); drawTags() };
    const up = button('↑', move(-1), t('moveUp')), down = button('↓', move(1), t('moveDown')); up.disabled = i === 0; down.disabled = i === tags.length - 1;
    const remove = button('✕', () => {
      const at = tags.indexOf(x), its = phrases.filter(p => p.tag === x.id);
      tags.splice(at, 1); for (const p of its) p.tag = ''; save('phrases', phrases); saveTags(); drawTags();
      offerUndo(t('undoTag', {x: x.name}), () => { tags.splice(at, 0, x); for (const p of its) if (!p.tag) p.tag = x.id; save('phrases', phrases); saveTags(); drawTags() });
    }, t('deleteTag', {x: x.name}));
    const box = make('div', {className: 'tag'}, icon, name, color, make('div', {className: 'row'}, up, down, remove));
    box.dataset.color = x.color; return box;
  }));
}
$('newTag').onclick = () => {
  const x = {id: newId(), emoji: '🏷️', name: t('newTagName'), color: COLORS.find(c => !tags.some(y => y.color === c)) || 'gray'};
  tags.push(x); saveTags(); drawTags(); const f = $('t-' + x.id); f.focus(); f.select();
};
$('saveTags').onclick = () => { saveTags(); $('tagsBox').open = false; scrollTo(0, 0) };

/* ---------- Editing phrases ---------- */
const openGroups = new Set();
let audioTarget = null, photoTarget = '';
function savePhrases() { save('phrases', phrases); drawPhrases(); drawList() }
function drawList() {
  const groups = [...tags, {id: '', emoji: '', name: t('noTag'), color: ''}].map(x => [x, phrases.filter(p => x.id ? p.tag === x.id : !tagOf(p.tag))]).filter(([, ps]) => ps.length);
  $('list').replaceChildren(...groups.map(([x, ps]) => {
    const d = make('details', {className: 'group', open: openGroups.has(x.id)}, make('summary', {}, tagLabel(x), make('small', {textContent: t(ps.length > 1 ? 'count' : 'count1', {n: ps.length})})), make('div', {className: 'stack'}, ...ps.map((p, i) => phraseCard(p, i, ps))));
    d.dataset.color = x.color; d.ontoggle = () => { d.open ? openGroups.add(x.id) : openGroups.delete(x.id) }; return d;
  }));
  $('trash').hidden = !trashed.length;
  const ready = missingStarters().length; $('readyBox').hidden = !ready; $('addReady').textContent = t('addReady', {n: ready});
  $('trashed').replaceChildren(...trashed.map(x => button('↩ ' + x.text, () => restore(x.id), t('bringBack', {x: x.text}))));
}
function phraseCard(p, i, siblings) {
  const x = p.text, field = make('input', {type: 'text', id: 'p-' + p.id, value: p.text, autocomplete: 'off'}); field.setAttribute('aria-label', t('phraseText'));
  const note = make('div', {className: 'stack'});
  const drawNote = () => {
    note.replaceChildren(); if (!recordings.has(p.id) || recordingFits(p)) return;
    note.append(make('p', {className: 'muted', textContent: t('mismatch', {x: recordings.get(p.id)})}),
      button(t('useAnyway'), async () => { const r = await getRecording(p.id); await putRecording(p.id, p.text, r.blob); await readRecordings(); drawNote() }));
  };
  field.oninput = () => { const n = field.value.trim(); if (n) { p.text = n; save('phrases', phrases); drawNote() } };
  field.onchange = () => { if (!field.value.trim()) field.value = p.text };
  const tag = make('select'); fillTagSelect(tag, p.tag); tag.setAttribute('aria-label', t('tagOf', {x}));
  tag.onchange = () => { p.tag = tag.value; openGroups.add(p.tag); savePhrases(); $('p-' + p.id).scrollIntoView({block: 'center'}) };
  const move = d => () => { const j = phrases.indexOf(p), k = phrases.indexOf(siblings[i + d]); if (k < 0) return; [phrases[j], phrases[k]] = [phrases[k], phrases[j]]; savePhrases() };
  const up = button('↑', move(-1), t('moveUp')), down = button('↓', move(1), t('moveDown')); up.disabled = i === 0; down.disabled = i === siblings.length - 1;
  const has = recordings.has(p.id);
  const audio = button(t(has ? 'removeAudio' : 'addAudio'), async () => {
    if (!recordings.has(p.id)) { audioTarget = p; $('file').value = ''; $('file').click(); return }
    const r = await getRecording(p.id); await removeRecording(p.id); await readRecordings(); drawList();
    offerUndo(t('giveAudioBack', {x: p.text}), async () => { await putRecording(p.id, r.text, r.blob); await readRecordings(); drawList() });
  }, t(has ? 'removeAudioOf' : 'audioFor', {x}));
  const remove = button('✕', () => {
    const at = phrases.indexOf(p); phrases.splice(at, 1);
    trashed = [{...p, when: Date.now()}, ...trashed]; save('trashed', trashed); savePhrases();
    offerUndo(t('undoPhrase', {x: p.text}), () => restore(p.id, at));
  }, t('deletePhrase', {x}));
  const choose = button(t(p.photo ? 'changePhoto' : 'addPhoto'), () => pickPhoto(p.id), t(p.photo ? 'changePhotoOf' : 'photoFor', {x}), 'face'); choose.prepend(pictureOf(p));
  const noPhoto = button(t('removePhoto'), () => {
    const id = p.photo; delete p.photo; savePhrases(); /* the picture itself stays until the app opens again, so it can come back */
    offerUndo(t('undoPhoto', {x: p.text}), () => { const q = phrases.find(y => y.id === p.id); if (q && !q.photo) { q.photo = id; savePhrases() } });
  }, t('removePhotoOf', {x}));
  drawNote(); return make('div', {className: 'card'}, make('div', {className: 'who'}, choose, make('div', {className: 'stack'}, field, tag)), make('div', {className: p.photo ? 'pair' : 'stack'}, ...p.photo ? [noPhoto] : [], audio), make('div', {className: 'row'}, up, down, remove), note);
}
$('emptyTrash').onclick = () => askTwice($('emptyTrash'), t('confirmEmptyTrash'), async () => {
  try { for (const x of trashed) for (const id of idsOf(x)) await removeRecording(id); trashed = []; save('trashed', trashed); hideUndo(); await readRecordings(); await readPhotos(true) } catch (e) { notify(t('wipeFailed')) }
  drawList();
});
function restore(id, at = phrases.length) {
  const x = trashed.find(y => y.id === id); if (!x) return;
  trashed = trashed.filter(y => y !== x); save('trashed', trashed);
  const {when, ...p} = x; phrases.splice(at, 0, p); savePhrases();
}
const AUDIO_MB = 20, COPY_MB = 300;
$('file').onchange = async () => {
  const f = $('file').files[0], p = audioTarget; if (!f || !p) return;
  hush(); notify('');
  if (f.size > AUDIO_MB * 1e6) { notify(t('tooBig', {n: AUDIO_MB})); return }
  try { await play(f, p.text, turn) } catch (e) { notify(t('badAudio')); return }
  try { await putRecording(p.id, p.text, f); await readRecordings(); drawList() } catch (e) { notify(t('noStore')) }
};
const pickPhoto = id => { photoTarget = id; $('photoFile').value = ''; $('photoFile').click() };
/* The photo of a phrase that is still being written */
let newPhoto = null;
function drawNewPhoto() {
  const b = $('newPhoto'), old = b.querySelector('img'); if (old) URL.revokeObjectURL(old.src);
  b.textContent = t(newPhoto ? 'changePhoto' : 'addPhoto'); b.prepend(newPhoto ? make('img', {className: 'photo', src: URL.createObjectURL(newPhoto), alt: ''}) : make('span', {textContent: '📷', ariaHidden: 'true'}));
}
$('newPhoto').onclick = () => pickPhoto('');
$('photoFile').onchange = async () => {
  const f = $('photoFile').files[0], id = photoTarget; if (!f) return; notify('');
  if (f.size > PHOTO_MB * 1e6) { notify(t('tooBig', {n: PHOTO_MB})); return }
  let small; try { small = await shrinkPhoto(f) } catch (e) { notify(t('badPhoto')); return }
  if (!id) { newPhoto = small; drawNewPhoto(); return }
  try { const photo = await putPhoto(small), p = phrases.find(x => x.id === id); if (p) { p.photo = photo; savePhrases() } } catch (e) { notify(t('noStorePhoto')) }
};
/* Ready-made phrases that are not here yet. Nobody who already uses the app gets them without asking, because the others would change place */
const missingStarters = () => starters().filter(x => ![...phrases, ...trashed].some(p => p.k === x.k || norm(p.text) === norm(x.text)));
const newStarters = () => missingStarters().filter(x => !offered.includes(x.k));
/* The person never changed, moved or deleted a phrase */
const neverEdited = () => !trashed.length && !phrases.some(p => p.photo) && phrases.map(p => p.k + ' ' + p.tag + ' ' + p.text).join('|') === starters().filter(x => offered.includes(x.k)).map(x => x.k + ' ' + x.tag + ' ' + x.text).join('|');
const closeOffer = () => { offered = [...new Set([...offered, ...allStarters()])]; save('offered', offered) };
/* One notice at a time, and none for who uses the simple or the locked screen */
function drawOffer() {
  const n = newStarters().length, quiet = load('simple', false) || load('lock', false);
  $('welcome').hidden = quiet || load('welcomed', false) || !untouched(); $('welcomeInstall').hidden = $('installBox').hidden;
  $('offer').hidden = quiet || !n || !$('welcome').hidden; $('offerText').textContent = t('offer', {n});
  $('risk').hidden = quiet || !$('welcome').hidden || !$('offer').hidden || !mayVanish();
  $('remind').hidden = quiet || !$('welcome').hidden || !$('offer').hidden || !$('risk').hidden || !needsCopy();
}
const greeted = () => { save('welcomed', true); drawOffer() };
$('gotIt').onclick = greeted;
$('welcomeGuide').onclick = () => { greeted(); openTab('settings'); openSub('guide') };
$('welcomeInstall').onclick = () => { if (!installer) openTab('settings'); $('install').click() };
$('riskYes').onclick = () => { openTab('settings'); $('install').click() };
$('riskNo').onclick = () => { save('riskLater', Date.now()); drawOffer() };
$('remindYes').onclick = () => { openTab('settings'); openSub('backup') };
$('remindNo').onclick = () => { save('copyLater', Date.now()); drawOffer() };
$('offerYes').onclick = () => addStarters(newStarters());
$('offerNo').onclick = () => { closeOffer(); drawOffer() };
$('addReady').onclick = () => addStarters(missingStarters());
function addStarters(list) {
  const added = list.map(x => ({...x, tag: tagOf(x.tag) ? x.tag : ''})), ids = new Set(added.map(x => x.id)); if (!added.length) return;
  closeOffer(); phrases.push(...added); savePhrases();
  offerUndo(t('undoReady', {n: added.length}), () => { phrases = phrases.filter(p => !ids.has(p.id)); savePhrases() });
}
function addPhrase(text, tag) {
  text = text.trim(); if (!text) return false;
  if (phrases.some(p => norm(p.text) === norm(text))) { notify(t('exists')); return false }
  phrases.push(createPhrase(text, tag)); savePhrases(); return true;
}
$('newPhrase').oninput = () => { const h = hint($('newPhrase').value); if (h && tagOf(h[2])) $('newPhraseTag').value = h[2] };
$('newPhrase').onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) $('add').click() };
$('add').onclick = () => {
  notify(''); const tag = $('newPhraseTag').value, blob = newPhoto; openGroups.add(tag);
  if (!addPhrase($('newPhrase').value, tag)) return;
  const id = phrases.at(-1).id; newPhoto = null; drawNewPhoto();
  if (blob) putPhoto(blob).then(photo => { const p = phrases.find(x => x.id === id); if (p) { p.photo = photo; savePhrases() } }).catch(() => notify(t('noStorePhoto')));
  $('newPhrase').value = ''; $('add').textContent = t('added'); setTimeout(() => { $('add').textContent = t('addPhrase') }, 2500);
};
function setEditing(on) {
  $('editor').hidden = !on; $('view').hidden = on;
  newPhoto = null; drawNewPhoto();
  if (on) { openGroups.clear(); $('tagsBox').open = false; drawTags(); drawList() } else drawPhrases();
  fitTop(); scrollTo(0, 0);
}
$('edit').onclick = () => withLock(() => setEditing(true));
$('done').onclick = () => setEditing(false);

/* ---------- New version ----------
   The new version is saved in the background, but an open page goes on with the old one. The notice stays out of the phrases,
   so it never gets in the way of who is speaking, and nothing reloads without a tap */
let newVersion = false, lastCheck = Date.now();
function drawUpdate() { $('update').hidden = !newVersion || !!ringing || !$('tab-phrases').hidden || !!openedSub }
const APK = 'https://github.com/speakstill/speakstill/releases/download/android/speakstill.apk';
$('updateNow').onclick = () => { if (window.nativeApp) location.href = APK; else location.reload() };
/* The Android app does not come from a store, so nobody would tell that there is a new version. Once a day it reads the number
   that is published together with the file. It sends nothing, and without internet nothing changes */
const isNewer = v => { const a = v.split('.').map(Number), b = VERSION.split('.').map(Number), i = a.findIndex((x, i) => x !== b[i]); return i >= 0 && a[i] > b[i] };
function watchApp() {
  nativeApp.onVersion = v => {
    if (!/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(v)) return;
    save('askedVersion', Date.now()); save('newestVersion', v); newVersion = isNewer(v); drawUpdate();
  };
  newVersion = isNewer(load('newestVersion', VERSION)); drawUpdate(); lastCheck = 0;
  /* Without an answer it tries again, but not more than once an hour */
  const look = () => {
    if (document.visibilityState !== 'visible' || Date.now() - lastCheck < 36e5 || Math.abs(Date.now() - load('askedVersion', 0)) < 864e5) return;
    lastCheck = Date.now(); nativeApp.askVersion();
  };
  look(); document.addEventListener('visibilitychange', look); setInterval(look, 36e5);
}
function watchUpdates() {
  const sw = navigator.serviceWorker, old = sw.controller;
  /* On the first visit there is no old version to replace */
  if (old) sw.addEventListener('controllerchange', () => { newVersion = true; drawUpdate() });
  sw.register('sw.js').then(r => {
    /* An installed app can stay open for days, so it also looks when the person comes back to it */
    const look = () => { if (document.visibilityState === 'visible' && Date.now() - lastCheck > 36e5) { lastCheck = Date.now(); r.update().catch(() => {}) } };
    document.addEventListener('visibilitychange', look); setInterval(look, 36e5);
  }).catch(() => {});
}

/* ---------- Tabs and lock ---------- */
function fitTop() {
  const e = !$('editor').hidden; $('done').hidden = !e;
  $('top').classList.toggle('editing', e); $('top').classList.toggle('compact', e || !$('tab-settings').hidden); drawSpeak();
}
function openTab(n) {
  for (const x of ['phrases', 'history', 'settings']) $('tab-' + x).hidden = x !== n;
  for (const b of all('nav button')) b.dataset.tab === n ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current');
  if (n !== 'phrases' && !$('editor').hidden) setEditing(false);
  if (openedSub) { openedSub = ''; drawSub(); if (history.state?.sub) history.back() }
  if (n === 'phrases') { page = 0; drawPhrases() } if (n === 'history') drawRecent();
  drawStop(); fitTop(); fitField(); drawUpdate(); notify(''); scrollTo(0, 0);
}
let afterUnlock = null, holdTimer = 0;
function withLock(fn) { if (!load('lock', false)) return fn(); afterUnlock = fn; $('unlock').showModal() }
function release() { clearTimeout(holdTimer); $('hold').classList.remove('holding') }
function press() {
  release(); void $('hold').offsetWidth; $('hold').classList.add('holding');
  holdTimer = setTimeout(() => { release(); const f = afterUnlock; $('unlock').close(); f?.() }, 2000);
}
$('hold').onpointerdown = press;
for (const e of ['pointerup', 'pointerleave', 'pointercancel', 'keyup', 'blur']) $('hold').addEventListener(e, release);
$('hold').onkeydown = e => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) press() };
$('hold').oncontextmenu = e => e.preventDefault();
$('closeUnlock').onclick = () => $('unlock').close();
$('unlock').onclose = () => { release(); afterUnlock = null };
for (const b of all('nav button')) b.onclick = () => b.dataset.tab === 'settings' && $('tab-settings').hidden ? withLock(() => openTab('settings')) : openTab(b.dataset.tab);

/* ---------- Settings: a short menu, and each subject on its own page ---------- */
let openedSub = '', menuAt = 0;
function openSub(id) {
  if (openedSub || !$('sub-' + id)) return;
  menuAt = scrollY; openedSub = id; drawSub(); fitButtons(); scrollTo(0, 0); $('subBack').focus({preventScroll: true});
  /* The back gesture of the phone returns to the menu instead of closing the app */
  if (!window.nativeApp) history.pushState({sub: id}, '');
}
function closeSub() {
  const id = openedSub; if (!id) return; openedSub = ''; drawSub(); scrollTo(0, menuAt);
  (document.querySelector('[data-sub="' + id + '"]') || $('install')).focus({preventScroll: true});
}
function drawSub() {
  $('menu').hidden = !!openedSub; $('subHead').hidden = !openedSub; drawUpdate(); drawSizes();
  for (const s of all('.sub')) s.hidden = s.id !== 'sub-' + openedSub;
  if (openedSub) $('subTitle').textContent = t($('sub-' + openedSub).dataset.title);
}
for (const b of all('[data-sub]')) b.onclick = () => openSub(b.dataset.sub);
$('subBack').onclick = () => { if (history.state?.sub) history.back(); else closeSub() };
addEventListener('popstate', closeSub);

/* ---------- Settings: external voice ---------- */
const setStatus = s => { $('status').textContent = s };
/* Only the options of the chosen voice are on screen, and the test button goes with them */
function drawSource() {
  const ext = $('source').value === 'eleven';
  $('voiceNow').textContent = t(ext ? 'extVoice' : 'deviceVoice'); $('deviceBox').hidden = ext; $('extBox').hidden = !ext; $(ext ? 'testExt' : 'testDevice').append($('test'));
}
function foldKey(open) {
  const has = !!load('apiKey', '');
  $('linked').hidden = $('forget').hidden = !has; $('keyBlock').hidden = has && !open;
  $('keyOptions').textContent = t(open ? 'collapse' : 'keyOptions'); $('keyOptions').setAttribute('aria-expanded', !!open);
  $('connect').textContent = t(has ? 'refresh' : 'connect'); $('apiKey').placeholder = has ? t('keyReplace') : '';
}
$('keyOptions').onclick = () => foldKey($('keyBlock').hidden);
/* ElevenLabs writes languages as "pt", "pt-BR" or "Portuguese". Here they all become "pt" */
const LANG_CODES = 'ar bg cs da de el en es fi fil fr he hi hr hu id it ja ko ms nl no pl pt ro ru sk sv ta tr uk vi zh'.split(' ');
const langName = (code, inLang) => { try { return new Intl.DisplayNames([inLang], {type: 'language'}).of(code) } catch (e) { return code } };
function langCode(s) {
  s = String(s || '').trim().toLowerCase(); if (!s) return '';
  if (/^[a-z]{2,3}([-_].*)?$/.test(s)) return s.split(/[-_]/)[0].replace(/^cmn$/, 'zh').replace(/^nb$/, 'no');
  return LANG_CODES.find(c => { const n = langName(c, 'en').toLowerCase(); return s === n || s.startsWith(n + ' ') }) || (/chinese|mandarin/.test(s) ? 'zh' : '');
}
/* The first language is the voice's own. The others are those ElevenLabs has checked for that voice */
const voiceLangs = v => [...new Set([v.labels?.language, ...(v.verified_languages || []).map(x => x.language || x.locale)].map(langCode).filter(Boolean))];
let askedLangs = false;
function drawExternalVoices() {
  const every = loadList('extVoices');
  /* Lists saved by older versions have no languages: fetch them once */
  if (every.some(v => !v.langs) && !askedLangs && load('apiKey', '')) { askedLangs = true; findVoices().catch(() => {}) }
  const count = {}; for (const v of every) for (const c of v.langs || []) count[c] = (count[c] || 0) + 1;
  const codes = Object.keys(count).sort((a, b) => (b === lang) - (a === lang) || langName(a, lang).localeCompare(langName(b, lang), lang));
  let only = load('voiceLang', null) ?? (count[lang] ? lang : ''); if (!count[only]) only = '';
  $('voiceLangBox').hidden = !codes.length;
  $('voiceLang').replaceChildren(new Option(t('allLangs') + ' (' + every.length + ')', ''), ...codes.map(c => new Option(langName(c, lang) + ' (' + count[c] + ')', c)));
  $('voiceLang').value = only;
  /* Cloned voices and the one in use always stay on the list */
  const list = every.filter(v => !only || v.own || v.id === load('extVoice', '') || v.langs?.includes(only))
    .sort((a, b) => !!b.own - !!a.own || (only ? (b.langs?.[0] === only) - (a.langs?.[0] === only) : 0));
  $('extBlock').hidden = !load('apiKey', '') || !list.length;
  const wanted = only || lang, about = v => { const own = v.langs?.[0]; return own && own !== wanted && v.langs.includes(wanted) ? t('speaksToo', {x: langName(wanted, lang), y: langName(own, lang)}) : own && langName(own, lang) };
  $('extVoice').replaceChildren(...list.map(v => new Option(v.name + ' (' + [t(v.kind), about(v)].filter(Boolean).join(', ') + ')', v.id)));
  if (!list.length) return;
  if (!list.some(v => v.id === load('extVoice', ''))) save('extVoice', (list.find(v => v.own) || list[0]).id);
  $('extVoice').value = load('extVoice', ''); drawEnding();
}
/* Only who uses a ready-made voice needs to know that they are ending */
const drawEnding = () => { $('voiceEnding').hidden = loadList('extVoices').find(v => v.id === load('extVoice', ''))?.kind !== 'standard' };
async function listVoices(type) {
  const out = []; let page = '';
  for (let n = 0; n < 5; n++) {
    const j = await (await callApi('/v2/voices?page_size=100&voice_type=' + type + (page ? '&next_page_token=' + encodeURIComponent(page) : ''))).json();
    out.push(...j.voices); page = j.has_more && j.next_page_token; if (!page) break;
  }
  return out;
}
/* 'community' is the public library, which ElevenLabs refuses through the API on the free plan */
async function findVoices(except) {
  const kinds = {cloned: 'cloned', professional: 'cloned', generated: 'created'}, out = [], seen = new Set();
  const add = (vs, f) => { for (const v of vs) if (v.voice_id !== except && !seen.has(v.voice_id)) { seen.add(v.voice_id); out.push({id: v.voice_id, name: v.name, langs: voiceLangs(v), ...f(v)}) } };
  const mine = await listVoices('non-community'), standard = await listVoices('default');
  add(mine.filter(v => v.category !== 'premade'), v => ({kind: kinds[v.category] || 'created', own: true}));
  add([...mine, ...standard], () => ({kind: 'standard', own: false}));
  if (load('paid', false)) add(await listVoices('community'), () => ({kind: 'paidPlan', own: false}));
  if (!out.length) throw Object.assign(new Error(t('noVoices')), {none: true});
  save('extVoices', out); drawExternalVoices(); return out.length;
}
$('connect').onclick = async () => {
  const fresh = $('apiKey').value.trim(), old = load('apiKey', '');
  if (!fresh && !old) { setStatus(t('pasteKey')); return }
  if (fresh && !/^sk_/.test(fresh)) { setStatus(t('badKey')); return }
  keyOnTest = fresh; setStatus(t('searching')); $('connect').disabled = true;
  try {
    const n = await findVoices();
    if (fresh) { save('apiKey', fresh); save('source', 'eleven'); $('source').value = 'eleven'; drawExternalVoices() }
    $('apiKey').value = ''; foldKey(false); setStatus(t('found', {n}));
  } catch (e) { setStatus(e.message) }
  keyOnTest = ''; $('connect').disabled = false;
};
$('paid').onchange = () => { save('paid', $('paid').checked); if (load('apiKey', '')) $('connect').click() };
$('forget').onclick = () => askTwice($('forget'), t('confirmForget'), () => {
  save('apiKey', ''); save('extVoices', []); save('extVoice', ''); save('voiceLang', null); save('source', 'device'); clearStores('cache', 'usage').catch(() => {}); $('source').value = 'device'; drawExternalVoices(); foldKey(false); setStatus(''); drawSource(); notify(t('forgotten')); /* at the top, because the external part closes */
});
$('source').onchange = () => { save('source', $('source').value); drawSource(); setStatus($('source').value === 'eleven' && !externalReady() ? t('connectBelow') : '') };
$('voiceLang').onchange = () => { save('voiceLang', $('voiceLang').value); drawExternalVoices() };
$('extVoice').onchange = () => { save('extVoice', $('extVoice').value); drawEnding() };
$('model').onchange = () => save('model', $('model').value);
$('test').onclick = () => say(t('testText'));
/* It spends credits, so it says how much before it starts, and the same button or Stop ends it */
let preparing = null;
$('prepare').onclick = async () => {
  if (preparing) { preparing.abort(); return }
  const missing = [];
  for (const x of new Set(phrases.filter(p => !recordingFits(p)).map(p => p.text.trim()))) if (!await getCached(cacheKey(x))) missing.push(x);
  if (!missing.length) { setStatus(t('prepared')); return }
  askTwice($('prepare'), t('confirmPrepare', {n: missing.length, c: missing.map(aloud).join('').length}), async () => {
    const c = preparing = new AbortController(); let n = 0, late = false;
    $('prepare').textContent = t('stopPreparing');
    try {
      for (const x of missing) {
        setStatus(t('preparing', {n: ++n, total: missing.length}));
        const limit = setTimeout(() => { late = true; c.abort() }, 30000);
        try { await generate(x, c.signal); if (c.signal.aborted) throw new DOMException('', 'AbortError') } finally { clearTimeout(limit) }
      }
      setStatus(t('prepared'));
    } catch (e) { setStatus(t('stoppedAt', {n, x: e.name !== 'AbortError' ? e.message : late ? t('slow') : ''})) }
    preparing = null; $('prepare').textContent = t('prepare');
  });
};

/* ---------- Settings: words said in another way ---------- */
function drawWords() {
  const x = t('wordsExamples').split('|'); $('wordsExamples').replaceChildren(...[0, 2].map(i => make('p', {}, make('small', {textContent: x[i]}), make('span', {textContent: x[i + 1]}))));
  $('wordList').replaceChildren(...wordsNow().map(x => {
    const [from, to] = x, same = y => wordKey(y[0]) === wordKey(from);
    const remove = button('✕', () => {
      const before = wordsNow(); saveWords(before.filter(y => !same(y))); drawWords();
      offerUndo(t('undoPhrase', {x: from}), () => { const now = wordsNow(); if (!now.some(same)) now.splice(before.findIndex(same), 0, x); saveWords(now); drawWords() });
    }, t('deletePhrase', {x: from}));
    return make('div', {className: 'word'}, make('span', {}, make('b', {textContent: from}), ' → ' + to), button('▶', () => say(from), t('wordHear') + ': ' + from), remove);
  }));
}
$('wordHear').onclick = () => { const x = $('wordTo').value.trim(); if (x) say(x); else $('wordTo').focus() };
$('wordAdd').onclick = () => {
  const from = $('wordFrom').value.trim(), to = $('wordTo').value.trim(); if (!from || !to) { $(from ? 'wordTo' : 'wordFrom').focus(); return }
  saveWords([[from, to], ...wordsNow().filter(y => wordKey(y[0]) !== wordKey(from))].slice(0, WORDS_MAX)); drawWords();
  $('wordFrom').value = $('wordTo').value = ''; $('wordAdd').textContent = t('wordAdded'); setTimeout(() => { $('wordAdd').textContent = t('wordAdd') }, 2500);
};
$('wordFrom').onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) $('wordTo').focus() };
$('wordTo').onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) $('wordAdd').click() };

/* ---------- Settings: phone voice, screen and language ---------- */
function drawDeviceVoices() {
  const list = canSpeak ? deviceVoices() : [], names = voiceTitles(list), chosen = load('deviceVoice_' + lang, '');
  $('deviceVoice').replaceChildren(...(list.length ? list.map((v, i) => new Option(names[i], v.voiceURI)) : [new Option(t('deviceDefault'), '')]));
  if (list.some(v => v.voiceURI === chosen)) $('deviceVoice').value = chosen;
}
if (canSpeak) speechSynthesis.onvoiceschanged = drawDeviceVoices;
/* Browsers on Android choose the voice only by language and country, so the site cannot offer the others. The app can */
for (const x of document.querySelectorAll('.androidApp')) x.hidden = !isAndroid || !!window.nativeApp;
$('deviceVoice').onchange = () => save('deviceVoice_' + lang, $('deviceVoice').value);
const drawRate = () => { $('rateValue').textContent = Number($('rate').value).toLocaleString(document.documentElement.lang, {minimumFractionDigits: 1}) + '×' };
$('rate').oninput = drawRate; $('rate').onchange = () => save('rate', $('rate').value);
const setLook = (k, v) => { const d = document.documentElement.dataset; save(k, v); v ? d[k] = v : delete d[k]; fitField() };
$('theme').onchange = () => setLook('theme', $('theme').value);
/* Sizes are chosen by looking: each option shows the person's own phrases in the real size. The simple screen is the last step of the buttons */
const SIZES = [['', 'sizeNormal'], ['large', 'sizeLarge'], ['xlarge', 'sizeXlarge']], TEXT_PX = {'': 18, large: 21, xlarge: 24};
function sampleOf(p) {
  const s = make('span', {className: 'phrase'}, pictureOf(p), make('span', {textContent: p.text}));
  s.dataset.color = tagOf(p.tag)?.color || ''; return s;
}
function drawSizes() {
  const simple = load('simple', false), cards = load('cards', ''), size = load('size', ''), some = inOrder().slice(0, 4);
  $('sizeNow').textContent = t(simple ? 'simple' : SIZES.find(x => x[0] === cards)?.[1] || 'sizeNormal');
  if (openedSub !== 'sizes') { $('cardSizes').replaceChildren(); $('textSizes').replaceChildren(); return }
  const option = (group, value, on, name, choose, ...more) => {
    const i = make('input', {type: 'radio', name: group, value, checked: on}); i.onchange = choose;
    return make('label', {className: 'option'}, make('span', {className: 'name'}, i, name), ...more);
  };
  const sample = (kind, n) => { const s = make('div', {className: 'sample ' + kind}, ...some.slice(0, n).map(sampleOf)); s.setAttribute('aria-hidden', 'true'); return s };
  $('cardSizes').replaceChildren(
    ...SIZES.map(([v, k]) => option('cards', v, !simple && v === cards, t(k), () => { save('simple', false); save('cards', v); sizeChosen() }, sample('grid ' + v, v === 'xlarge' ? 1 : 2))),
    option('cards', 'simple', simple, t('simple'), () => { save('simple', true); sizeChosen() }, make('small', {textContent: t('simpleHelp')}), sample('giant', 4)));
  $('textSizes').replaceChildren(...SIZES.map(([v, k]) => { const name = make('span', {textContent: t(k)}); name.style.fontSize = TEXT_PX[v] + 'px'; return option('size', v, v === size, name, () => { setLook('size', v); sizeChosen() }) }));
}
/* Only what is around the choice changes, so the finger and the keyboard stay on it */
function sizeChosen() {
  const simple = load('simple', false); $('sizeNow').textContent = t(simple ? 'simple' : SIZES.find(x => x[0] === load('cards', ''))[1]);
  drawPhrases();
}
for (const id of ['suggest', 'lock', 'count']) $(id).onchange = () => { save(id, $(id).checked); drawOffer(); drawLang() };
/* In alphabetical order, by the name that each language gives itself. The order is the same on every phone: Latin letters, Cyrillic, Chinese */
const langs = Object.entries(I18N).sort((a, b) => a[1].name.localeCompare(b[1].name, 'en'));
$('lang').replaceChildren(...langs.map(([c, l]) => new Option(l.name, c)));
$('lang').onchange = () => { langChosen(); setLang($('lang').value) };
/* A quick way to change the language, for who cannot read "Settings". No flags: they are of countries, not of languages.
   On the first visit it is at the top. After the choice it goes to the end */
const langFirst = !load('langSeen', false) && !load('lang', '') && !load('recent', []).length;
if (langFirst) $('view').prepend($('langRow'));
const langChosen = () => { save('langSeen', true); if ($('view').lastElementChild !== $('langRow')) $('view').append($('langRow')) };
function drawLang() {
  $('langNow').textContent = '🌐 ' + I18N[lang].name; $('langNow').setAttribute('aria-label', t('language') + ': ' + I18N[lang].name);
  $('langRow').hidden = load('lock', false);
  /* An honest notice: these texts can be said in an emergency */
  $('langNote').hidden = $('langSmall').hidden = !I18N[lang].review; $('langSmall').textContent = t('unreviewed');
}
$('langNow').onclick = () => {
  $('langList').replaceChildren(...langs.map(([c, l]) => {
    const b = button(l.name, () => { $('langDialog').close(); langChosen(); if (c !== lang) setLang(c) }); b.lang = c === 'zh' ? 'zh-Hans' : c; b.setAttribute('aria-pressed', c === lang); return b;
  }));
  $('langDialog').showModal();
};
$('closeLang').onclick = () => $('langDialog').close();

const drawHelperFields = () => { const x = load('helper', null); $('helperName').value = x?.name || ''; $('helperPhone').value = x?.phone || ''; drawHelper() };

/* ---------- Backup ---------- */
const toDataUrl = b => new Promise((ok, bad) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => bad(r.error); r.readAsDataURL(b) });
const SWITCHES = ['simple', 'suggest', 'lock', 'count'], voiceKeys = () => Object.keys(I18N).map(l => 'deviceVoice_' + l);
const setTo = keys => Object.fromEntries(keys.map(k => [k, load(k, null)]).filter(([, v]) => v !== null));
/* The whole app in one file. Without the private part (history, trash and ElevenLabs) it can be given to other people */
async function makeCopy(everything) {
  await databaseSoon(20000); await readRecordings();
  const kept = [...phrases, ...(everything ? trashed : [])], recs = [], audios = [], pictures = [];
  for (const id of recordings.keys()) if (kept.some(p => idsOf(p).includes(id))) { const r = await getRecording(id); recs.push(JSON.stringify({id, text: r.text, audio: await toDataUrl(r.blob)})) }
  for (const p of kept) if (p.photo) { const b = await getPhoto(p.photo).catch(() => null); if (b) pictures.push(JSON.stringify({id: p.photo, image: await toDataUrl(b)})) }
  const data = {app: 'speakstill', version: 2, phrases, tags, settings: setTo(['rate', 'theme', 'size', 'cards'])};
  if (everything) {
    Object.assign(data.settings, setTo(['lang', 'helper', 'words', ...SWITCHES, ...voiceKeys()]));
    Object.assign(data, {everything: true, trashed, history: {recent, lang, other: recentOther, lastText, draft: load('draft', '')}});
    if (load('apiKey', '')) {
      data.eleven = setTo(['apiKey', 'source', 'extVoice', 'extVoices', 'voiceLang', 'model', 'paid']);
      for (const key of await db('cache', 'readonly', c => done(c.getAllKeys()))) { const b = await db('cache', 'readonly', c => done(c.get(key))); if (b) audios.push(JSON.stringify({key, audio: await toDataUrl(b)})) }
    }
  }
  /* In pieces, because all the audio in a single text could be too much for the phone */
  const list = (name, items) => [',"' + name + '":[', ...items.flatMap((x, i) => i ? [',', x] : [x]), ']'];
  const parts = [JSON.stringify(data).slice(0, -1), ...list('recordings', recs), ...list('photos', pictures), ...list('audios', audios), '}'];
  return [new File(parts, 'speakstill-' + new Date().toLocaleDateString('sv') + '.json', {type: 'application/json'}), recs.length];
}
/* When the last full copy was made and what it had, as short numbers, to know how much is new since then */
const DAY = 864e5, sig = x => { let h = 5381; for (const c of x) h = (h * 33 ^ c.codePointAt(0)) >>> 0; return h };
const ownThings = () => [...phrases.filter(p => !(p.k && p.text === I18N[lang].phraseSet[p.k])).map(p => [sig(p.text), 1]), ...[...recordings].map(([id, x]) => [sig('r' + id + x), 3]), ...phrases.filter(p => p.photo).map(p => [sig('p' + p.photo), 1]), ...wordsNow().map(x => [sig('w' + x), 1])];
function needsCopy() {
  const last = load('lastCopy', null), seen = new Set(last?.seen || []), now = Date.now();
  /* A recording counts more: a voice that is gone cannot be recorded again */
  return ownThings().reduce((n, [x, w]) => n + (seen.has(x) ? 0 : w), 0) >= 5 && now - (last?.when || 0) > 7 * DAY && now - load('copyLater', 0) > 14 * DAY;
}
/* Safari deletes what a site saved after 7 days of use of the phone without a visit to it, unless it is installed. Other browsers may delete it
   when space is short. Asking to keep it costs nothing, but Firefox shows a question, so there it is not asked */
let safe = false;
async function askToKeep() {
  try { if (!untouched() && !/Firefox/.test(navigator.userAgent)) safe = await navigator.storage.persisted() || await navigator.storage.persist() } catch (e) {}
  drawOffer();
}
const mayVanish = () => isApple && !isInstalled() && !safe && ownThings().length > 0 && Date.now() - load('riskLater', 0) > 7 * DAY;
function markCopy(here, when = Date.now()) { save('lastCopy', {when, here, seen: ownThings().map(x => x[0])}); drawCopy(); drawOffer() }
function drawCopy() {
  const last = load('lastCopy', null), day = x => new Date(x).setHours(0, 0, 0, 0);
  const x = last && new Intl.RelativeTimeFormat(lang, {numeric: 'auto'}).format(-Math.max(0, Math.round((day(Date.now()) - day(last.when)) / DAY)), 'day');
  $('copyNow').textContent = x || t('copyNever'); $('copyWhen').textContent = last ? t('lastCopy', {x}) + (last.here ? ' ' + t('onlyHere') : '') : t('noCopyYet');
}
/* The cloud is the person's own, through the share sheet of the phone. Chrome on Android refuses .json files, although canShare says yes,
   and anything above 50 MB. So there the same copy goes as .txt */
const isPhone = isApple || isAndroid, chromeRules = isAndroid && !window.nativeApp;
const toShare = f => chromeRules ? new File([f], f.name.replace(/json$/, 'txt'), {type: 'text/plain'}) : f;
const cloudWorks = isPhone && canShare(toShare(new File(['{}'], 'copy.json', {type: 'application/json'})));
function drawCopyButtons() {
  $('cloudCopy').hidden = $('cloudHint').hidden = !cloudWorks; $('cloudCopy').textContent = t('cloudCopy', {x: isApple ? 'iCloud, Google Drive' : 'Google Drive'});
  $('cloudHint').textContent = t('cloudHint', {x: isApple ? t('quoted', {x: t('saveToFiles')}) : 'Drive'});
  $('exportCopy').hidden = cloudWorks && noDownloads(); $('exportCopy').textContent = t(cloudWorks ? 'hereCopy' : 'saveCopy');
}
async function saveCopy(send) {
  $('exportCopy').disabled = $('cloudCopy').disabled = true; /* two copies at the same time could damage each other */
  $('keepCopy').hidden = true; $('copyStatus').textContent = '';
  try {
    const full = $('copyAll').checked, [file, r] = await makeCopy(full), numbers = {n: phrases.length, r};
    await send(file, numbers, full);
  } catch (e) { console.error('backup', e); $('copyStatus').textContent = t('copyFailed') }
  finally { $('exportCopy').disabled = $('cloudCopy').disabled = false }
}
$('exportCopy').onclick = () => saveCopy(async (file, numbers, full) => {
  /* If the cloud already has everything, one more copy here does not make it "only on this phone" */
  const last = load('lastCopy', null), inCloud = last && !last.here && ownThings().every(x => last.seen.includes(x[0]));
  await downloadFile(file); $('copyStatus').textContent = t('copySaved', numbers); if (full) markCopy(isPhone && !inCloud);
});
$('cloudCopy').onclick = () => saveCopy(async (file, numbers, full) => {
  const f = toShare(file), failed = () => { $('copyStatus').textContent = t(noDownloads() ? 'copyFailed' : 'cloudFailed') };
  if (chromeRules && f.size > 50 * 1024 * 1024) return failed();
  const share = async () => { await navigator.share({files: [f]}); $('keepCopy').hidden = true; $('copyStatus').textContent = t('copyKept', numbers); if (full) markCopy(false) };
  /* The share sheet opens only right after a tap. A large copy takes longer than that to be made, and then it needs one more tap */
  try { if (navigator.userActivation?.isActive === false) throw new Error('late'); return await share() } catch (e) { if (e.name === 'AbortError') return; console.warn('share', e) }
  $('copyStatus').textContent = t('copyReady', {x: t('quoted', {x: t('keepCopy')})}); $('keepCopy').hidden = false; $('keepCopy').scrollIntoView({block: 'nearest'});
  $('keepCopy').onclick = () => share().catch(e => { if (e.name !== 'AbortError') { console.warn('share', e); $('keepCopy').hidden = true; failed() } });
});
const fromDataUrl = (s, type = audioType) => { const head = /^data:([^,]{0,100});base64,/.exec(s); if (!head) throw new Error('audio'); return new Blob([Uint8Array.from(atob(s.slice(head[0].length)), c => c.charCodeAt(0))], {type: type(head[1])}) };
const isText = s => typeof s === 'string' && !!s.trim();
/* Nothing was changed since the first launch, so a full copy can take the place of the starter phrases */
const untouched = () => !recordings.size && !recent.length && !Object.keys(recentOther).length && !trashed.length && phrases.length === Object.keys(I18N.en.phraseSet).length && phrases.every(p => p.k && !p.photo && p.text === I18N[lang].phraseSet[p.k])
  && tags.length === DEFAULT_TAGS.length && tags.every(x => x.k && x.name === I18N[lang].tagSet[x.k]);
/* A key from someone else would send what is spoken to that person's account, so it comes only after a yes */
function offerKey(e, audios) {
  if (!/^sk_/.test(e?.apiKey) || e.apiKey === load('apiKey', '')) return;
  $('useKey').hidden = false; $('useKey').textContent = t('useKey');
  $('useKey').onclick = async () => {
    $('useKey').hidden = true;
    const voices = (Array.isArray(e.extVoices) ? e.extVoices : []).filter(v => isText(v?.id) && isText(v.name) && ['cloned', 'created', 'standard', 'paidPlan'].includes(v.kind))
      .map(v => ({id: v.id, name: v.name, kind: v.kind, own: !!v.own, langs: Array.isArray(v.langs) ? v.langs.filter(isText) : []}));
    save('apiKey', e.apiKey); save('extVoices', voices); save('extVoice', isText(e.extVoice) ? e.extVoice : ''); save('voiceLang', isText(e.voiceLang) ? e.voiceLang : null);
    save('paid', e.paid === true); $('paid').checked = e.paid === true;
    for (const k of ['source', 'model']) if ([...$(k).options].some(o => o.value === e[k])) { save(k, e[k]); $(k).value = e[k] }
    drawSource(); drawExternalVoices(); foldKey(false); $('copyStatus').textContent = t('keyRestored');
    for (const x of Array.isArray(audios) ? audios.slice(0, 400) : []) try { if (isText(x.key)) await putCached(x.key, fromDataUrl(x.audio)) } catch (err) {}
  };
}
/* Copies from "Minha voz", the Portuguese app that came before SpeakStill, are accepted too */
function fromMinhaVoz(d) {
  const ids = {urgente: 'urgent', respostas: 'answers', necessidades: 'needs', conversa: 'talk'}, id = x => ids[x] || x || '';
  const colors = {urgente: 'red', respostas: 'green', necessidades: 'blue', conversa: 'purple', laranja: 'orange', rosa: 'pink', cinza: 'gray'};
  return {
    phrases: d.frases.map(f => typeof f === 'string' ? {id: f, text: f} : {id: f.id, text: f.texto, tag: id(f.grupo)}),
    tags: (d.tags || []).map(x => ({id: id(x.id), emoji: x.emoji, name: x.nome, color: colors[x.cor]})),
    recordings: (d.gravacoes || []).map(g => ({id: g.id || g.frase, text: g.texto || g.frase, audio: g.audio})),
    settings: {rate: d.ajustes?.vel, theme: d.ajustes?.tema, size: {grande: 'large', extra: 'xlarge'}[d.ajustes?.letra]}
  };
}
$('importCopy').onclick = () => { $('copyFile').value = ''; $('copyFile').click() };
$('copyFile').onchange = async () => {
  const file = $('copyFile').files[0]; if (!file) return;
  let d; $('replace').hidden = $('useKey').hidden = true;
  if (file.size > COPY_MB * 1e6) { $('copyStatus').textContent = t('tooBig', {n: COPY_MB}); return }
  try { d = JSON.parse(await file.text()); if (d.app === 'minha-voz') d = fromMinhaVoz(d); else if (d.app !== 'speakstill') throw 0; if (!Array.isArray(d.phrases) || d.phrases.length > PHRASES_MAX) throw 0 }
  catch (e) { $('copyStatus').textContent = t('notCopy'); return }
  try {
    d.phrases = d.phrases.filter(x => fits(x?.text));
    d.tags = (Array.isArray(d.tags) ? d.tags : []).filter(x => fits(x?.name)).slice(0, 200).map(x => ({...x, emoji: fits(x.emoji) ? x.emoji : ''}));
    d.trashed = (Array.isArray(d.trashed) ? d.trashed : []).filter(x => fits(x?.text)).slice(0, PHRASES_MAX);
    const tagHere = new Map(), phraseHere = new Map(), fresh = [], clashes = [], sounds = []; let r = 0, broken = 0;
    /* Everything is read before anything is changed, so a damaged copy does not stop halfway */
    for (const g of Array.isArray(d.recordings) ? d.recordings : []) try {
      if (!fits(g.text)) throw 0; sounds.push({id: g.id, text: g.text, blob: fromDataUrl(g.audio)}); g.audio = '';
    } catch (e) { broken++ }
    const settings = d.settings || {}, pictures = new Map(), wanted = [];
    for (const x of (Array.isArray(d.photos) ? d.photos : []).slice(0, PHRASES_MAX)) if (isText(x?.id) && typeof x.image === 'string' && x.image.length < 1e6) pictures.set(x.id, x.image);
    /* The photos of the person's own copy come back. In a copy from someone else, only with the phrases that come with them */
    const askPhoto = (p, x, isNew) => { if (!p.photo && pictures.has(x.photo) && (isNew || d.everything === true)) wanted.push([p, x.photo]) };
    if (I18N[settings.lang] && Object.keys(I18N).includes(settings.lang) && load('lang', null) === null) setLang(settings.lang);
    if (d.everything === true && untouched()) { phrases = []; if (Array.isArray(d.tags)) tags = [] }
    const starterKey = (set, x, list) => typeof x.k === 'string' && Object.keys(set).includes(x.k) && !list.some(y => y.k === x.k) ? {k: x.k} : {};
    for (const x of Array.isArray(d.tags) ? d.tags : []) {
      if (typeof x?.id !== 'string' || !x.id || typeof x.name !== 'string' || !x.name.trim()) continue;
      let here = tagOf(x.id) || tags.find(y => norm(y.name) === norm(x.name));
      if (!here) tags.push(here = {id: x.id, emoji: oneEmoji(String(x.emoji || '')), name: x.name.trim().slice(0, 24), color: COLORS.includes(x.color) ? x.color : 'gray', ...starterKey(I18N.en.tagSet, x, tags)});
      tagHere.set(x.id, here.id);
    }
    const cleanIds = x => { const o = Object.fromEntries(Object.keys(I18N).filter(l => isText(x.ids?.[l]) && x.ids[l] !== x.id).map(l => [l, x.ids[l]])); return x.k && Object.keys(o).length ? {ids: o} : {} };
    const otherLang = new Map(); /* id of a recording in another language -> its phrase and language */
    for (const x of d.phrases) {
      const text = String(x?.text || '').trim(); if (!text) continue;
      /* the same starter phrase in another language is not a new phrase */
      const starter = x.k && Object.values(I18N).some(l => l.phraseSet[x.k] === text);
      let p = phrases.find(y => y.id === x.id) || [...phrases, ...fresh].find(y => y.text === text) || (starter && phrases.find(y => y.k === x.k && y.text === I18N[lang].phraseSet[y.k]));
      if (!p) { p = createPhrase(text, x.tag === undefined ? undefined : tagHere.get(x.tag) || tagOf(x.tag)?.id || ''); if (typeof x.id === 'string' && x.id && x.id !== text) p.id = x.id; Object.assign(p, starterKey(I18N.en.phraseSet, x, [...phrases, ...fresh])); if (p.k) Object.assign(p, cleanIds(x)); fresh.push(p) }
      phraseHere.set(x.id, p); askPhoto(p, x, fresh.includes(p));
      if (p.k && p.k === x.k) for (const [l, id] of Object.entries(cleanIds(x).ids || {})) otherLang.set(id, [p, l]);
    }
    phrases.push(...fresh); trashed = trashed.filter(x => !fresh.some(p => p.id === x.id));
    const oldTrash = new Set();
    for (const x of Array.isArray(d.trashed) ? d.trashed : []) if (isText(x?.id) && isText(x.text) && x.when <= Date.now() && ![...phrases, ...trashed].some(p => p.id === x.id)) { trashed.push({id: x.id, text: x.text.trim(), tag: tagHere.get(x.tag) || '', when: x.when, ...starterKey(I18N.en.phraseSet, x, [...phrases, ...trashed]), ...cleanIds(x)}); askPhoto(trashed.at(-1), x, true); for (const id of idsOf(trashed.at(-1))) oldTrash.add(id) }
    if (d.history) {
      /* Copies made before version 21 do not say the language of the history */
      const from = I18N[d.history.lang] ? d.history.lang : lang, said = pickLangs(d.history.other); said[from] = isList(d.history.recent);
      const join = (a, b = []) => [...new Set([...a, ...b])].slice(0, HISTORY);
      recent = join(recent, said[lang]); for (const l in said) if (l !== lang) recentOther[l] = join(recentOther[l] || [], said[l]);
      recentOther = pickLangs(recentOther); save('recent', recent); save('recentOther', recentOther);
      if (!lastText && fits(d.history.lastText) && isText(d.history.lastText)) { lastText = d.history.lastText; save('lastText', lastText) }
      if (!$('text').value && fits(d.history.draft) && isText(d.history.draft)) setText(d.history.draft);
    }
    save('tags', tags); save('trashed', trashed); save('phrases', phrases);
    for (const g of sounds) {
      const other = otherLang.get(g.id);
      if (other) {
        const [p, l] = other; if (l === lang && !fresh.includes(p)) { clashes.push([p.id, g.text, g.blob]); continue }
        if (!p.ids?.[l]) { p.ids = {...p.ids, [l]: newId()}; save('phrases', phrases) }
        if (recordings.has(p.ids[l])) clashes.push([p.ids[l], g.text, g.blob]); else { await putRecording(p.ids[l], g.text, g.blob); r++ }
        continue;
      }
      const p = phraseHere.get(g.id);
      if (!p) { if (oldTrash.has(g.id) && !recordings.has(g.id)) await putRecording(g.id, g.text, g.blob); continue }
      /* Never changes in silence what a phrase that was already here says */
      if (recordings.has(p.id) || !fresh.includes(p)) { clashes.push([p.id, g.text, g.blob]); continue }
      await putRecording(p.id, g.text, g.blob); r++;
    }
    /* Each one is drawn again, so nothing but a picture comes in */
    for (const [p, id] of wanted) try { if (!p.photo) p.photo = await putPhoto(await shrinkPhoto(fromDataUrl(pictures.get(id), x => /^image\/(jpeg|png|webp)$/.test(x) ? x : ''))) } catch (e) {}
    if (wanted.length) { save('trashed', trashed); save('phrases', phrases) }
    /* What the person already taught here is not replaced */
    const mineWords = cleanWords(load('words', {})), newWords = d.everything === true ? cleanWords(settings.words) : {};
    for (const l in newWords) mineWords[l] = [...(mineWords[l] || []), ...newWords[l].filter(x => !(mineWords[l] || []).some(y => wordKey(y[0]) === wordKey(x[0])))].slice(0, WORDS_MAX);
    if (Object.keys(newWords).length) save('words', mineWords);
    const valid = (k, v) => k === 'rate' ? v >= .6 && v <= 1.6 : k === 'theme' ? [...$(k).options].some(o => o.value === v) : ['size', 'cards'].includes(k) && SIZES.some(x => x[0] === v);
    for (const k of SWITCHES) if (typeof settings[k] === 'boolean' && load(k, null) === null) { save(k, settings[k]); if ($(k)) $(k).checked = settings[k] }
    /* Whoever answers in an emergency must be who the person expects, so a contact that comes in a copy is shown at the end */
    let helper = '';
    if (d.everything === true && /^[\d\s()+.-]{3,24}$/.test(settings.helper?.phone) && !load('helper', null)?.phone) {
      const name = isText(settings.helper.name) ? settings.helper.name.slice(0, 30) : '', phone = settings.helper.phone; save('helper', {name, phone}); drawHelperFields();
      helper = ' ' + t('helperTitle') + ': ' + [name, phone].filter(Boolean).join(', ') + '.';
    }
    for (const k of voiceKeys()) if (isText(settings[k]) && load(k, null) === null) save(k, settings[k]);
    for (const [k, v] of Object.entries(settings)) if (v != null && valid(k, v) && load(k, null) === null) { if (k === 'cards') save(k, v); else if (k === 'size') setLook(k, v); else { $(k).value = v; $(k).onchange() } }
    await readRecordings(); fillTagSelect($('newPhraseTag'), 'talk'); renderAll(); fitTop(); offerKey(d.eleven, d.audios);
    if (clashes.length) {
      $('replace').hidden = false; $('replace').textContent = t('replaceAsk', {n: clashes.length});
      $('replace').onclick = async () => { for (const c of clashes) await putRecording(...c); await readRecordings(); $('replace').hidden = true; $('copyStatus').textContent = t('replaced') };
    }
    if (d.everything) markCopy(false, Math.min(file.lastModified || Date.now(), Date.now()));
    $('copyStatus').textContent = t('restored', {n: fresh.length, r}) + (broken ? ' ' + t('brokenAudio', {n: broken}) : '') + helper;
  } catch (e) { $('copyStatus').textContent = t('restoreFailed') }
};

/* ---------- Put the app on the home screen. Android lets a button do it; on iPhone only the person can, so it shows the steps ---------- */
let installer = null;
const isInstalled = () => !!window.nativeApp || navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
/* Apple does not let a page install itself, so the steps must match what the person sees. They change with the version of Safari,
   and in the browser inside other apps there is no way at all */
const agent = navigator.userAgent, insideApp = isApple && !isInstalled() && (!/Safari\//.test(agent) || /FBAN|FBAV|Instagram|Line\//.test(agent));
function appleSteps() {
  const a = I18N[lang].apple, version = /iPhone/.test(agent) && !/CriOS|FxiOS|EdgiOS/.test(agent) ? Number(/Version\/(\d+)/.exec(agent)?.[1] || 0) : 0;
  if (insideApp) return [['compass', a.where]];
  return [...(version >= 27 ? [['lines', a.lines]] : version === 26 ? [['dots', a.dots]] : []), ['share', a.share], ['plus', a.find], ['check', a.add], ['phone', a.open]];
}
$('copyAddress').onclick = async () => {
  try { await navigator.clipboard.writeText(location.origin + location.pathname); $('copyAddress').textContent = t('addressCopied') } catch (e) { $('copyAddress').textContent = location.origin + location.pathname }
};
function drawInstall() {
  $('installBox').hidden = isInstalled() || !(installer || isApple || isAndroid);
  const steps = isApple ? appleSteps() : t('installAndroid').split('|').map((x, i) => [['dots', 'plus', 'check'][i], x]);
  $('installSteps').replaceChildren(...steps.map(([icon, x]) => { const li = make('li', {}, make('span', {textContent: x})); li.insertAdjacentHTML('afterbegin', '<svg class="ico" aria-hidden="true"><use href="#i-' + icon + '"/></svg>'); return li }));
  $('installNote').hidden = !isApple || insideApp; $('copyAddress').hidden = !isApple || !insideApp;
}
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installer = e; drawInstall(); drawOffer() });
addEventListener('appinstalled', () => { $('installBox').hidden = true; if (openedSub === 'install') closeSub() });
$('install').onclick = async () => { const i = installer; if (!i) return openSub('install'); installer = null; try { await i.prompt(); if ((await i.userChoice).outcome === 'accepted') { $('installBox').hidden = true; return } } catch (e) {} drawInstall() };

/* ---------- Visit count. It tells only that the app was opened, from where and on what kind of device. It never sees phrases, texts, voices or keys.
   Only on the official site: not in the Android app, in copies of the project or for people who turned it off or ask browsers not to be tracked ---------- */
const COUNTED = /^(speakstill\.vercel\.app|(www\.)?speakstill\.org)$/.test(location.hostname);
$('countBox').hidden = !COUNTED;
if (COUNTED && load('count', true) && !navigator.globalPrivacyControl && navigator.doNotTrack !== '1') {
  window.va = (...a) => (window.vaq = window.vaq || []).push(a);
  /* The address goes without anything after the "?", and says only if the app was opened by its icon */
  window.va('beforeSend', e => load('count', true) ? {...e, url: location.origin + (isInstalled() ? '/installed' : '/')} : null);
  document.head.append(make('script', {src: '/_vercel/insights/script.js', defer: true}));
}

/* ---------- In Settings, Stop shows only while something is playing or being prepared, and a little longer, because some phones
   say too early that the voice ended. While the call rings, the call button itself stops it: if Stop appeared under the finger, a second
   tap by tremor would silence the call ---------- */
let soundUntil = 0, quietSince = 0;
function drawStop() {
  /* Some iPhones do not say that the voice ended */
  quietSince = !player.paused || canSpeak && (speechSynthesis.speaking || speechSynthesis.pending) ? 0 : quietSince || Date.now();
  if (now.phase === 'speaking' && quietSince && Date.now() - Math.max(quietSince, now.since) > 3000) setPhase('');
  drawSpeak();
  if ($('tab-settings').hidden) { soundUntil = 0; return }
  if (preparing || sounding()) soundUntil = Date.now() + 2500;
  $('top').classList.toggle('quiet', Date.now() >= soundUntil);
}
setInterval(drawStop, 300);

/* ---------- Guide. Names in braces are the texts of the buttons, so the guide never differs from the screen ---------- */
function drawGuide() {
  const [intro, ...steps] = t('impactText').split('|'); $('impactIntro').textContent = intro; $('impactSteps').replaceChildren(...steps.map(x => make('li', {textContent: x})));
  $('guide').replaceChildren(...I18N[lang].guide.map(([title, steps]) => {
    const d = make('details', {className: 'topic'}), list = make('ol');
    list.append(...steps.split('|').map(x => make('li', {textContent: x.replace(/\{(\w+)\}/g, (m, k) => t('quoted', {x: t(k)}))})));
    d.append(make('summary', {textContent: title}), list); return d;
  }));
}

/* ---------- Contact. The address is put together here so that robots that copy addresses from pages do not find it ---------- */
const MAIL = ['support.speakstill', 'gmail.com'].join('@');
$('mail').href = 'mailto:' + MAIL + '?subject=SpeakStill'; $('mailText').textContent = MAIL;

/* ---------- Erase everything ---------- */
$('wipe').onclick = () => askTwice($('wipe'), t('confirmWipe'), async () => {
  hush(); stopAlert(); preparing?.abort();
  try {
    await clearStores('recordings', 'cache', 'usage'); await photoStore('readwrite', s => done(s.clear())).catch(() => {});
    for (const k of Object.keys(localStorage)) if (k.startsWith('ss_')) localStorage.removeItem(k);
    window.nativeApp?.wipe(); location.reload();
  } catch (e) { $('wipeStatus').textContent = t('wipeFailed') }
});

/* ---------- Back button of Android. Returns false when there is nothing left to close ---------- */
window.onNativeBack = () => {
  const d = [...all('dialog[open]')].pop(); if (d) { d.close(); return true }
  if (!$('editor').hidden) { setEditing(false); return true }
  if (openedSub) { closeSub(); return true }
  if ($('tab-phrases').hidden) { openTab('phrases'); return true }
  return false;
};

/* Safari ignores the request in the page not to zoom, and this event exists only there */
document.addEventListener('gesturestart', e => e.preventDefault());

/* ---------- Start ---------- */
$('version').textContent = 'SpeakStill ' + VERSION;
function renderAll() {
  translatePage(); drawLang(); $('lang').value = lang; hideUndo(); drawCall(); setPhase(now.phase, now.text);
  fillTagSelect($('newPhraseTag'), $('newPhraseTag').value || 'talk'); drawNewPhoto();
  drawSource(); drawDeviceVoices(); drawExternalVoices(); foldKey(false); setStatus(''); $('copyStatus').textContent = ''; drawRate();
  drawPhrases(); drawRecent(); fitField(); drawInstall(); drawGuide(); drawWords(); drawSub(); drawCopy(); drawCopyButtons(); drawOffer(); $('useKey').hidden = $('replace').hidden = $('keepCopy').hidden = true;
}
/* ---------- The app open in two tabs ---------- */
/* Each tab would save its own list over the one of the other, and a phrase would disappear. So a tab reads again what another one changed.
   What this tab could not save is not thrown away: then nothing changed in the storage */
function catchUp() {
  if (!SHARED.some(k => stored(k) !== seen[k])) return;
  if (!Array.isArray(load('phrases', null))) { if (!ringing) location.reload(); return } /* everything was erased there, and must not come back from here */
  for (const k of SHARED) seen[k] = stored(k);
  const at = document.activeElement?.id, before = lang;
  phrases = load('phrases', []); tags = load('tags', tags); trashed = loadList('trashed'); offered = load('offered', offered);
  recent = loadList('recent'); recentOther = pickLangs(load('recentOther', {})); lastText = load('lastText', ''); lang = I18N[load('lang', '')] ? load('lang', '') : lang;
  hideUndo(); if (lang !== before) { hush(); renderAll() }
  fillTagSelect($('newPhraseTag'), $('newPhraseTag').value); drawPhrases(); drawRecent(); fitField(); drawOffer(); drawCopy();
  if (!$('editor').hidden) { drawTags(); drawList() }
  if (!$('sub-call').contains(document.activeElement)) drawHelperFields();
  if (at && document.activeElement?.id !== at) $(at)?.focus({preventScroll: true});
  readPhotos().catch(() => {});
  readRecordings().then(() => { drawPhrases(); if (!$('editor').hidden && !$('list').contains(document.activeElement)) drawList() }).catch(() => {});
}
for (const k of SHARED) seen[k] = stored(k);
let catching = 0;
addEventListener('storage', e => { if (e.key && !SHARED.includes(e.key.slice(3))) return; clearTimeout(catching); catching = setTimeout(catchUp, 60) });
/* A tab that the phone froze receives no message, so it looks when it comes back */
document.addEventListener('visibilitychange', () => { if (!document.hidden) catchUp() }); addEventListener('pageshow', e => { if (e.persisted) catchUp() });

for (const [id, d] of [['source', 'device'], ['rate', 1], ['theme', ''], ['model', 'eleven_flash_v2_5']]) $(id).value = load(id, d);
$('paid').checked = load('paid', false); $('lock').checked = load('lock', false); $('suggest').checked = load('suggest', true); $('count').checked = load('count', true);
$('text').value = load('draft', ''); drawHelperFields();
renderAll(); openTab('phrases');
if (newStarters().length && neverEdited()) addStarters(newStarters());
openDatabase().then(tidy).catch(() => {});
readPhotos(true).catch(() => {});
if (window.nativeApp) watchApp(); else if ('serviceWorker' in navigator) watchUpdates();
