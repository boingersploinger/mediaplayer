'use strict';
const $ = id => document.getElementById(id);
const ctx = $('c').getContext('2d');
const redirect = location.origin + location.pathname.replace(/index\.html$/, '');
const store = {
  get: k => localStorage.getItem('rf_' + k),
  set: (k, v) => localStorage.setItem('rf_' + k, v),
  del: k => localStorage.removeItem('rf_' + k)
};
const img = {};
let state = null, stamp = 0, message = 'PRESS THE TOP LEFT BUTTON TO LOG IN';
let messageUntil = Infinity, pressed = null, seekAt = null, scroll = 0, timer;

/* ---------- Spotify login (PKCE, no secret needed) ---------- */
const b64 = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');

async function login() {
  const id = $('cid').value.trim();
  if (!id) return;
  store.set('id', id);
  const verifier = b64(crypto.getRandomValues(new Uint8Array(48)));
  const oauthState = b64(crypto.getRandomValues(new Uint8Array(12)));
  store.set('verifier', verifier);
  store.set('state', oauthState);
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  location.href = 'https://accounts.spotify.com/authorize?' + new URLSearchParams({
    client_id: id, response_type: 'code', redirect_uri: redirect, state: oauthState,
    scope: 'user-read-playback-state user-modify-playback-state',
    code_challenge_method: 'S256', code_challenge: b64(new Uint8Array(hash))
  });
}

async function token(params) {
  const r = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST', body: new URLSearchParams({ client_id: store.get('id'), ...params })
  });
  const j = await r.json();
  if (!r.ok) {
    if (j.error === 'invalid_grant') { store.del('access'); store.del('refresh'); }
    throw new Error(j.error_description || j.error);
  }
  store.set('access', j.access_token);
  store.set('expires', Date.now() + (j.expires_in - 60) * 1000);
  if (j.refresh_token) store.set('refresh', j.refresh_token);
}

async function api(method, path) {
  if (!store.get('refresh')) return null;
  if (Date.now() > +store.get('expires')) {
    await token({ grant_type: 'refresh_token', refresh_token: store.get('refresh') });
  }
  return fetch('https://api.spotify.com/v1/me/player' + path, {
    method, headers: { Authorization: 'Bearer ' + store.get('access') }
  });
}

/* ---------- playback ---------- */
function say(text, ms = 4000) { message = text; messageUntil = Date.now() + ms; scroll = 0; }

async function poll() {
  clearTimeout(timer);
  let wait = 3000;
  try {
    const r = await api('GET', '?additional_types=track,episode');
    if (r) {
      if (r.status === 200) {
        const s = await r.json();
        if (s.item?.uri !== state?.item?.uri) scroll = 0;
        state = s; stamp = Date.now();
        if (messageUntil === Infinity) messageUntil = 0;
      } else if (r.status === 204) {
        state = null; say('NOTHING PLAYING - START A SONG IN SPOTIFY', 5000);
      } else if (r.status === 429) {
        wait = (+r.headers.get('Retry-After') || 10) * 1000;
      } else if (r.status === 401) {
        store.set('expires', 0);
      } else {
        say('SPOTIFY ERROR ' + r.status);
      }
    }
  } catch (e) { say(e.message); }
  timer = setTimeout(poll, wait);
}

async function control(method, path) {
  try {
    const r = await api(method, path);
    if (!r) return say('LOG IN FIRST (TOP LEFT)');
    if (r.status === 404) say('OPEN SPOTIFY AND PLAY A SONG FIRST');
    else if (r.status === 403) say('SPOTIFY REFUSED THAT ACTION');
    else if (!r.ok) say('SPOTIFY ERROR ' + r.status);
  } catch (e) { say(e.message); }
  clearTimeout(timer);
  timer = setTimeout(poll, 500);
}

const position = () => !state?.item ? 0 :
  Math.min(state.item.duration_ms, state.progress_ms + (state.is_playing ? Date.now() - stamp : 0));

const actions = {
  prev: () => control('POST', '/previous'),
  play: () => control('PUT', '/play'),
  pause: () => control('PUT', state?.is_playing === false ? '/play' : '/pause'),
  stop: async () => { await control('PUT', '/pause'); await control('PUT', '/seek?position_ms=0'); },
  next: () => control('POST', '/next'),
  shuffle: () => control('PUT', '/shuffle?state=' + !state?.shuffle_state),
  repeat: () => control('PUT', '/repeat?state=' +
    ({ off: 'context', context: 'track', track: 'off' })[state?.repeat_state || 'off']),
  settings: showSetup,
  eject: showSetup,
  min: () => window.desktop?.minimize(),
  close: () => window.desktop?.close()
};

/* ---------- skin ---------- */
// name: [x, y, width, height]
const hit = {
  settings: [6, 3, 9, 9], min: [244, 3, 9, 9], close: [264, 3, 9, 9],
  prev: [16, 88, 23, 18], play: [39, 88, 23, 18], pause: [62, 88, 23, 18],
  stop: [85, 88, 23, 18], next: [108, 88, 22, 18], eject: [136, 89, 22, 16],
  shuffle: [164, 89, 47, 15], repeat: [210, 89, 28, 15], seek: [16, 72, 248, 10]
};

function sprite(name, sx, sy, w, h, x, y) { ctx.drawImage(img[name], sx, sy, w, h, x, y, w, h); }

const rows = ['ABCDEFGHIJKLMNOPQRSTUVWXYZ"@   ', '0123456789\u2026.:()-\'!_+\\/[]^&%,=$#', '   ?*'];
const plain = s => s.toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/’/g, "'");

function marquee(text) {
  const clean = plain(text);
  const bitmap = [...clean].every(ch => ch === ' ' || rows.some(r => r.includes(ch)));
  ctx.save();
  ctx.beginPath(); ctx.rect(111, 25, 154, 10); ctx.clip();
  ctx.font = '8px sans-serif'; ctx.fillStyle = '#d00';
  const shown = bitmap ? clean : text;
  const width = bitmap ? shown.length * 5 : ctx.measureText(shown).width;
  const loop = width > 154;
  const full = loop ? width + 30 : 0;
  for (let copy = 0; copy < (loop ? 2 : 1); copy++) {
    const x = 111 - (loop ? Math.floor(scroll) % Math.floor(full) : 0) + copy * full;
    if (!bitmap) { ctx.fillText(shown, x, 33); continue; }
    [...shown].forEach((ch, i) => {
      const row = rows.findIndex(r => r.includes(ch));
      if (ch !== ' ' && row >= 0) sprite('text', rows[row].indexOf(ch) * 5, row * 6, 5, 6, x + i * 5, 27);
    });
  }
  ctx.restore();
}

function draw() {
  ctx.drawImage(img.main, 0, 0);
  sprite('titlebar', 27, 0, 275, 14, 0, 0);
  [['settings', 0], ['min', 9], ['close', 18]].forEach(([n, sx]) =>
    sprite('titlebar', sx, pressed === n ? 9 : 0, 9, 9, hit[n][0], hit[n][1]));

  ['prev', 'play', 'pause', 'stop', 'next'].forEach((n, i) =>
    sprite('cbuttons', i * 23, pressed === n ? 18 : 0, hit[n][2], 18, hit[n][0], 88));
  sprite('cbuttons', 114, pressed === 'eject' ? 16 : 0, 22, 16, 136, 89);

  const shuffleY = (state?.shuffle_state ? 30 : 0) + (pressed === 'shuffle' ? 15 : 0);
  const repeatY = (state && state.repeat_state !== 'off' ? 30 : 0) + (pressed === 'repeat' ? 15 : 0);
  sprite('shufrep', 28, shuffleY, 47, 15, 164, 89);
  sprite('shufrep', 0, repeatY, 28, 15, 210, 89);

  sprite('posbar', 0, 0, 248, 10, 16, 72);
  const item = state?.item;
  if (item) {
    const ms = position(), seconds = Math.floor(ms / 1000);
    const m = Math.floor(seconds / 60) % 100, s = seconds % 60;
    [[m / 10, 48], [m % 10, 60], [s / 10, 78], [s % 10, 90]].forEach(([d, x]) =>
      sprite('nums_ex', Math.floor(d) * 9, 0, 9, 13, x, 26));
    sprite('playpaus', state.is_playing ? 0 : 9, 0, 9, 9, 26, 28);
    const ratio = seekAt ?? ms / item.duration_ms;
    sprite('posbar', 248, 0, 29, 10, 16 + Math.round(ratio * 219), 72);
  }

  let text = message;
  if (Date.now() > messageUntil) {
    const by = item?.artists?.map(a => a.name).join(', ') || item?.show?.name;
    text = item ? (by ? by + ' - ' : '') + item.name : '';
  }
  marquee(text);
}

/* ---------- input ---------- */
function point(e) {
  const r = $('c').getBoundingClientRect();
  return [(e.clientX - r.left) * 275 / r.width, (e.clientY - r.top) * 116 / r.height];
}
const inside = ([x, y], [bx, by, w, h]) => x >= bx && x < bx + w && y >= by && y < by + h;
const ratioAt = e => Math.max(0, Math.min(1, (point(e)[0] - 16 - 14.5) / 219));

$('c').addEventListener('pointerdown', e => {
  pressed = Object.keys(hit).find(n => inside(point(e), hit[n])) || null;
  if (pressed === 'seek' && state?.item) seekAt = ratioAt(e);
  $('c').setPointerCapture(e.pointerId);
});
$('c').addEventListener('pointermove', e => { if (seekAt !== null) seekAt = ratioAt(e); });
$('c').addEventListener('pointerup', async e => {
  const name = pressed;
  pressed = null;
  if (seekAt !== null) {
    const ms = Math.floor(seekAt * state.item.duration_ms);
    state.progress_ms = ms; stamp = Date.now(); seekAt = null;
    await control('PUT', '/seek?position_ms=' + ms);
  } else if (name && name !== 'seek' && inside(point(e), hit[name])) {
    actions[name]();
  }
});
$('c').addEventListener('pointercancel', () => { pressed = null; seekAt = null; });

function showSetup() { $('setup').hidden = false; }
$('uri').textContent = redirect;
$('cid').value = store.get('id') || '';
$('login').onclick = login;
$('cancel').onclick = () => { $('setup').hidden = true; };

/* ---------- start ---------- */
async function start() {
  await Promise.all(['main', 'titlebar', 'cbuttons', 'shufrep', 'posbar', 'text', 'nums_ex', 'playpaus'].map(n =>
    new Promise((ok, fail) => {
      img[n] = new Image(); img[n].onload = ok; img[n].onerror = fail; img[n].src = n + '.bmp';
    })));
  setInterval(() => { scroll += 1; draw(); }, 100);
  draw();
  const q = new URLSearchParams(location.search);
  if (q.has('code') || q.has('error')) {
    history.replaceState(null, '', redirect);
    if (q.get('code') && q.get('state') === store.get('state')) {
      try {
        await token({ grant_type: 'authorization_code', code: q.get('code'),
          redirect_uri: redirect, code_verifier: store.get('verifier') });
        say('CONNECTED', 1500);
      } catch (e) { say(e.message, 10000); }
    } else say('LOGIN CANCELLED');
  }
  if (!store.get('refresh')) showSetup();
  poll();
}
start();
