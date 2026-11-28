/* Shared DOM helpers. Every bit of user text goes through textContent, never innerHTML. */

window.$ = (sel, root = document) => root.querySelector(sel);

window.h = function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k === 'style' && typeof v === 'object') {
      for (const [prop, val] of Object.entries(v)) el.style.setProperty(prop, val);
    } else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
};

window.Timer = {
  deadline: null,
  set(remaining) {
    this.deadline = remaining == null ? null : Date.now() + remaining;
    this.tick();
  },
  tick() {
    const secs = this.deadline == null ? null : Math.max(0, Math.ceil((this.deadline - Date.now()) / 1000));
    document.querySelectorAll('[data-timer]').forEach((el) => {
      el.hidden = secs == null;
      el.textContent = secs ?? '';
      el.classList.toggle('urgent', secs != null && secs <= 5);
    });
  }
};
setInterval(() => window.Timer.tick(), 250);

window.fmt = (n) => Number(n || 0).toLocaleString();

window.connectionBanner = function connectionBanner(socket) {
  const banner = h('div', { class: 'banner', text: 'Reconnecting…', hidden: true });
  document.body.append(banner);
  // The server sends a fingerprint of the game files on every connect. If it changes while this
  // page is open (a deploy or restart with new code), reload to pick up the new version; players
  // and the TV rejoin automatically from their saved sessions.
  let version = null;
  socket.on('version', (v) => {
    if (version && v !== version) location.reload();
    version = v;
  });
  socket.on('disconnect', () => { banner.hidden = false; });
  socket.on('connect', () => { banner.hidden = true; });
};

// A phase this page doesn't know means the server was updated under us: reload once to get fresh JS.
window.reloadForUnknownPhase = function reloadForUnknownPhase(phase) {
  const key = `zinger-reloaded-for-${phase}`;
  if (sessionStorage.getItem(key)) return false;
  sessionStorage.setItem(key, '1');
  location.reload();
  return true;
};
