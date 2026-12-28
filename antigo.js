/* Only old commands, so it runs on phones from 2010 */
(function () {
  function $(id) { return document.getElementById(id); }
  var can = 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window, started = 0, last = null;
  var phrases = ['Sim', 'N\u00e3o', 'Me ajuda', 'Estou com dor', 'Estou com falta de ar', 'Estou com sede', 'Preciso ir ao banheiro', 'Obrigado'];
  function write(id, text) { $(id).innerHTML = ''; $(id).appendChild(document.createTextNode(text)); }
  function voice() {
    var list = speechSynthesis.getVoices() || [], i;
    for (i = 0; i < list.length; i++) if (/^pt[-_]br/i.test(list[i].lang)) return list[i];
    return null;
  }
  function say(text) {
    if (!can) { write('state', 'Este aparelho n\u00e3o tem voz para p\u00e1ginas.'); return; }
    speechSynthesis.cancel(); last = new SpeechSynthesisUtterance(text); last.lang = 'pt-BR'; var v = voice(); if (v) last.voice = v;
    started = new Date().getTime(); write('state', 'Pedi para falar...');
    last.onstart = function () { write('state', 'Falando. Come\u00e7ou em ' + (new Date().getTime() - started) + ' ms.'); };
    last.onerror = function () { write('state', 'A voz falhou.'); };
    speechSynthesis.speak(last);
  }
  function add(text) { var b = document.createElement('button'); b.appendChild(document.createTextNode(text)); b.onclick = function () { say(text); }; $('phrases').appendChild(b); }
  for (var i = 0; i < phrases.length; i++) add(phrases[i]);
  $('speak').onclick = function () { say($('text').value); };
  function info() {
    var names = [], list = can ? speechSynthesis.getVoices() || [] : [], i;
    for (i = 0; i < list.length; i++) if (/^pt/i.test(list[i].lang)) names.push(list[i].name + ' ' + list[i].lang);
    write('info', 'Vozes em portugu\u00eas: ' + (names.join(', ') || 'nenhuma listada') + '. Aparelho: ' + navigator.userAgent);
  }
  write('state', can ? 'A p\u00e1gina funciona. Toque em Falar.' : 'A p\u00e1gina abriu, mas este aparelho n\u00e3o tem voz para p\u00e1ginas.');
  info(); setTimeout(info, 1500);
})();
