"""Opens the app in a browser and checks what people depend on. Run: python3 tests/web.py
With "webkit" at the end, it checks the essential in the engine of Safari, the only one on iPhones"""
import base64, functools, http.server, json, os, re, shutil, sys, tempfile, threading
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
bad, errors, spent, contacted = [], [], [], set()
AUDIO = 'data:audio/wav;base64,' + base64.b64encode(b'RIFF').decode()
HEADERS = {'access-control-allow-origin': '*', 'access-control-allow-headers': '*'}

def ok(name, passed, note=''):
    print('ok  ' if passed else 'FAIL', name, note)
    if not passed: bad.append(name)

class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=ROOT))
threading.Thread(target=server.serve_forever, daemon=True).start()
URL = f'http://localhost:{server.server_port}/'

def elevenlabs(route):
    r = route.request
    if r.method == 'OPTIONS': return route.fulfill(status=200, headers=HEADERS)
    if '/voices' in r.url: return route.fulfill(headers=HEADERS, json={'voices': [{'voice_id': 'v', 'name': 'Voice', 'category': 'cloned'}], 'has_more': False})
    spent.append(r.post_data); route.fulfill(headers=HEADERS, content_type='audio/mpeg', body=b'audio')

PHRASES = 35
# An iPhone with the app installed. As in Safari, the voice starts only inside a tap and refuses in silence
IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'
INSTALLED = """(()=>{const set=(o,k,value)=>Object.defineProperty(o,k,{value,configurable:true});let tap=false,open=false;window.heard=[];window.shared=[];
addEventListener('click',()=>{tap=true;setTimeout(()=>{tap=false})},true);set(navigator,'standalone',true);set(navigator,'canShare',()=>true);set(navigator,'share',async d=>{shared.push(d.files[0].name)});
const voice=(name,voiceURI)=>({name,voiceURI,lang:'en-US'});
set(window,'SpeechSynthesisUtterance',class{constructor(text){this.text=text}});
set(window,'speechSynthesis',{speaking:false,pending:false,cancel(){},getVoices:()=>[voice('Albert','com.apple.speech.synthesis.voice.Albert'),voice('Eddy (English (US))','com.apple.eloquence.en-US.Eddy'),voice('Samantha','com.apple.voice.compact.en-US.Samantha')],speak(u){if(tap)open=true;if(open&&u.text.trim())heard.push(u.text)}})})()"""

for f in ('theme.js', 'i18n.js', 'native.js', 'app.js', 'sw.js'):
    ok('older iPhones can read ' + f, not re.search(r'\(\?<[=!]', open(os.path.join(ROOT, f), encoding='utf8').read()))

# JavaScript accepts a repeated name in silence and keeps only the last text
for block in re.split(r"\n(?=[a-z]{2}: \{)", open(os.path.join(ROOT, 'i18n.js'), encoding='utf8').read())[1:]:
    names = re.findall(r"(?:[,{]\s*)(\w+):(?=['\"])", re.sub(r"\n  apple: \{.*", '', block)); twice = {x for x in names if names.count(x) > 1}
    ok('no text name repeated: ' + block[:2], not twice, twice)

if sys.argv[1:] == ['webkit']:
    with sync_playwright() as p, tempfile.TemporaryDirectory() as tmp:
        # With a folder of its own, because the private mode of Safari does not keep recordings
        browser = p.webkit.launch_persistent_context(tmp, **{k: v for k, v in p.devices['iPhone 13'].items() if k != 'default_browser_type'}, locale='pt-BR'); g = browser.new_page(); g.on('pageerror', lambda e: errors.append(str(e))); g.goto(URL); g.wait_for_timeout(1500)
        ok('opens', g.locator('.phrase').count() == PHRASES and g.evaluate('lang') == 'pt')
        for w, h in [(320, 568), (375, 667), (390, 664), (430, 932), (820, 1180)]: g.set_viewport_size({'width': w, 'height': h}); g.wait_for_timeout(200); ok(f'fits {w}x{h}', g.evaluate('document.documentElement.scrollWidth<=innerWidth'))
        g.set_viewport_size({'width': 390, 'height': 664})
        g.fill('#text', 'Bom dia'); g.tap('#speak'); g.wait_for_timeout(300); ok('keeps history', g.evaluate('recent[0]') == 'Bom dia')
        for tab in ('history', 'settings', 'phrases'): g.tap(f'nav [data-tab={tab}]'); ok('tab ' + tab, g.is_visible('#tab-' + tab))
        g.tap('#show'); ok('shows in full screen', g.is_visible('#stage')); g.tap('#closeBig')
        g.tap('#edit'); g.fill('#newPhrase', 'Minha frase'); g.tap('#add'); g.evaluate("putRecording('x','Som',new Blob(['1'],{type:'audio/wav'}))"); g.reload(); g.wait_for_timeout(1500)
        ok('phrases and recordings stay after closing', g.evaluate("phrases.some(p=>p.text==='Minha frase')&&recordings.get('x')==='Som'"))
        g.evaluate("(async()=>{const c=document.createElement('canvas');c.width=900;c.height=500;c.getContext('2d').fillRect(0,0,900,500);const b=await new Promise(r=>c.toBlob(r));phrases[0].photo=await putPhoto(await shrinkPhoto(b));save('phrases',phrases);saveWords([['pq','porque']])})()"); g.reload(); g.wait_for_timeout(1200)
        ok('photos stay and words are taught', g.evaluate("document.querySelector('.phrase img.photo')?.naturalWidth===320&&aloud('Pq não?')==='porque não?'")); ok('no errors', not errors, errors); browser.close()
    print('failed:', bad); sys.exit(bool(bad))

with sync_playwright() as p, tempfile.TemporaryDirectory() as tmp:
    browser = p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
    def new(locale='en-US', w=360, h=780, script='', **more):
        c = browser.new_context(locale=locale, viewport={'width': w, 'height': h}, service_workers='block', **more); c.route('https://api.elevenlabs.io/**', elevenlabs); c.add_init_script(script)
        g = c.new_page(); g.on('pageerror', lambda e: errors.append(str(e))); g.on('request', lambda r: contacted.add(r.url.split('/')[2]) if r.url.startswith('http') else None)
        g.goto(URL); g.wait_for_timeout(300); return g
    def restore(g, data):
        f = os.path.join(tmp, 'copy.json'); json.dump({'app': 'speakstill', **data}, open(f, 'w')); g.set_input_files('#copyFile', f); g.wait_for_timeout(700)

    for l, code in [('en-US', 'en'), ('pt-BR', 'pt'), ('es-MX', 'es'), ('zh-CN', 'zh'), ('fr-CA', 'fr'), ('de-AT', 'de'), ('ru-RU', 'ru'), ('id-ID', 'id')]:
        g = new(l); missing = g.evaluate("[...document.querySelectorAll('[data-t]')].filter(e=>!e.textContent.trim()).map(e=>e.dataset.t).concat(Object.keys(I18N.en).filter(k=>!(k in I18N[lang])))")
        ok('language ' + code, g.evaluate('lang') == code and g.locator('.phrase').count() == PHRASES and not missing, missing)
        ok('nothing left out ' + code, g.evaluate("(()=>{const bad=[],n=s=>(s.match(/\\{\\w+\\}/g)||[]).sort().join(),w=(a,b,p)=>{for(const k in a){if(typeof a[k]==='string'){if(typeof b[k]!=='string'||!b[k].trim()||(!Array.isArray(a)&&n(a[k])!==n(b[k])))bad.push(p+k);if(/^install(Apple|Android)$/.test(k)&&a[k].split('|').length!==b[k].split('|').length)bad.push(k)}else w(a[k],b[k]||{},k)}};w(I18N.en,I18N[lang],'');const x=Object.values(I18N[lang].phraseSet);if(new Set(x.map(norm)).size!==x.length)bad.push('repeated');for(const [,s] of I18N[lang].guide)for(const m of s.matchAll(/\\{(\\w+)\\}/g))if(!I18N.en[m[1]])bad.push(m[0]);return bad.join()})()") == '')
        for w in (320, 390):
            for size in ('', 'xlarge'):
                g.set_viewport_size({'width': w, 'height': 780}); g.evaluate(f"document.documentElement.dataset.size='{size}';dispatchEvent(new Event('resize'))"); wide = []
                for tab in ('phrases', 'history', 'settings'): g.evaluate(f"openTab('{tab}')"); g.wait_for_timeout(60); wide += g.evaluate("document.documentElement.scrollWidth<=innerWidth?[...document.querySelectorAll('nav button,#speak,#call,#repeat,#sendText,#showText,.line,.phrase')].filter(e=>e.offsetWidth&&e.scrollWidth>e.clientWidth+1).map(e=>e.id||e.textContent):['page']")
                wide += g.evaluate("[...document.querySelectorAll('nav button')].filter(e=>{const r=document.createRange();r.selectNodeContents(e);return r.getClientRects().length>1}).map(e=>'broken '+e.textContent)")
                ok(f'{code} fits {w} {size}', not wide, wide)
    for w, h in [(320, 640), (360, 780), (800, 360), (820, 1180), (1440, 800)]:
        g = new(w=w, h=h); ok(f'fits {w}x{h}', g.evaluate("document.documentElement.scrollWidth<=innerWidth&&['speak','call'].every(i=>{const r=document.getElementById(i).getBoundingClientRect();return r.height>=44&&r.right<=innerWidth})"))

    g = new(); g.evaluate("window.said=[];speechSynthesis.speak=u=>said.push(u.text);0"); g.fill('#text', 'Good morning'); g.click('#speak'); ok('speaks', g.evaluate("said.join('')") == 'Good morning'); ok('keeps history', g.evaluate('recent[0]') == 'Good morning')
    g.click('#call'); g.click('#call'); g.wait_for_timeout(300); ok('call rings and survives a double tap', g.evaluate('!!ringing&&!siren.paused')); g.wait_for_timeout(900); g.click('#call'); ok('call stops', g.evaluate('!ringing&&siren.paused'))
    g.evaluate("addPhrase('My own phrase')"); g.reload(); g.wait_for_timeout(300); ok('phrases stay after closing', g.evaluate("phrases.some(p=>p.text==='My own phrase')"))
    g.evaluate("addPhrase('<img src=x onerror=window.hacked=1>')"); g.wait_for_timeout(200); ok('text never becomes code', not g.evaluate('window.hacked'))

    g.evaluate("openTab('settings');openSub('voice')"); ok('external options stay folded', not g.is_visible('#extBox') and g.is_visible('#deviceVoice') and g.is_visible('#testDevice #test'))
    g.select_option('#source', 'eleven'); ok('external options open', g.is_visible('#extBox') and not g.is_visible('#deviceVoice')); g.fill('#apiKey', 'sk_test'); g.click('#connect'); g.wait_for_timeout(400); ok('connects', g.evaluate("load('apiKey')") == 'sk_test'); ok('test button goes with the voice', g.is_visible('#testExt #test'))
    g.click('#prepare'); g.click('#prepare'); g.wait_for_timeout(300); ok('does not spend credits without a yes', not spent)
    g.evaluate("closeSub();openSub('backup')")
    with g.expect_download() as d: g.click('#exportCopy')
    full = os.path.join(tmp, 'full.json'); d.value.save_as(full); g.uncheck('#copyAll')
    with g.expect_download() as d: g.click('#exportCopy')
    ok('copy without private data', 'sk_test' not in open(d.value.path()).read())
    n = new(); n.set_input_files('#copyFile', full); n.wait_for_timeout(700); ok('copy restores phrases and history', n.evaluate("phrases.some(p=>p.text==='My own phrase')&&recent[0]==='Good morning'")); ok('key waits for a yes', n.evaluate("!load('apiKey','')&&!$('useKey').hidden"))
    n = new(); restore(n, {'phrases': [{'id': 'x', 'text': 'Help me'}], 'recordings': [{'id': 'x', 'text': 'Help me', 'audio': AUDIO}]}); ok('a copy does not change audio in silence', n.evaluate("!recordings.size&&!$('replace').hidden"))

    # One button to speak and stop; what is said stays on screen
    TALK = "(()=>{const s={speaking:false,pending:false,getVoices:()=>[],cancel(){s.speaking=false},speak(u){window.said.push(u.text);s.speaking=true;window.end=()=>{s.speaking=false;u.onend&&u.onend()}}};window.said=[];Object.defineProperty(window,'speechSynthesis',{value:s});window.SpeechSynthesisUtterance=class{constructor(t){this.text=t}}})()"
    g = new(script=TALK); value, label = (lambda: g.input_value('#text')), (lambda: g.inner_text('#speak')); ok('field is tall', g.evaluate("$('text').offsetHeight") >= 120)
    ok('call on the left, speak on the right', g.evaluate("$('call').getBoundingClientRect().right<=$('speak').getBoundingClientRect().left"))
    g.fill('#text', 'I want tea'); g.click('#speak'); ok('text stays while speaking, and the button stops', value() == 'I want tea' and 'Stop' in label() and g.evaluate("$('text').classList.contains('said')")); g.click('#speak'); ok('a double tap does not stop', g.evaluate('speechSynthesis.speaking'))
    g.wait_for_timeout(750); g.click('#speak'); ok('stops', not g.evaluate('speechSynthesis.speaking') and 'Speak' in label() and value() == 'I want tea'); g.click('#speak'); ok('a double tap on stop does not speak', g.evaluate('said.length') == 1)
    g.wait_for_timeout(750); g.click('#speak'); ok('speaks the same text again', g.evaluate('said.length') == 2); g.evaluate('end()'); g.wait_for_timeout(400); ok('button goes back when it ends', 'Speak' in label())
    g.click('#text'); g.wait_for_timeout(50); g.keyboard.type('New'); ok('typing starts a new text', value() == 'New'); g.click('#repeat'); ok('repeat covers a draft without losing it', g.inner_text('#saying') == 'I want tea' and value() == 'New'); g.evaluate('end()'); ok('and the draft comes back', not g.is_visible('#saying') and value() == 'New')
    g.fill('#text', ''); g.click('.phrase >> nth=0'); ok('a tapped phrase shows', value() == g.evaluate('recent[0]')); g.reload(); g.wait_for_timeout(300); ok('and is not kept as a draft', value() == '')

    # Voices of Google on Android have codes. The list says who speaks and which ones need the internet
    PHONE = "(()=>{const v=(voiceURI,localService=true)=>({voiceURI,localService,lang:voiceURI.slice(0,5),name:'x '+voiceURI}),all=['pt-BR-language','pt-br-x-afs-local','pt-br-x-ptd-local','pt-br-x-pte-local','pt-br-x-zzz-local','pt-pt-x-jmn-local'].map(x=>v(x)).concat(v('pt-br-x-ptd-network',false),v('pt-br-x-pte-network',false),{...v('other'),lang:'pt-BR'});window.tried=[];const s={speaking:false,pending:false,getVoices:()=>all,cancel(){},speak(u){tried.push(u.voice?.voiceURI);setTimeout(()=>u.voice?.localService===false?u.onerror({error:'network'}):u.onend?.(),50)}};Object.defineProperty(window,'speechSynthesis',{value:s});Object.defineProperty(window,'SpeechSynthesisUtterance',{value:class{constructor(text){this.text=text}}})})()"
    g = new('pt-BR', script=PHONE); names = g.evaluate("[...$('deviceVoice').options].map(o=>o.text)")
    ok('voices have names', names == ['Padrão do aparelho – Brasil', 'Feminina 1 – Brasil', 'Masculina 1 – Brasil', 'Feminina 2 – Brasil', 'Voz 1 – Brasil', 'Masculina 1 – Brasil (usa internet)', 'Feminina 2 – Brasil (usa internet)', 'x other', 'Masculina 1 – Portugal'], names)
    g.evaluate("$('deviceVoice').value='pt-br-x-pte-network';say('Oi. '.repeat(100))"); g.wait_for_timeout(600); ok('without internet, a voice of the phone speaks', g.evaluate("tried.includes('pt-br-x-pte-network')&&tried.at(-1)==='pt-br-x-pte-local'&&now.phase===''&&!$('notice').textContent"), g.evaluate("JSON.stringify([tried,now.phase,$('notice').textContent])"))

    # The Android app says when there is a new version, but never among the phrases or while it rings
    PHONE_APP = "window.asked=[];window.SpeakStillAndroid=new Proxy({},{get:(_,k)=>(...a)=>{asked.push(k);return k==='voices'?'[]':k==='ringing'?false:undefined}})"
    g = new('pt-BR', script=PHONE_APP); ok('app: asks for the version once when it opens', g.evaluate("asked.filter(x=>x==='latest').length") == 1)
    g.evaluate("onNative('version',VERSION);openTab('settings')"); ok('app: quiet when it is up to date', not g.is_visible('#update')); g.evaluate("onNative('version','1.0.0')"); ok('app: and with an older one', not g.is_visible('#update'))
    for odd in ('', '<b>9.9.9</b>', '9.9'): g.evaluate("x=>onNative('version',x)", odd)
    ok('app: and with a strange answer', not g.is_visible('#update')); g.evaluate("onNative('version','1.0.100')"); ok('app: new version', g.is_visible('#update') and 'Baixar' in g.inner_text('#updateNow') and 'abra o arquivo' in g.inner_text('#updateText'), g.inner_text('#update'))
    g.evaluate("openTab('phrases')"); ok('app: not among the phrases', not g.is_visible('#update')); g.evaluate("openTab('history')"); g.click('#call'); ok('app: not while it rings', not g.is_visible('#update')); g.wait_for_timeout(1100); g.click('#call'); ok('app: and it comes back', g.is_visible('#update'))
    g.reload(); g.wait_for_timeout(300); g.evaluate("openTab('settings')"); ok('app: the same day it does not ask again, but remembers', g.is_visible('#update') and g.evaluate("asked.filter(x=>x==='latest').length") == 0)
    g.evaluate("save('askedVersion',Date.now()-9e7)"); g.reload(); g.wait_for_timeout(300); ok('app: the next day it asks', g.evaluate("asked.filter(x=>x==='latest').length") == 1)
    with g.expect_request('**/android/speakstill.apk') as r: g.evaluate("openTab('settings')"); g.route('**/*.apk', lambda x: x.abort()); g.click('#updateNow')
    ok('app: the button downloads from the project', r.value.url == 'https://github.com/speakstill/speakstill/releases/download/android/speakstill.apk'); contacted.discard('github.com')

    # The app is suggested only to who can install it
    apps = "[...document.querySelectorAll('.androidApp')].map(x=>x.hidden).join()"; g = new(user_agent=IPHONE); ok('no Android app on iPhone', g.evaluate(apps) == 'true,true'); g = new(); ok('nor on a computer', g.evaluate(apps) == 'true,true')
    ANDROID = 'Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36'
    for l in ('pt-BR', 'de-DE', 'ru-RU'):
        g = new(l, w=320, user_agent=ANDROID); g.evaluate("openTab('settings');openSub('voice')"); ok('Android: suggests the app with the voices ' + l, g.is_visible('#sub-voice .androidApp a') and g.get_attribute('#sub-voice .androidApp a', 'href').endswith('/android/speakstill.apk') and g.evaluate('document.documentElement.scrollWidth<=innerWidth') and g.evaluate("document.querySelector('#sub-voice .androidApp a').getBoundingClientRect().height>=50"))
    g.evaluate("closeSub();openSub('call')"); ok('and with the alert', g.is_visible('#sub-call .androidApp a'))

    # Language button
    g = new(); y = "$('langNow').getBoundingClientRect().top<$('phrases').getBoundingClientRect().top"; ok('language on top on the first visit', g.evaluate(y)); g.click('#langNow'); ok('each language with its own name', g.locator('#langList button').all_inner_texts() == g.locator('#lang option').all_inner_texts() == ['Bahasa Indonesia', 'Deutsch', 'English', 'Español', 'Français', 'Português', 'Русский', '简体中文'], g.locator('#langList button').all_inner_texts())
    g.click('#langList button:has-text("Português")'); ok('changes the language', g.evaluate('lang') == 'pt' and 'Falar' in g.inner_text('#speak')); ok('and goes to the end at once, without moving the page', not g.evaluate(y) and g.evaluate("$('view').lastElementChild.id==='langRow'&&scrollY===0")); g.reload(); g.wait_for_timeout(300); ok('then it goes to the end', g.evaluate('lang') == 'pt' and not g.evaluate(y)); g.evaluate("$('lock').click()"); ok('hidden when locked', not g.is_visible('#langNow'))

    # History: one sentence can be deleted alone
    g = new(script=TALK); g.evaluate("for(const x of ['One','Private','Three']){say(x);remember(x)};hush();keepSaid('Private')"); g.click('nav [data-tab=history]'); ok('actions are folded', g.locator('.actions').count() == 0)
    g.click('.item:has-text("Private") .more'); ok('actions have names', g.locator('.actions button').all_inner_texts() == ['✎ Change text', '➤ Send', '＋ Save as a phrase', '✕ Delete'], g.locator('.actions button').all_inner_texts())
    g.click('.actions .danger'); ok('deletes only that one, everywhere', g.evaluate("recent.join()==='Three,One'&&!JSON.stringify({...localStorage}).includes('Private')&&!$('text').value") and 'Private' not in g.inner_text('body')); g.click('#undo'); ok('and it can come back', g.evaluate("recent.join()") == 'Three,Private,One')

    # Languages do not mix: neither the history nor the recordings
    g.evaluate("putRecording(phrases.find(p=>p.k==='no').id,'No',new Blob(['en'],{type:'audio/wav'})).then(readRecordings).then(()=>setLang('es'))"); g.wait_for_timeout(200)
    ok('each language has its own history', g.evaluate("recent.length===0&&!$('otherLangs').hidden") and g.is_disabled('#clearHistory') is False); ok('a recording is not used in another language', g.evaluate("phrases.every(p=>!p.k||p.text===I18N.es.phraseSet[p.k])&&!phraseWithRecording('No')"))
    g.evaluate("tidy().then(()=>{remember('Hola');return makeCopy(true)}).then(([f])=>f.text()).then(x=>{window.copy=x})"); g.wait_for_timeout(400); ok('the recording kept aside does not become a phrase', g.evaluate('phrases.length') == PHRASES)
    g.evaluate("setLang('en')"); ok('and both come back', g.evaluate("recent.join()==='Three,Private,One'&&!!phraseWithRecording('No')"))
    n = new('es-MX'); restore(n, json.loads(g.evaluate('copy'))); ok('a copy keeps the languages apart', n.evaluate("recent.join()==='Hola'&&!phraseWithRecording('No')")); n.evaluate("setLang('en')"); ok('and restores the recording of the other language', n.evaluate("recent.join()==='Three,Private,One'&&!!phraseWithRecording('No')"))

    # A translation without review says so
    g = new('fr-FR'); ok('unreviewed notice', g.is_visible('#langNote') and g.evaluate("openTab('settings');$('langSmall').offsetWidth>0")); g.evaluate("setLang('pt')"); ok('and not in a reviewed one', g.evaluate("$('langNote').hidden&&$('langSmall').hidden"))

    # A corrected ready-made phrase reaches who already had the first text; a phrase of the person stays
    g = new('zh-CN'); g.evaluate("phrases.find(p=>p.k==='choking').text='我噎住了';phrases.push({id:'mine',text:'我噎住了',tag:'talk'});save('phrases',phrases)"); g.reload(); g.wait_for_timeout(500)
    ok('a corrected phrase is updated', g.evaluate("phrases.find(p=>p.k==='choking').text===I18N.zh.phraseSet.choking&&phrases.find(p=>p.id==='mine').text==='我噎住了'"))

    # Settings: a short menu with pages
    g = new(user_agent='Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/130 Mobile Safari/537.36'); g.click('nav [data-tab=settings]'); ok('installing comes first', g.evaluate("$('install').getBoundingClientRect().top<document.querySelector('[data-sub=guide]').getBoundingClientRect().top")); g.click('#install'); ok('and shows the steps', g.locator('#installSteps li').count() == 3 and g.is_visible('#installSteps'))
    g.click('#subBack'); g.wait_for_timeout(100)
    for x in ('guide', 'voice', 'words', 'call', 'backup', 'privacy', 'contact'): g.click(f'[data-sub={x}]'); ok('page ' + x, g.is_visible('#sub-' + x) and not g.is_visible('#menu') and bool(g.inner_text('#subTitle'))); g.go_back(); g.wait_for_timeout(80); ok('and back', g.is_visible('#menu'))
    g.click('[data-sub=voice]'); g.click('nav [data-tab=phrases]'); g.wait_for_timeout(80); g.click('nav [data-tab=settings]'); ok('the tab opens at the menu', g.is_visible('#menu') and not g.is_visible('#sub-voice'))
    for w in (320, 360, 820):
        for size in ('', 'xlarge'):
            g.set_viewport_size({'width': w, 'height': 780}); g.evaluate(f"document.documentElement.dataset.size='{size}'"); ok(f'settings fit {w} {size}', g.evaluate("document.documentElement.scrollWidth<=innerWidth&&[...document.querySelectorAll('.line')].every(b=>b.scrollWidth<=b.clientWidth+1)"))

    # Ready-made phrases that come in a new version
    old = "if(!localStorage.ss_tags){localStorage.ss_tags=0;localStorage.ss_phrases=JSON.stringify([%s].map((k,i)=>({id:'p'+i,text:{%s}[k],tag:k==='love'?'talk':['help','pain','breath'].includes(k)?'urgent':['yes','no','wait','thanks','please'].includes(k)?'answers':'needs',k})))}"
    first = new().evaluate("FIRST_STARTERS.map(k=>[k,I18N.en.phraseSet[k]])"); keys, texts = ','.join(json.dumps(k) for k, _ in first), ','.join(f'{json.dumps(k)}:{json.dumps(t)}' for k, t in first)
    n = new(script=old % (keys, texts)); ok('new phrases arrive by themselves for who never edited', n.evaluate('phrases.length') == PHRASES and n.is_visible('#undo')); n.click('#undo'); ok('and can be undone', n.evaluate('phrases.length') == len(first))
    n.reload(); n.wait_for_timeout(300); ok('and do not come back', n.evaluate('phrases.length') == len(first) and not n.is_visible('#offer'))
    n = new(script=old % (keys, texts.replace('"Yes"', '"Yep"'))); ok('who edited is asked first', n.evaluate('phrases.length') == len(first) and n.is_visible('#offer')); n.click('#offerYes'); ok('and adds them with a tap', n.evaluate("phrases.length") == PHRASES and not n.is_visible('#offer') and n.evaluate("phrases[%d].text" % [k for k, _ in first].index('yes')) == 'Yep')

    # iPhone
    n = new(script=INSTALLED, user_agent=IPHONE); ok('iPhone: starts with a normal voice', n.evaluate("$('deviceVoice').selectedOptions[0].text") == 'Samantha')
    n.evaluate("save('source','eleven');save('apiKey','sk_test');save('extVoice','v')"); n.reload(); n.wait_for_timeout(300); n.context.route('https://api.elevenlabs.io/**', lambda r: r.abort())
    n.fill('#text', 'I am here'); n.click('#speak'); n.wait_for_timeout(600); ok('iPhone: speaks when ElevenLabs fails', n.evaluate("heard.join()") == 'I am here', n.evaluate('heard'))
    n.evaluate("openTab('settings');openSub('backup')"); ok('iPhone: no download in the installed app', not n.is_visible('#exportCopy') and 'Save to Files' in n.inner_text('#cloudHint')); n.click('#cloudCopy'); n.wait_for_timeout(500)
    ok('iPhone: the copy goes through the share sheet', n.evaluate("shared.length===1&&/^speakstill-.*json$/.test(shared[0])") and not n.is_visible('#keepCopy'))
    n.evaluate("putRecording('r','Hi',new Blob(['1'],{type:'audio/wav'})).then(()=>{phrases.push({id:'r',text:'Hi',tag:''});return readRecordings()}).then(()=>openSend('Hi'))"); n.wait_for_timeout(300); ok('iPhone: audio is only shared', n.is_visible('#share') and not n.is_visible('#download'))
    n.evaluate("Object.defineProperty(navigator,'share',{value:async()=>{throw new Error('x')},configurable:true});0"); n.click('#share'); n.wait_for_timeout(100); ok('iPhone: if sharing fails, saving is offered', n.is_visible('#download'))
    n = new(); n.evaluate("window.a='One, two; three. '.repeat(40)+'x'.repeat(400)+'，好'.repeat(100);0"); ok('long texts lose nothing', n.evaluate("pieces(a).join('')===a&&pieces(a).every(x=>x.length<=180)"))

    # Installing on an iPhone: the steps are the ones the person sees
    old_iphone, facebook = IPHONE, IPHONE.split(' Version')[0] + ' Mobile/15E148 [FBAN/FBIOS]'
    for ua, icons in [(old_iphone, 'share plus check phone'), (IPHONE.replace('Version/18', 'Version/26'), 'dots share plus check phone'), (IPHONE.replace('Version/18', 'Version/27'), 'lines share plus check phone'), (IPHONE.replace('Version/18.0', 'CriOS/140.0'), 'share plus check phone'), (facebook, 'compass')]:
        g = new(user_agent=ua); g.click('#welcomeInstall'); got = g.evaluate("[...document.querySelectorAll('#installSteps use')].map(e=>e.getAttribute('href').slice(3)).join(' ')"); ok('steps: ' + icons, got == icons and g.is_visible('#installSteps') and g.is_visible('#copyAddress') == (ua == facebook), got)

    # Words that the voice says in another way
    g = new('pt-BR', script=TALK); g.evaluate("openTab('settings');openSub('words')")
    for a, b in [('Nissin', 'Níssim'), ('pq', 'porque'), ('dr', 'doutor'), ('dr ana', 'doutora Ana'), ('a+b', 'a mais b')]: g.fill('#wordFrom', a); g.fill('#wordTo', b); g.click('#wordAdd')
    ok('examples explain what it is for', g.inner_text('#wordsExamples').count('→') == 2); ok('words are listed', g.locator('#wordList .word').count() == 5 and not g.input_value('#wordFrom')); g.evaluate("openTab('phrases')")
    g.fill('#text', 'PQ o drama do dr Nissin? pq pq. Dr Ana, a+b'); g.click('#speak')
    ok('the voice says the taught words, and only whole ones', g.evaluate("said.join('')") == 'porque o drama do doutor Níssim? porque porque. doutora Ana, a mais b', g.evaluate('said')); ok('and the screen keeps what was written', g.input_value('#text').startswith('PQ o drama') and g.evaluate('recent[0]').startswith('PQ o drama'))
    ok('the audio is made again only when what it says changes', g.evaluate("cacheKey('Oi')===[load('extVoice',''),modelNow(),'pt','Oi'].join('|')&&cacheKey('pq')!==(saveWords([['pq','por quê']]),cacheKey('pq'))&&cacheKey('pq|x').split('|').slice(3).join('|')==='pq|x'"))
    ok('each language has its own words', g.evaluate("(setLang('zh'),saveWords([['小明','晓明']]),aloud('我是小明吗')==='我是晓明吗'&&aloud('pq')==='pq')")); g.evaluate("setLang('pt')")
    g.evaluate("openTab('settings');openSub('words')"); g.click('#wordList .word button >> nth=1'); ok('a word can be deleted', g.evaluate('wordsNow().length') == 0); g.click('#undo'); ok('and come back', g.evaluate("aloud('pq')") == 'por quê')
    full = json.loads(g.evaluate("makeCopy(true).then(([f])=>f.text())")); part = g.evaluate("makeCopy(false).then(([f])=>f.text())"); ok('words go only in the private copy', full['settings']['words']['pt'] == [['pq', 'por quê']] and 'por quê' not in part)
    n = new('pt-BR'); n.evaluate("saveWords([['PQ','porque']])"); restore(n, full); ok('a copy does not replace what was taught here', n.evaluate("JSON.stringify(load('words'))") == '{"pt":[["PQ","porque"]],"zh":[["小明","晓明"]]}', n.evaluate("JSON.stringify(load('words'))"))
    n = new('pt-BR'); n.evaluate("saveWords([['PQ','porque']])"); restore(n, {'phrases': [], 'everything': True, 'settings': {'words': {'pt': [['x'], ['', 'a'], [1, 2], ['a' * 41, 'b'], ['.*', 'tudo']], '__proto__': [['a', 'b']]}}}); ok('strange words in a copy do no harm', n.evaluate("aloud('abc .* pq')") == 'abc tudo porque')

    # A voice that ElevenLabs retired
    g = new(script=TALK); g.context.route('https://api.elevenlabs.io/**', lambda r: r.fulfill(status=404, headers=HEADERS, json={'detail': {'status': 'voice_not_found', 'message': 'A voice with the voice_id old was not found.'}}) if r.request.method == 'POST' else r.fulfill(headers=HEADERS, json={'voices': [{'voice_id': 'old', 'name': 'Old', 'category': 'premade'}], 'has_more': False}))
    g.evaluate("openTab('settings');openSub('voice')"); g.select_option('#source', 'eleven'); g.fill('#apiKey', 'sk_test'); g.click('#connect'); g.wait_for_timeout(300); ok('who uses a ready-made voice is told that it is ending', g.is_visible('#voiceEnding'))
    g.evaluate("openTab('phrases')"); g.fill('#text', 'Hello'); g.click('#speak'); g.wait_for_timeout(600); ok('the phone speaks when a voice was retired', g.evaluate("said.join('')") == 'Hello' and 'no longer exists' in g.inner_text('#notice'), g.inner_text('#notice'))
    ok('and the voice leaves, even if the list still has it', g.evaluate("!load('extVoices').length&&!externalReady()")); g.evaluate("end();say('Again')"); ok('the next sentence does not fail first', g.evaluate("said.at(-1)") == 'Again' and not g.inner_text('#notice'))
    g = new(); g.evaluate("save('extVoices',[{id:'mine',name:'Me',kind:'cloned',own:true,langs:['en']}]);save('extVoice','mine');save('apiKey','sk_test');drawExternalVoices()"); ok('who has a cloned voice is not worried for nothing', g.evaluate("$('voiceEnding').hidden"))

    # Photos
    g = new(script=TALK); shot = os.path.join(tmp, 'photo.png'); open(shot, 'wb').write(base64.b64decode(g.evaluate("(()=>{const c=document.createElement('canvas');c.width=900;c.height=500;const d=c.getContext('2d');d.fillStyle='red';d.fillRect(0,0,900,500);d.fillStyle='blue';d.fillRect(200,0,500,500);return c.toDataURL().split(',')[1]})()")))
    first = "phrases.find(p=>p.k==='help')"; img = '#phrases .phrase img.photo'
    def add_photo(g, f):
        g.evaluate("setEditing(true);for(const d of document.querySelectorAll('.group'))d.open=true"); g.wait_for_timeout(100)
        with g.expect_file_chooser() as c: g.click('.card:has([id="p-%s"]) .face' % g.evaluate(first + '.id'))
        c.value.set_files(f); g.wait_for_timeout(500)
    n = new('pt-BR', h=430); n.click('#edit')
    with n.expect_file_chooser() as c: n.click('#newPhoto')
    c.value.set_files(shot); n.wait_for_timeout(400); ok('a new phrase shows its photo before it is saved', n.locator('#newPhoto img').count() == 1); n.fill('#newPhrase', 'Meu cachorro'); n.click('#add'); n.wait_for_timeout(300)
    ok('and is saved with it', n.evaluate("!!phrases.at(-1).photo&&phrases.at(-1).text==='Meu cachorro'") and n.locator('#newPhoto img').count() == 0)
    for l in ('pt-BR', 'de-DE', 'ru-RU', 'fr-FR'):
        n = new(l, w=320); n.evaluate("setEditing(true);for(const d of document.querySelectorAll('.group'))d.open=true"); ok('editing fits ' + l, n.evaluate("document.documentElement.scrollWidth<=innerWidth&&[...document.querySelectorAll('.face')].every(b=>b.scrollWidth<=b.clientWidth+1)"))
    add_photo(g, shot); g.evaluate('setEditing(false)'); ok('a photo takes the place of the icon', g.locator(img).count() == 1 and g.evaluate("document.querySelector('%s').naturalWidth" % img) == 320)
    middle = "(()=>{const i=document.querySelector('%s'),c=document.createElement('canvas');c.width=c.height=320;const d=c.getContext('2d');d.drawImage(i,0,0);return [5,160,315].every(x=>{const p=d.getImageData(x,160,1,1).data;return p[2]>200&&p[0]<60})})()" % img
    ok('and it is the middle of the picture', g.evaluate(middle)); g.click(img.replace(' img.photo', ':has(img)')); ok('the button still speaks', g.evaluate("said.join('')") == 'Help me')
    g.reload(); g.wait_for_timeout(600); ok('the photo stays after closing', g.locator(img).count() == 1); g.evaluate("setLang('pt')"); ok('and in another language', g.locator(img).count() == 1); g.evaluate("setLang('en')")
    for cards in ('', 'large', 'xlarge'):
        for w in (320, 390): g.set_viewport_size({'width': w, 'height': 780}); g.evaluate(f"save('cards','{cards}');drawPhrases()"); ok(f'photos fit {cards} {w}', g.evaluate("document.documentElement.scrollWidth<=innerWidth&&[...document.querySelectorAll('.phrase')].every(b=>b.scrollWidth<=b.clientWidth+1)"))
    g.evaluate("save('simple',true);drawPhrases()"); ok('photos in the simple screen', g.locator('#simplePhrases img.photo').count() == 1); g.evaluate("save('simple',false);save('cards','');drawPhrases()")
    copy = json.loads(g.evaluate("makeCopy(true).then(([f])=>f.text())")); ok('the copy has the photo', len(copy['photos']) == 1 and copy['photos'][0]['image'].startswith('data:image/jpeg'))
    n = new(); restore(n, copy); ok('and brings it back', n.locator(img).count() == 1 and n.evaluate(first + "?.photo!==undefined")); n = new(); copy['everything'] = False; restore(n, copy); ok('a copy from someone else does not put photos on phrases that were here', n.locator(img).count() == 0)
    copy['everything'] = True; copy['photos'][0]['image'] = 'data:image/svg+xml;base64,' + base64.b64encode(b'<svg xmlns="http://www.w3.org/2000/svg"><script>window.hacked=1</script></svg>').decode(); n = new(); restore(n, copy); ok('only real pictures come in a copy', n.locator(img).count() == 0 and n.evaluate("!window.hacked&&phrases.length>0"))
    broken = os.path.join(tmp, 'broken.jpg'); open(broken, 'wb').write(b'not a picture'); n = new(); add_photo(n, broken); ok('a broken picture is explained', 'could not be opened' in n.inner_text('#notice') and not n.evaluate(first + '.photo'))
    g.evaluate("setEditing(true);for(const d of document.querySelectorAll('.group'))d.open=true"); g.click('button:has-text("Remove photo")'); ok('a photo can be removed', not g.evaluate(first + '.photo')); g.click('#undo'); ok('and come back', bool(g.evaluate(first + '.photo')))
    g.click('button:has-text("Remove photo")'); g.reload(); g.wait_for_timeout(600); ok('a removed photo is erased from the device', g.evaluate("photoStore('readonly',s=>done(s.count()))") == 0)
    add_photo(g, shot); g.evaluate("setEditing(false);openTab('settings');openSub('privacy')"); g.click('#wipe'); g.wait_for_timeout(1100); g.click('#wipe'); g.wait_for_timeout(800); ok('erasing everything erases the photos', g.evaluate("photoStore('readonly',s=>done(s.count()))") == 0 and g.locator(img).count() == 0)

    # First visit
    g = new(); ok('explains itself on the first visit', g.is_visible('#welcome') and not g.is_visible('#welcomeInstall')); g.click('#gotIt'); g.reload(); g.wait_for_timeout(300); ok('and only once', not g.is_visible('#welcome'))
    g.evaluate("say('Hi');remember('Hi')")

    # Copies: the date, the notice and the cloud
    ok('says there is no copy', g.evaluate("$('copyNow').textContent==='Never'") and not g.is_visible('#remind'))
    g.evaluate("for(const x of ['a1','b2','c3','d4','e5'])addPhrase(x,'talk')"); ok('asks for a copy when there is a lot to lose', g.is_visible('#remind')); g.click('#remindNo'); ok('and waits when told so', not g.is_visible('#remind')); g.evaluate("save('copyLater',0);drawOffer()"); g.click('#remindYes'); ok('the notice opens the copy', g.is_visible('#exportCopy'))
    with g.expect_download(): g.click('#exportCopy')
    g.wait_for_timeout(200); ok('the date appears', g.evaluate("$('copyNow').textContent==='today'&&/today/.test($('copyWhen').textContent)&&$('remind').hidden")); ok('on a computer there is only one button', not g.is_visible('#cloudCopy') and g.inner_text('#exportCopy') == 'Save a copy')
    g.evaluate("save('lastCopy',{...load('lastCopy'),when:Date.now()-40*864e5});drawCopy();drawOffer()"); ok('old, but nothing new to lose', g.evaluate("$('copyNow').textContent==='40 days ago'&&$('remind').hidden"))
    # As in Chrome on Android: canShare says yes to everything, and only the sending refuses what is not in its list
    ANDROID = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/130 Mobile Safari/537.36'
    CHROME = "window.shared=[];window.broken=false;Object.defineProperty(navigator,'canShare',{value:()=>true});Object.defineProperty(navigator,'share',{value:async d=>{const f=d.files[0];if(broken||!/\\.txt$/.test(f.name)||f.type!=='text/plain')throw new DOMException('Permission denied','NotAllowedError');shared.push(f)}})"
    n = new(user_agent=ANDROID, script=CHROME); n.evaluate("openTab('settings');openSub('backup')"); ok('Android: cloud or phone, from the start', n.is_visible('#cloudCopy') and n.inner_text('#exportCopy') == '📱 Save on this phone' and 'Drive' in n.inner_text('#cloudHint'))
    with n.expect_download(): n.click('#exportCopy')
    n.wait_for_timeout(300); ok('Android: warns that the copy is only on the phone', n.evaluate("load('lastCopy').here")); n.click('#cloudCopy'); n.wait_for_timeout(400); ok('Android: one tap to the cloud', n.evaluate("shared.length===1&&/^speakstill-.*txt$/.test(shared[0].name)&&!load('lastCopy').here") and not n.is_visible('#keepCopy'), n.inner_text('#copyStatus'))
    with n.expect_download(): n.click('#exportCopy')
    n.wait_for_timeout(300); ok('a copy here does not undo the one in the cloud', n.evaluate("!load('lastCopy').here"))
    n.evaluate("Object.defineProperty(navigator,'userActivation',{value:{isActive:false},configurable:true});0"); n.click('#cloudCopy'); n.wait_for_timeout(400); ok('a slow copy asks for one more tap', n.is_visible('#keepCopy') and n.evaluate('shared.length') == 1); n.click('#keepCopy'); n.wait_for_timeout(200); ok('and then it goes', n.evaluate('shared.length') == 2 and not n.is_visible('#keepCopy'))
    n.evaluate("broken=true;save('lastCopy',null)"); n.click('#cloudCopy'); n.wait_for_timeout(400); n.click('#keepCopy'); n.wait_for_timeout(200); ok('if the phone refuses, it says what to do and marks nothing', 'could not be sent' in n.inner_text('#copyStatus') and n.evaluate("load('lastCopy',null)===null"))
    text = n.evaluate('shared[0].text()'); f = os.path.join(tmp, 'copy.txt'); open(f, 'w').write(text); g = new(); g.set_input_files('#copyFile', f); g.wait_for_timeout(700); ok('and the .txt can be restored', 'Copy restored' in g.evaluate("$('copyStatus').textContent"))

    # Sizes: every choice shows an example in its real size, and choosing changes the phrases
    g = new(); g.click('nav [data-tab=settings]'); g.click('[data-sub=sizes]'); real = lambda q: g.evaluate("q=>{const r=document.querySelector(q).getBoundingClientRect();return [Math.round(r.width),Math.round(r.height)]}", q)
    ok('sizes: four choices with examples', g.locator('#cardSizes .option').count() == 4 and g.locator('#cardSizes .sample .phrase').count() == 9 and g.is_checked('#cardSizes input[value=""]'))
    for v in ('large', 'xlarge'):
        example = real(f'#cardSizes .option:has(input[value={v}]) .phrase'); g.check(f'#cardSizes input[value={v}]'); g.click('nav [data-tab=phrases]'); g.wait_for_timeout(150); ok('the example has the real size: ' + v, real('#phrases .phrase') == example, [real('#phrases .phrase'), example]); ok('sizes fit ' + v, g.evaluate('document.documentElement.scrollWidth<=innerWidth')); g.click('nav [data-tab=settings]'); ok('the menu tells the size ' + v, g.inner_text('#sizeNow') == {'large': 'Large', 'xlarge': 'Very large'}[v]); g.click('[data-sub=sizes]')
    g.check('#cardSizes input[value=simple]'); g.check('#textSizes input[value=large]'); ok('simple screen and letters from the same page', g.evaluate("load('simple')===true&&document.documentElement.dataset.size==='large'&&document.activeElement.value==='large'")); g.reload(); g.wait_for_timeout(300); ok('sizes stay', g.is_visible('#simpleView') and g.evaluate("getComputedStyle(document.documentElement).fontSize") == '21px')
    g.evaluate("save('simple',false);drawPhrases()"); ok('and leaving the simple screen returns to the chosen size', g.evaluate("$('phrases').className") == 'grid xlarge')
    for code in ('de', 'ru', 'pt'):
        for w in (320, 390):
            for size in ('', 'xlarge'):
                g.set_viewport_size({'width': w, 'height': 780}); g.evaluate(f"lang='{code}';save('lang',lang);save('cards','large');setLook('size','{size}');renderAll();openTab('settings');openSub('sizes')"); ok(f'sizes page fits {code} {w} {size}', g.evaluate("document.documentElement.scrollWidth<=innerWidth&&![...document.querySelectorAll('.phrase')].some(e=>e.scrollWidth>e.clientWidth+1)")); g.evaluate("closeSub();openTab('phrases')"); ok(f'large buttons fit {code} {w} {size}', g.evaluate("document.documentElement.scrollWidth<=innerWidth&&![...document.querySelectorAll('.phrase')].some(e=>e.scrollWidth>e.clientWidth+1)"))

    # Two fingers do not zoom, but one still scrolls. Without the lock the same two fingers must zoom, or this test would prove nothing.
    # The second case is Safari, which ignores what the page asks in the viewport
    LOOSE = "document.querySelector('meta[name=viewport]').content='width=device-width, initial-scale=1'"
    for name, change, zooms in [('locked', '0', False), ('locked as in Safari', LOOSE, False), ('without the lock', LOOSE + ";document.documentElement.style.touchAction='auto'", True)]:
        c = browser.new_context(viewport={'width': 390, 'height': 700}, is_mobile=True, has_touch=True, device_scale_factor=2, service_workers='block'); g = c.new_page(); g.goto(URL); g.wait_for_timeout(300); g.evaluate(change); s = c.new_cdp_session(g)
        for fingers in ([[(190, 600 - i * 20)] for i in range(16)], [[(180 - i * 8, 500), (210 + i * 8, 500)] for i in range(16)]):
            for i, points in enumerate(fingers): s.send('Input.dispatchTouchEvent', {'type': 'touchMove' if i else 'touchStart', 'touchPoints': [{'x': x, 'y': y, 'id': n} for n, (x, y) in enumerate(points)]}); g.wait_for_timeout(20)
            s.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []}); g.wait_for_timeout(400)
            if len(fingers[0]) == 1: ok('one finger scrolls: ' + name, g.evaluate('scrollY') > 100)
        ok('two fingers, zoom ' + name, (g.evaluate('visualViewport.scale') > 1.5) == zooms, g.evaluate('visualViewport.scale'))

    g = new(); number = re.search(r"speakstill-app-(\d+\.\d+\.\d+)'", open(os.path.join(ROOT, 'sw.js'), encoding='utf8').read())
    g.click('nav [data-tab=settings]'); ok('the settings show the version, the same as in sw.js and in the list of changes', number and g.inner_text('#version') == 'SpeakStill ' + number[1] and f'## {number[1]}' in open(os.path.join(ROOT, 'CHANGELOG.md'), encoding='utf8').read())

    g = new('ru-RU'); g.evaluate("phrases.find(p=>p.k==='choking').text='Я задыхаюсь';phrases.find(p=>p.k==='usesApp').text='Я говорю с помощью этого приложения. Дайте мне время напечатать.';save('phrases',phrases)"); g.reload(); g.wait_for_timeout(500); ok('a correction in Russian arrives in Russian', g.evaluate("phrases.find(p=>p.k==='choking').text===I18N.ru.phraseSet.choking&&phrases.find(p=>p.k==='usesApp').text===I18N.ru.phraseSet.usesApp&&I18N.ru.review===true"))

    # Indonesian was reviewed: the phrases arrive for who already had the old ones, never over a text of the person
    OLD = {'please': 'Tolong, ya', 'suction': 'Tolong sedot lendir saya', 'again': 'Bisa diulang?', 'usesApp': 'Saya berbicara dengan aplikasi ini. Beri saya waktu untuk mengetik.'}
    g = new('id-ID')
    g.evaluate("o=>{for(const p of phrases)if(o[p.k])p.text=o[p.k];phrases.find(p=>p.k==='thirsty').text='Air, tolong';save('phrases',phrases)}", OLD); g.reload(); g.wait_for_timeout(500)
    ok('corrections in Indonesian arrive', g.evaluate("k=>k.every(x=>phrases.find(p=>p.k===x).text===I18N.id.phraseSet[x])&&phrases.find(p=>p.k==='thirsty').text==='Air, tolong'", list(OLD))); ok('no notice in Indonesian', g.evaluate("$('langNote').hidden"))

    # Two tabs: what one saves must not disappear when the other one saves (#35)
    A = new('pt-BR'); B = A.context.new_page(); B.on('pageerror', lambda e: errors.append(str(e))); B.goto(URL); B.wait_for_timeout(400)
    add = "x=>{$('newPhrase').value=x;$('add').click()}"; has = "l=>l.every(x=>phrases.some(p=>p.text===x))"; stored = "l=>l.every(x=>load('phrases',[]).some(p=>p.text===x))"
    for g in (A, B): g.click('#edit')
    first = B.evaluate("phrases[0].id"); B.evaluate("id=>{const d=$('p-'+id).closest('details');d.open=true;$('p-'+id).focus()}", first); B.wait_for_timeout(100)
    A.evaluate(add, 'Da aba A'); B.wait_for_timeout(300); ok('two tabs: the other one sees the new phrase', B.evaluate(has, ['Da aba A'])); ok('two tabs: who is typing keeps the place', B.evaluate("document.activeElement.id") == 'p-' + first)
    B.evaluate(add, 'Da aba B'); A.wait_for_timeout(300); ok('two tabs: both phrases stay', A.evaluate(stored, ['Da aba A', 'Da aba B']) and A.evaluate(has, ['Da aba A', 'Da aba B']))
    A.evaluate("phrases.find(p=>p.text==='Da aba B').text='Mudada em A';savePhrases();remember('Dita em A')"); B.wait_for_timeout(300); B.evaluate("remember('Dita em B')"); A.wait_for_timeout(300)
    ok('two tabs: changes and history too', B.evaluate(has, ['Mudada em A']) and A.evaluate("['Dita em A','Dita em B'].every(x=>load('recent',[]).includes(x)&&recent.includes(x))"))
    A.evaluate("setLang('es')"); B.wait_for_timeout(300); ok('two tabs: the language', B.evaluate("lang==='es'&&phrases.some(p=>p.text===I18N.es.phraseSet.help)&&phrases.some(p=>p.text==='Mudada em A')"))
    # A tab that the phone had frozen gets no message. It looks again when it comes back, before any change
    B.evaluate("window.addEventListener('storage',e=>e.stopImmediatePropagation(),true)"); frozen = A.context.new_page(); frozen.add_init_script("window.addEventListener('storage',e=>e.stopImmediatePropagation(),true)"); frozen.goto(URL); frozen.wait_for_timeout(400)
    A.evaluate(add, 'Com a outra parada'); frozen.wait_for_timeout(200); ok('frozen tab: did not know', not frozen.evaluate(has, ['Com a outra parada'])); frozen.evaluate("document.dispatchEvent(new Event('visibilitychange'))"); ok('frozen tab: looks when it comes back', frozen.evaluate(has, ['Com a outra parada']))
    # When the phone refuses to save, what is only in the memory is not thrown away
    frozen.evaluate("Storage.prototype.setItem=()=>{throw new Error('full')};0"); frozen.evaluate(add, 'So na memoria'); frozen.evaluate("document.dispatchEvent(new Event('visibilitychange'))"); ok('what could not be saved stays on the screen', frozen.evaluate(has, ['So na memoria'])); frozen.close()
    # What was erased must not come back from another tab
    B.close(); B = A.context.new_page(); B.goto(URL); B.wait_for_timeout(400); A.evaluate("for(const k of Object.keys(localStorage))if(k.startsWith('ss_'))localStorage.removeItem(k);location.reload()"); B.wait_for_timeout(1200)
    ok('two tabs: erased in both', B.evaluate("!phrases.some(p=>['Da aba A','Mudada em A'].includes(p.text))&&!recent.length&&phrases.length>20") and B.evaluate("!/Da aba A|Mudada em A|Dita em/.test(JSON.stringify(localStorage))"))

    # Emergency contact: the buttons appear only while it rings
    g = new(); g.click('#call'); ok('no contact, no buttons', not g.is_visible('#helper')); g.wait_for_timeout(1100); g.click('#call'); g.click('nav [data-tab=settings]'); g.click('[data-sub=call]'); g.fill('#helperName', 'Ana <b>'); g.fill('#helperPhone', '+55 (15) 99999-0000'); ok('nothing before it rings', not g.is_visible('#helper'))
    g.click('nav [data-tab=phrases]'); g.click('#call'); ok('call and write while it rings', g.is_visible('#callHelper') and g.get_attribute('#callHelper', 'href') == 'tel:+5515999990000' and g.get_attribute('#writeHelper', 'href').startswith('sms:+5515999990000?body=I%20need%20help') and g.inner_text('#callHelper') == '📞 Call Ana <b>')
    for w in (320, 390): g.set_viewport_size({'width': w, 'height': 700}); ok(f'emergency buttons fit {w}', g.evaluate('document.documentElement.scrollWidth<=innerWidth') and g.evaluate("$('callHelper').getBoundingClientRect().height>=60"))
    # The siren is quiet during the phone call and comes back with the person. Without a call, leaving the app never silences it
    g.evaluate("addEventListener('click',e=>{if(e.target.id==='callHelper')e.preventDefault()});window.hide=x=>{Object.defineProperty(document,'hidden',{value:x,configurable:true});document.dispatchEvent(new Event('visibilitychange'))}")
    g.wait_for_timeout(300); g.evaluate('hide(true)'); g.wait_for_timeout(200); ok('leaving the app does not silence it', not g.evaluate('siren.paused')); g.evaluate('hide(false)')
    g.click('#callHelper'); ok('rings until the call opens', not g.evaluate('siren.paused')); g.evaluate('hide(true)'); g.wait_for_timeout(2800); ok('quiet during the call', g.evaluate('siren.paused&&!!ringing'))
    g.evaluate('hide(false)'); g.wait_for_timeout(300); ok('rings again after the call', not g.evaluate('siren.paused'))
    g.click('#callHelper'); g.evaluate('ringing.called-=60000;hide(true)'); g.wait_for_timeout(200); ok('a call given up does not silence it later', not g.evaluate('siren.paused')); g.evaluate('hide(false)')
    g.click('nav [data-tab=settings]'); ok('also in the settings', g.is_visible('#callHelper')); g.wait_for_timeout(1100); g.click('#call'); ok('and they leave when it stops', not g.is_visible('#helper'))
    g.evaluate("save('helper',{name:'',phone:'192'});drawHelper()"); g.click('#call'); ok('emergency numbers: only the call', g.is_visible('#callHelper') and not g.is_visible('#writeHelper') and g.inner_text('#callHelper') == '📞 Call 192')
    parts = g.evaluate("Promise.all([makeCopy(true),makeCopy(false)]).then(x=>Promise.all(x.map(y=>y[0].text())))"); ok('the contact goes only in the full copy', '"phone":"192"' in parts[0] and '"helper"' not in parts[1] and '"phone"' not in parts[1])
    f = os.path.join(tmp, 'helper.json'); open(f, 'w').write(parts[0]); g = new(); g.set_input_files('#copyFile', f); g.wait_for_timeout(700); ok('and comes back with it', g.evaluate("$('helperPhone').value") == '192')
    n = new(user_agent=IPHONE); n.evaluate("save('helper',{name:'Ana',phone:'15999990000'});drawHelper()"); n.click('#call'); ok('iPhone: the message uses its own form', n.get_attribute('#writeHelper', 'href').startswith('sms:15999990000&body='))

    # What was saved in Safari may be deleted, so whoever has something to lose is told
    KEEP = "Object.defineProperty(navigator,'storage',{value:{persisted:async()=>false,persist:async()=>{window.asked=(window.asked||0)+1;return window.name==='yes'}}})"
    n = new(user_agent=IPHONE, script=KEEP); n.click('#gotIt'); ok('iPhone: nothing to lose, no warning', not n.is_visible('#risk') and not n.evaluate('window.asked')); n.evaluate("addPhrase('Mine','talk');welcomed=1"); n.reload(); n.wait_for_timeout(400); ok('iPhone: warns that it may be deleted', n.is_visible('#risk') and n.evaluate('asked') == 1); n.click('#riskYes'); ok('and shows how to install', n.is_visible('#installSteps')); n.reload(); n.wait_for_timeout(400); n.click('#riskNo'); ok('and waits when told so', not n.is_visible('#risk'))
    n.evaluate("save('riskLater',0);window.name='yes'"); n.reload(); n.wait_for_timeout(400); ok('no warning if the phone agreed to keep it', not n.is_visible('#risk'))
    n = new(user_agent=IPHONE, script=KEEP + ";Object.defineProperty(navigator,'standalone',{value:true})"); n.evaluate("save('welcomed',true);addPhrase('Mine','talk')"); n.reload(); n.wait_for_timeout(400); ok('no warning in the installed app', not n.is_visible('#risk'))

    g = new('zh-CN'); g.evaluate("phrases.find(p=>p.k==='please').text='麻烦您了';save('phrases',phrases)"); g.reload(); g.wait_for_timeout(500); ok('the second correction of a phrase also arrives', g.evaluate("phrases.find(p=>p.k==='please').text") == '麻烦了')

    # Copies made to do harm: nothing runs, nothing leaves the page, and the app still opens and speaks
    X = '<img src=x onerror="window.PWN=1"><script>window.PWN=1</script>'
    harmful = {
        'code': {'everything': True, 'phrases': [{'id': X, 'text': X, 'tag': X}], 'tags': [{'id': X, 'name': X, 'emoji': X, 'color': X}], 'recordings': [{'id': X, 'text': X, 'audio': 'data:text/html;base64,PHNjcmlwdD4='}], 'history': {'recent': [X], 'lastText': X, 'draft': X, 'lang': X}, 'settings': {'helper': {'name': X, 'phone': 'javascript:alert(1)'}, 'theme': X, 'size': X, 'lang': X}},
        'prototype': json.loads('{"phrases":[{"id":"__proto__","text":"p","k":"__proto__","ids":{"__proto__":"x"}}],"tags":[{"id":"__proto__","name":"t"}],"settings":{"__proto__":{"PWN":1},"lang":"__proto__"},"history":{"lang":"__proto__","other":{"__proto__":["x"]}}}'),
        'wrong types': {'phrases': [None, 1, [], {'text': {}}, {'text': 'ok', 'id': ['a'], 'tag': {}}], 'tags': [None, 1, {'id': 1}], 'recordings': [None, {'text': 'a', 'audio': 7}], 'settings': [1], 'history': 5, 'trashed': {}},
        'key': {'everything': True, 'phrases': [], 'eleven': {'apiKey': 'sk_' + 'a' * 40, 'source': 'eleven'}, 'settings': {'apiKey': 'sk_' + 'b' * 40, 'source': 'eleven'}},
        'huge text': {'everything': True, 'phrases': [{'id': 'g', 'text': 'A' * 3000000}, {'id': 'h', 'text': 'fine'}], 'tags': [{'id': 'q', 'name': 'B' * 3000000}], 'trashed': [{'id': 'r', 'text': 'C' * 3000000, 'when': 1}], 'history': {'recent': ['D' * 3000000], 'draft': 'E' * 3000000, 'lastText': 'F' * 3000000}},
        'too many': {'phrases': [{'id': str(i), 'text': f'f{i}'} for i in range(100000)]},
        'many': {'phrases': [{'id': str(i), 'text': f'phrase {i}'} for i in range(3000)]}}
    for name, d in harmful.items():
        g = new(); outside = []; g.on('request', lambda r: outside.append(r.url) if not r.url.startswith((URL, 'data:', 'blob:')) else None); f = os.path.join(tmp, 'bad.json'); json.dump({'app': 'speakstill', **d}, open(f, 'w')); g.set_input_files('#copyFile', f); g.wait_for_timeout(1200); g.reload(); g.wait_for_timeout(400); g.fill('#text', 'hello')
        ok('malicious copy: ' + name, not outside and g.evaluate("!window.PWN&&!({}).PWN&&load('apiKey','')===''&&load('source','device')==='device'&&!load('helper',null)&&phrases.length<=3100&&$('text').value==='hello'"), outside)
    f = os.path.join(tmp, 'contact.json'); json.dump({'app': 'speakstill', 'everything': True, 'phrases': [{'id': 'a', 'text': 'Hi'}], 'settings': {'helper': {'name': 'Ana', 'phone': '+55 15 99999-0000'}}}, open(f, 'w')); g = new(); g.set_input_files('#copyFile', f); g.wait_for_timeout(600); ok('a contact that comes in a copy is shown', 'Emergency contact: Ana, +55 15 99999-0000.' in g.evaluate("$('copyStatus').textContent"))

    # What is there for search engines and AIs, most of which do not run JavaScript: the same for them and for people
    c = browser.new_context(java_script_enabled=False, viewport={'width': 320, 'height': 700}); g = c.new_page(); g.goto(URL); ok('without JavaScript the page says what the app is', 'free app for people who lost their speech' in g.inner_text('body') and 'app gratuito' in g.inner_text('body'))
    g = browser.new_context(viewport={'width': 320, 'height': 700}).new_page()
    for page, code in (('about.html', 'en'), ('sobre.html', 'pt-BR')):
        g.goto(URL + page); data = json.loads(g.locator('script[type="application/ld+json"]').text_content())['@graph']
        ok('page ' + page, g.get_attribute('html', 'lang') == code and g.evaluate('document.documentElement.scrollWidth<=innerWidth') and g.locator('h1').count() == 1)
        ok('robots read only what people read: ' + page, [[x['name'], x['acceptedAnswer']['text']] for x in data[1]['mainEntity']] == g.evaluate("[...document.querySelectorAll('h2')].map(h=>[h.textContent,h.nextElementSibling.textContent])") and g.inner_text('.lead') == data[0]['description'])
        ok('links of ' + page, all(os.path.exists(os.path.join(ROOT, x)) for x in g.evaluate("[...document.querySelectorAll('[href]')].map(e=>e.getAttribute('href').replace('https://speakstill.vercel.app/','./')).filter(x=>!x.startsWith('http'))")))
    g = browser.new_context().new_page(); g.goto(URL); g.evaluate('navigator.serviceWorker.ready.then(()=>1)'); g.wait_for_timeout(700); g.reload(); g.goto(URL + 'about.html'); ok('who has the app also opens the pages', g.locator('h2').count() == 9); g.click('.go'); g.wait_for_timeout(300); ok('and goes back to the app', g.is_visible('#speak'))

    # The browser must not translate what is already in the person's language
    for loc, allowed in [('pt-BR', False), ('en-US', False), ('id-ID', False), ('hi-IN', True)]: g = new(loc); ok('translation by the browser: ' + loc, g.evaluate("[document.documentElement.translate,!document.documentElement.classList.contains('notranslate'),!document.querySelector('meta[name=google]')].join()") == ','.join([str(allowed).lower()] * 3))

    # A new version: the notice appears away from the phrases, and one tap updates without losing anything
    site = os.path.join(tmp, 'site'); os.mkdir(site)
    for f in os.listdir(ROOT):
        if os.path.isfile(os.path.join(ROOT, f)) and re.search(r'\.(html|css|js|png|webmanifest)$', f): shutil.copy(os.path.join(ROOT, f), site)
    other = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=site)); threading.Thread(target=other.serve_forever, daemon=True).start()
    g = browser.new_context(locale='en-US', viewport={'width': 360, 'height': 780}).new_page(); g.goto(f'http://localhost:{other.server_port}/'); g.evaluate('navigator.serviceWorker.ready.then(()=>1)'); g.wait_for_timeout(700)
    ok('first visit has no update notice', not g.evaluate('newVersion')); g.reload(); g.wait_for_timeout(500); g.evaluate("addPhrase('Mine','talk')"); g.fill('#text', 'Half written')
    f = os.path.join(site, 'sw.js'); text = open(f, encoding='utf8').read(); open(f, 'w', encoding='utf8').write(re.sub(r"app-[\d.]+", 'app-999.0.0', text)); open(os.path.join(site, 'app.js'), 'a', encoding='utf8').write('\nwindow.fresh = true;\n')
    g.evaluate("lastCheck=0;document.dispatchEvent(new Event('visibilitychange'))"); g.wait_for_timeout(1500); ok('the notice stays out of the phrases', g.evaluate('newVersion&&!window.fresh') and not g.is_visible('#update'))
    g.click('nav [data-tab=history]'); ok('new version: notice in the history', g.is_visible('#update')); g.click('nav [data-tab=settings]'); ok('and in the settings', g.is_visible('#update')); g.click('[data-sub=backup]'); ok('but not inside a subject', not g.is_visible('#update')); g.click('#subBack')
    g.click('#updateNow'); g.wait_for_timeout(1500); ok('one tap updates and keeps everything', g.evaluate("phrases.some(p=>p.text==='Mine')&&$('text').value==='Half written'&&!newVersion")); other.shutdown(); other.server_close()

    c = browser.new_context(); o = c.new_page(); o.goto(URL); o.evaluate('navigator.serviceWorker.ready.then(()=>1)'); o.wait_for_timeout(700); server.shutdown(); server.server_close(); o.reload(); ok('works offline', o.locator('.phrase').count() == PHRASES)
    ok('talks only to itself and ElevenLabs', all(h.startswith('localhost') or h == 'api.elevenlabs.io' for h in contacted), contacted); ok('no errors', not errors, errors); browser.close()
print('failed:', bad); sys.exit(bool(bad))
