/* Staffly - "Fix permissions" screen (Location + Camera). Loads after app.js. No Supabase changes.
   Chrome 144+: <geolocation> and Chrome 151+: <usermedia> let a blocked user re-allow from inside the app.
   Other browsers get a normal button plus short steps. */
(function () {
  'use strict';
  const ua = navigator.userAgent || '';
  const isIOS = /iPhone|iPad|iPod/.test(ua);
  const isAndroid = /Android/.test(ua);
  const inApp = /WhatsApp|Instagram|FBAN|FBAV|Line\/|; wv\)/.test(ua);
  const state = { location: 'ask', camera: 'ask' }; // ok | ask | blocked | system | off | busy
  let box = null, dismissed = false, checking = false;

  const NAMES = { location: 'Location / लोकेशन', camera: 'Camera / कैमरा' };
  const NOTE = {
    ok: 'Allowed. चालू है।',
    ask: 'Tap the button, then choose Allow. बटन दबाएँ और Allow चुनें।',
    blocked: 'Blocked. Tap the button. अगर न खुले तो नीचे के steps करें।',
    system: 'Blocked in phone settings. फ़ोन की Settings में Chrome को permission दें।',
    off: 'Phone location is off or has no signal. ऊपर से swipe करके Location ON करें।',
    busy: 'Camera is in use by another app. बाकी camera apps बंद करें।'
  };

  const css = `
  #permFix{position:fixed;inset:0;z-index:100000;background:#fff;color:#000;overflow:auto;font-family:Inter,system-ui,sans-serif;
    padding:calc(24px + env(safe-area-inset-top,0px)) 20px calc(24px + env(safe-area-inset-bottom,0px))}
  #permFix .pf-in{max-width:440px;margin:0 auto}
  #permFix h2{margin:0 0 6px;font-size:22px;color:#000}
  #permFix p{margin:0;font-size:14px;line-height:1.5;color:#333}
  #permFix .pf-row{margin-top:16px;padding:16px;border:2px solid #000;border-radius:14px}
  #permFix .pf-row.ok{border-color:#0a7a3b}
  #permFix .pf-row b{display:block;font-size:16px;margin-bottom:4px}
  #permFix .pf-row.ok b::after{content:" ✓";color:#0a7a3b}
  #permFix .pf-act{margin-top:12px}
  #permFix .pf-btn{display:block;width:100%;box-sizing:border-box;min-height:48px;border:0;border-radius:10px;background:#000;color:#fff;
    font:600 15px Inter,system-ui,sans-serif;text-align:center;text-decoration:none;padding:13px;cursor:pointer}
  #permFix geolocation,#permFix camera,#permFix usermedia{display:block;width:100%;height:48px;border-radius:10px;background-color:#000;color:#fff;font-size:16px}
  #permFix .pf-alt{background:#fff;color:#000;border:2px solid #000;margin-top:10px}
  #permFix ol{margin:8px 0 0;padding-left:20px;font-size:14px;line-height:1.6}
  #permFix details{margin-top:18px;font-size:14px}
  #permFix summary{font-weight:600;cursor:pointer}`;

  function steps() {
    if (isIOS) return [
      'iPhone Settings → Privacy & Security → Location Services → ON',
      'Settings → Apps → Safari (या Chrome) → Location और Camera → Allow',
      'Staffly बंद करके दोबारा खोलें'
    ];
    return [
      'Address bar के बाईं तरफ़ वाला icon दबाएँ → Permissions → Location और Camera → Allow',
      'Home screen app है तो: Staffly icon को दबाकर रखें → Site settings → Allow',
      'Phone Settings → Apps → Chrome → Permissions → Location (Precise ON) और Camera → Allow',
      'Staffly बंद करके दोबारा खोलें'
    ];
  }

  async function query(name) {
    try { return (await navigator.permissions.query({ name: name })).state; } catch (e) { return ''; }
  }

  function tryLocation() {
    return new Promise((res) => {
      if (!navigator.geolocation) return res('blocked');
      navigator.geolocation.getCurrentPosition(
        () => res('ok'),
        (e) => res(e.code === 1 ? 'blocked' : 'off'),
        { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 });
    });
  }

  async function tryCamera() {
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: false });
      s.getTracks().forEach((t) => t.stop());
      return 'ok';
    } catch (e) {
      if (/system/i.test(e.message || '')) return 'system';
      return e.name === 'NotAllowedError' || e.name === 'SecurityError' ? 'blocked' : 'busy';
    }
  }

  /* Reads the current state. Never opens a browser prompt. */
  async function check() {
    const [l, c] = await Promise.all([query('geolocation'), query('camera')]);
    if (l === 'granted') state.location = await tryLocation();
    else if (l) state.location = l === 'denied' ? 'blocked' : 'ask';
    else if (PERMISSION_STATE.location === 'denied') state.location = 'blocked';
    if (c) state.camera = c === 'granted' ? 'ok' : c === 'denied' ? 'blocked' : 'ask';
    else if (PERMISSION_STATE.camera !== 'unknown') state.camera = PERMISSION_STATE.camera === 'granted' ? 'ok' : 'blocked';
  }

  function set(kind, value) {
    state[kind] = value;
    PERMISSION_STATE[kind] = value === 'ok' ? 'granted' : (value === 'blocked' || value === 'system') ? 'denied' : 'unknown';
    paint();
    originalBanner();
    if (state.location === 'ok' && state.camera === 'ok') {
      setTimeout(() => { close(); if (typeof checkGeofence === 'function') checkGeofence(); }, 900);
    }
  }

  function plainButton(label, fn) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'pf-btn'; b.textContent = label;
    b.addEventListener('click', fn);
    return b;
  }

  function control(kind) {
    const run = async () => set(kind, await (kind === 'location' ? tryLocation() : tryCamera()));
    const button = plainButton(kind === 'location' ? 'Allow Location' : 'Allow Camera', run);

    if (kind === 'location' && 'HTMLGeolocationElement' in window) {
      const el = document.createElement('geolocation');
      el.setAttribute('accuracymode', 'precise');
      el.addEventListener('location', () => {
        if (el.position) set('location', 'ok');
        else if (el.error) set('location', el.error.code === 1 ? 'blocked' : 'off');
      });
      return el;
    }
    /* <camera> asks for camera only. <usermedia> also says "microphone", so use it only to unblock. */
    const tag = 'HTMLCameraElement' in window ? 'camera' :
      ('HTMLUserMediaElement' in window && state.camera === 'blocked') ? 'usermedia' : '';
    if (kind === 'camera' && tag) {
      const el = document.createElement(tag);
      try { el.setConstraints({ video: { facingMode: 'user' } }); } catch (e) {}
      /* <camera> gives a "track" event, <usermedia> a "stream" event. Stop the camera straight away. */
      const done = () => {
        const tracks = el.stream ? el.stream.getTracks() : el.track ? [el.track] : [];
        tracks.forEach((t) => t.stop());
        set('camera', 'ok');
      };
      el.addEventListener('track', done);
      el.addEventListener('stream', done);
      el.addEventListener('error', run);
      return el;
    }
    return button;
  }

  function paint() {
    if (!box) return;
    ['location', 'camera'].forEach((kind) => {
      const row = box.querySelector('[data-k="' + kind + '"]');
      const act = row.querySelector('.pf-act');
      row.classList.toggle('ok', state[kind] === 'ok');
      row.querySelector('p').textContent = NOTE[state[kind]];
      if (state[kind] === 'ok') act.textContent = '';
      else if (!act.firstChild || act.dataset.s !== state[kind]) {
        act.dataset.s = state[kind];
        act.textContent = '';
        act.appendChild(control(kind));
      }
    });
  }

  function open() {
    if (box) return;
    if (!document.getElementById('permFixCss')) {
      const s = document.createElement('style');
      s.id = 'permFixCss'; s.textContent = css; document.head.appendChild(s);
    }
    box = document.createElement('div');
    box.id = 'permFix';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', 'Fix permissions');
    box.innerHTML = '<div class="pf-in"><h2>Allow Location and Camera</h2>' +
      '<p>Punch In के लिए दोनों ज़रूरी हैं।</p>' +
      (inApp ? '<div class="pf-row"><b>Open in ' + (isIOS ? 'Safari' : 'Chrome') + '</b><p>WhatsApp के अंदर यह काम नहीं करेगा।</p><div class="pf-act pf-open"></div></div>' : '') +
      ['location', 'camera'].map((k) => '<div class="pf-row" data-k="' + k + '"><b>' + NAMES[k] + '</b><p></p><div class="pf-act"></div></div>').join('') +
      '<details><summary>Button से नहीं हुआ? Steps देखें</summary><ol>' + steps().map((t) => '<li>' + t + '</li>').join('') + '</ol></details>' +
      '<div class="pf-foot" style="margin-top:18px"></div></div>';
    document.body.appendChild(box);

    const openSlot = box.querySelector('.pf-open');
    if (openSlot && isAndroid) {
      const a = document.createElement('a');
      a.className = 'pf-btn'; a.textContent = 'Open in Chrome';
      a.href = 'intent://' + location.host + location.pathname + '#Intent;scheme=https;package=com.android.chrome;end';
      openSlot.appendChild(a);
    }

    const foot = box.querySelector('.pf-foot');
    foot.appendChild(plainButton('Check again / दोबारा जाँचें', async () => {
      set('location', await tryLocation());
      set('camera', await tryCamera());
    }));
    const later = plainButton('Close', () => { dismissed = true; close(); });
    later.classList.add('pf-alt');
    foot.appendChild(later);
    paint();
  }

  function close() { if (box) { box.remove(); box = null; } }

  /* Hook into the existing banner: same banner, plus this screen. */
  const originalBanner = window.renderPermissionBanner;

  window.renderPermissionBanner = function () {
    originalBanner();
    const denied = PERMISSION_STATE.location === 'denied' || PERMISSION_STATE.camera === 'denied';
    if (!denied || box || dismissed || checking || !CURRENT_USER) return;
    checking = true;
    check().then(() => {
      const bad = (v) => v !== 'ok' && v !== 'ask';
      if (bad(state.location) || bad(state.camera)) open();
    }).finally(() => { checking = false; });
  };

  window.retryEssentialPermissions = async function () {
    dismissed = false;
    await check();
    open();
  };

  /* Back from phone settings: refresh the open screen. */
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState !== 'visible' || !box) return;
    await check();
    set('location', state.location);
    set('camera', state.camera);
  });
})();
