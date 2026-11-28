"""Record silent b-roll of Handshake live site following VIDEO_SCRIPT.md, 5 fps frames -> mp4."""
import json, urllib.request, websocket, time, base64, os, subprocess, shutil
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'hs_frames')
shutil.rmtree(OUT, ignore_errors=True); os.makedirs(OUT)
FF = r'C:\Users\Admin\AppData\Local\Programs\Python\Python310\lib\site-packages\imageio_ffmpeg\binaries\ffmpeg-win-x86_64-v9.0.2.exe'
t = json.load(urllib.request.urlopen(urllib.request.Request('http://127.0.0.1:9340/json/new?about:blank', method='PUT')))
ws = websocket.create_connection(t['webSocketDebuggerUrl'], suppress_origin=True, timeout=60); n = [0]
def call(m, **p):
    n[0] += 1; ws.send(json.dumps({'id': n[0], 'method': m, 'params': p}))
    while True:
        r = json.loads(ws.recv())
        if r.get('id') == n[0]: return r
def ev(e): return call('Runtime.evaluate', expression=e, returnByValue=True)['result']['result'].get('value')
fi = [0]; log = []
def hold(sec, label=''):
    end = time.time() + sec
    while time.time() < end:
        t0 = time.time()
        d = call('Page.captureScreenshot', format='jpeg', quality=85)['result']['data']
        open(os.path.join(OUT, f'{fi[0]:05d}.jpg'), 'wb').write(base64.b64decode(d)); fi[0] += 1
        time.sleep(max(0, 0.2 - (time.time() - t0)))
    log.append((label, fi[0]))
def click_text(txt, nth=0):
    return ev(f"""(()=>{{const b=[...document.querySelectorAll('button')].filter(e=>e.offsetParent&&e.innerText.trim()==={json.dumps(txt)});const e=b[{nth}];if(!e)return 'NF';e.scrollIntoView({{behavior:'smooth',block:'center'}});setTimeout(()=>e.click(),700);return 'ok'}})()""")
def scroll_to(sel):
    ev(f"document.querySelector({json.dumps(sel)})?.scrollIntoView({{behavior:'smooth',block:'start'}})")
call('Emulation.setDeviceMetricsOverride', width=1280, height=720, deviceScaleFactor=1, mobile=False)
call('Page.navigate', url='https://tqthinh704.github.io/handshake-agentic-web/'); time.sleep(4)
ev("localStorage.clear();sessionStorage.clear()"); call('Page.reload'); time.sleep(4)
hold(13, 'intro')
print('fu', click_text('Field Units', 0)); hold(4)
ev("(()=>{const h=[...document.querySelectorAll('h2,h3')].find(h=>/Conformance report/.test(h.innerText));h&&h.scrollIntoView({behavior:'smooth',block:'start'})})()"); hold(17, 'verify')
print('save', ev("(()=>{const b=[...document.querySelectorAll('button')].find(b=>/Save to directory/.test(b.innerText));if(!b)return 'NF';b.scrollIntoView({behavior:'smooth',block:'center'});setTimeout(()=>b.click(),600);return 'ok'})()")); hold(3)
ev("document.querySelector('#search').scrollIntoView({behavior:'smooth',block:'center'})"); hold(2)
ev("document.querySelector('#search').focus()")
for ch in 'convert miles to kilometers':
    call('Input.dispatchKeyEvent', type='char', text=ch); hold(0.08)
print('search', click_text('Search directory')); hold(8, 'directory')
print('peer fu', click_text('Field Units', 1)); hold(3)
print('run', click_text('Run peer agent')); hold(4)
print('approve', ev("(()=>{const b=[...document.querySelectorAll('button')].filter(e=>e.offsetParent).find(b=>/^(Run read action|Run action|Approve|Allow)/i.test(b.innerText.trim()));if(!b)return 'NF:'+[...document.querySelectorAll('button')].filter(e=>e.offsetParent).map(b=>b.innerText.trim()).join('|');b.scrollIntoView({behavior:'smooth',block:'center'});setTimeout(()=>b.click(),900);return b.innerText})()")); hold(14, 'peer')
print('peer bk', click_text('Batch Kitchen', 1)); hold(3)
print('run2', click_text('Run peer agent')); hold(4)
print('approve2', ev("(()=>{const b=[...document.querySelectorAll('button')].filter(e=>e.offsetParent).find(b=>/^(Run read action|Run action|Approve|Allow)/i.test(b.innerText.trim()));if(!b)return 'NF';b.scrollIntoView({behavior:'smooth',block:'center'});setTimeout(()=>b.click(),900);return b.innerText})()")); hold(14, 'reverse')
print('text', (ev("document.body.innerText.slice(-1500)") or '')[:1500])
urllib.request.urlopen(f"http://127.0.0.1:9340/json/close/{t['id']}")
print(log, fi[0])
mp4 = os.path.join(os.path.dirname(OUT), 'handshake-broll.mp4')
subprocess.run([FF, '-y', '-loglevel', 'error', '-framerate', '5', '-i', os.path.join(OUT, '%05d.jpg'), '-vf', 'fps=30,format=yuv420p', '-c:v', 'libx264', mp4], check=True)
print('mp4', mp4)
