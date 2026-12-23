/* Alme TV Stream - reproductor IPTV (API Xtream Codes) para LG webOS.
 * Reglas de rendimiento:
 *  - Sin frameworks, sin hls.js: <video> nativo de webOS (decodificación por hardware).
 *  - Solo se descarga la lista de la categoría abierta (nunca el catálogo completo).
 *  - Listas virtualizadas: ~20 nodos DOM sin importar si hay 50.000 canales.
 *  - Sin logos/pósters/EPG masivo. EPG solo del canal enfocado, bajo demanda.
 *  - Sin animaciones ni sombras. Al salir del reproductor se libera el decodificador.
 */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var LS = window.localStorage;
  function jget(k, d) { try { var v = LS.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }
  function jset(k, v) { try { LS.setItem(k, JSON.stringify(v)); } catch (e) {} }
  function enc(s) { return encodeURIComponent(s); }

  var KEY = { LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40, OK: 13, BACK: 461, ESC: 27, BS: 8, TZ_BACK: 10009,
    CHUP: 427, CHDN: 428, PLAY: 415, PAUSE: 19, STOP: 413, FF: 417, RW: 412, RED: 403, YELLOW: 405 };

  var cfg = jget('cfg', null);
  var mem = {};              // caché en memoria de listas por categoría
  var screen = 'login';

  /* ---------------- API ---------------- */
  function api(params, cb, ttl) {
    var q = ['username=' + enc(cfg.user), 'password=' + enc(cfg.pass)], ck = 'c:' + cfg.user + ':';
    for (var k in params) { q.push(k + '=' + enc(params[k])); ck += k + '=' + params[k] + '&'; }
    if (ttl) {
      var c = jget(ck, null);
      if (c && Date.now() - c.t < ttl) { cb(null, c.d); return; }
    }
    var x = new XMLHttpRequest();
    x.open('GET', cfg.server + '/player_api.php?' + q.join('&'));
    x.timeout = 20000;
    x.onload = function () {
      if (x.status !== 200) { cb('HTTP ' + x.status); return; }
      var d;
      try { d = JSON.parse(x.responseText); } catch (e) { cb('Respuesta inválida'); return; }
      if (ttl) jset(ck, { t: Date.now(), d: d });
      cb(null, d);
    };
    x.onerror = function () { cb('Sin conexión con el servidor'); };
    x.ontimeout = function () { cb('Tiempo de espera agotado'); };
    x.send();
  }

  function streamUrl(it, alt) {
    var b = cfg.server, a = '/' + enc(cfg.user) + '/' + enc(cfg.pass) + '/';
    if (it.kind === 'live') return b + '/live' + a + it.id + (alt ? '.ts' : '.m3u8');
    if (it.kind === 'vod') return b + '/movie' + a + it.id + '.' + (it.ext || 'mp4');
    return b + '/series' + a + it.id + '.' + (it.ext || 'mp4');
  }

  /* ---------------- Lista virtualizada ---------------- */
  var ROW = 64;   // alto de fila en px; se recalcula según la pantalla (ver fit())
  function VList(el) {
    this.el = el; this.data = []; this.focus = 0; this.active = false; this.label = String;
    this.sp = document.createElement('div'); this.sp.style.width = '1px';
    el.appendChild(this.sp);
    this.th = document.createElement('div'); this.th.className = 'thumb'; el.appendChild(this.th); this.thk = '';
    this.pool = [];
    this.mark = -1;
    this.relayout();
  }
  // Ajusta altura de fila y cantidad de nodos al tamaño real (~15-25 nodos en total).
  VList.prototype.relayout = function () {
    var need = Math.ceil((this.el.clientHeight || 1080) / ROW) + 3, self = this;
    while (this.pool.length < need) {
      var r = document.createElement('div'); r.className = 'row'; r.style.display = 'none'; r._h = 1;
      r._k = [document.createElement('span'), document.createElement('span'), document.createElement('span')];
      r._k[0].className = 'n'; r._k[1].className = 't'; r._k[2].className = 's';
      for (var q2 = 0; q2 < 3; q2++) r.appendChild(r._k[q2]);
      this.el.appendChild(r); this.pool.push(r);
      r.addEventListener('click', (function (row) {
        return function () { if (self.onclick && row._i !== undefined) self.onclick(row._i); };
      })(r));
    }
    for (var i = 0; i < this.pool.length; i++) {
      this.pool[i].style.height = ROW + 'px'; this.pool[i].style.lineHeight = ROW + 'px';
    }
    this.sp.style.height = (this.data.length * ROW) + 'px';
    this.scrollTo(); this.draw();
  };
  VList.prototype.set = function (data, focus) {
    this.data = data; this.focus = focus || 0; this.el.scrollTop = 0;
    this.sp.style.height = (data.length * ROW) + 'px';
    this.scrollTo(); this.draw();
  };
  VList.prototype.scrollTo = function () {
    var h = this.el.clientHeight || 900, t = this.el.scrollTop, y = this.focus * ROW;
    if (y < t) t = y; else if (y + ROW > t + h) t = y + ROW - h;
    this.el.scrollTop = t;
  };
  VList.prototype.draw = function () {
    var first = Math.floor(this.el.scrollTop / ROW), n = this.data.length;
    // Indicador de posición (barra fina a la derecha): solo toca el DOM si cambia
    var ch = this.el.clientHeight, st = this.el.scrollTop, tot = n * ROW, key;
    if (tot <= ch + 1) key = 'x';
    else { var th = Math.max(ROW, Math.round(ch * ch / tot)); key = th + '|' + Math.round(st + st / (tot - ch) * (ch - th)); }
    if (key !== this.thk) {
      this.thk = key;
      if (key === 'x') this.th.style.display = 'none';
      else { var kv = key.split('|'); this.th.style.display = 'block'; this.th.style.height = kv[0] + 'px'; this.th.style.top = kv[1] + 'px'; }
    }
    var P = this.pool.length;
    for (var k = 0; k < P; k++) {
      var i = first + k, r = this.pool[i % P];
      if (i >= n) { if (!r._h) { r.style.display = 'none'; r._h = 1; } continue; }
      var it = this.data[i], t = this.label(it), f = this.isFav ? this.isFav(it) : false,
          cls = 'row' + (i === this.mark ? ' sel' : '') + (this.active && i === this.focus ? ' focus' : '');
      if (r._h) { r.style.display = ''; r._h = 0; }
      if (r._i !== i) { r._i = i; r.style.top = (i * ROW) + 'px'; r._k[0].textContent = this.num ? (i + 1) : ''; }
      if (r._t !== t) { r._t = t; r._k[1].textContent = t; }
      if (r._f !== f) { r._f = f; r._k[2].textContent = f ? '★' : ''; }
      if (r._c !== cls) { r._c = cls; r.className = cls; }
    }
  };
  VList.prototype.setKeep = function (data) {        // actualiza datos sin mover el foco ni el scroll
    this.data = data; this.sp.style.height = (data.length * ROW) + 'px'; this.draw();
  };
  VList.prototype.move = function (d) {
    var f = Math.max(0, Math.min(this.data.length - 1, this.focus + d));
    if (f === this.focus) return false;
    this.focus = f; this.scrollTo(); this.draw(); return true;
  };
  VList.prototype.cur = function () { return this.data[this.focus]; };

  /* ---------------- Favoritos / posiciones ---------------- */
  var favs = jget('fav', []);
  function favIdx(it) {
    for (var i = 0; i < favs.length; i++) if (favs[i].kind === it.kind && favs[i].id === it.id) return i;
    return -1;
  }
  function toggleFav(it) {
    if (it.kind === 'ep') return;
    var i = favIdx(it);
    if (i >= 0) favs.splice(i, 1); else favs.push({ kind: it.kind, id: it.id, name: it.name, ext: it.ext });
    jset('fav', favs);
  }
  var pos = jget('pos', {});
  function savePos(it, t, d) {
    var k = it.kind + it.id;
    if (t > 30 && d - t > 60) pos[k] = Math.floor(t); else delete pos[k];
    var ks = Object.keys(pos);
    if (ks.length > 150) delete pos[ks[0]];
    jset('pos', pos);
  }

  /* ---------------- Navegador principal ---------------- */
  var TABS = [
    { id: 'live', t: 'En vivo', act: 'get_live_categories', list: 'get_live_streams', kind: 'live' },
    { id: 'vod', t: 'Películas', act: 'get_vod_categories', list: 'get_vod_streams', kind: 'vod' },
    { id: 'series', t: 'Series', act: 'get_series_categories', list: 'get_series', kind: 'series' },
    { id: 'fav', t: 'Favoritos' },
    { id: 'out', t: 'Salir' }
  ];
  var cats, items, tabIdx = 0, zone = 'cats', stack = [], loadTok = 0, tmrLoad, tmrEpg, epgCache = {};
  var catFocus = {};

  function itemLabel(it) {
    return it.name;
  }
  var TAB_ICONS = {
    live: 'M21 6h-7.6l3.3-3.3-.7-.7L12 6.4 7.9 2l-.7.7L10.6 6H3a1 1 0 00-1 1v12a1 1 0 001 1h18a1 1 0 001-1V7a1 1 0 00-1-1zm-1 12H4V8h16z',
    vod: 'M18 4l2 4h-3l-2-4h-2l2 4h-3l-2-4H8l2 4H7L5 4H4a2 2 0 00-2 2v12a2 2 0 002 2h16a2 2 0 002-2V4z',
    series: 'M4 6H2v14a2 2 0 002 2h14v-2H4zm16-4H8a2 2 0 00-2 2v12a2 2 0 002 2h12a2 2 0 002-2V4a2 2 0 00-2-2zm-8 12.5v-9l6 4.5z',
    fav: 'M12 17.3L18.2 21l-1.6-7L22 9.2l-7.2-.6L12 2 9.2 8.6 2 9.2 7.5 14 5.8 21z',
    out: 'M17 7l-1.4 1.4L18.2 11H8v2h10.2l-2.6 2.6L17 17l5-5zM4 5h8V3H4a2 2 0 00-2 2v14a2 2 0 002 2h8v-2H4z'
  };
  var KIND_NAME = { live: 'EN VIVO', vod: 'PELÍCULA', series: 'SERIE', ep: 'EPISODIO' };
  function hue(s) { var h = 0; for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360; return h; }
  function initials(s) {
    var w = s.replace(/[^A-Za-z0-9ÁÉÍÓÚÑáéíóúñ ]/g, '').trim().split(/\s+/);
    return (((w[0] || '')[0] || '') + ((w[1] || '')[0] || '')).toUpperCase();
  }
  function setEpg(rows) {
    var box = $('i-epg'); box.innerHTML = '';
    rows.forEach(function (r) {
      if (r[0]) { var l = document.createElement('div'); l.className = 'e-l'; l.textContent = r[0]; box.appendChild(l); }
      var t = document.createElement('div'); t.className = 'e-t'; t.textContent = r[1]; box.appendChild(t);
    });
  }

  function buildTabs() {
    var h = $('tabs'); h.innerHTML = '';
    TABS.forEach(function (t, i) {
      var d = document.createElement('div'); d.className = 'tab' + (t.id === 'out' ? ' out' : '');
      d.innerHTML = '<svg viewBox="0 0 24 24"><path d="' + TAB_ICONS[t.id] + '"/></svg><span></span>';
      d.lastChild.textContent = t.t; t.el = d; h.appendChild(d);
      d.addEventListener('click', function () { if (screen !== 'main') return; openTab(i); if (t.id !== 'out') setZone('cats'); });
    });
    paintTabs();
  }
  function paintTabs() {
    TABS.forEach(function (t, i) {
      t.el.className = 'tab' + (t.id === 'out' ? ' out' : '') + (i === tabIdx ? ' on' : '') + (zone === 'tabs' && i === tabIdx ? ' focus' : '');
    });
  }
  function setZone(z) {
    zone = z; cats.active = z === 'cats'; items.active = z === 'items';
    $('info').className = z === 'kb' ? 'kbmode' : '';
    if (z === 'kb') { buildKb(); kbText(); paintKb(); }
    cats.draw(); items.draw(); paintTabs(); hint();
    if (z === 'search') q.focus(); else if (document.activeElement === q) q.blur();   // en 'kb' el campo no toma el foco
  }
  function status(s) { $('status').textContent = s; }
  function hint() {
    function K(t, c) { return '<span class="k ' + (c || '') + '">' + t + '</span>'; }
    if (zone === 'kb') { $('status').innerHTML = K('OK') + 'escribir tecla' + K('1-9') + 'números' + K('CH±') + 'ver resultados' + K('ATRÁS') + 'cerrar teclado'; return; }
    if (zone === 'search') { $('status').innerHTML = K('OK') + 'escribir' + K('↓') + 'ver resultados' + K('ATRÁS') + 'menú'; return; }
    $('status').innerHTML = stack.length ? K('OK') + 'reproducir' + K('ATRÁS') + 'volver a la serie' :
      K('OK') + 'abrir' + K('●', 'red') + 'favorito' + K('●', 'yellow') + 'buscar' + K('CH±') + 'saltar página' + K('←') + 'menú superior';
  }

  var outArm = 0;
  function openTab(i) {
    tabIdx = i; stack = []; paintTabs();
    searching = false; q.value = ''; q.placeholder = 'Buscar en ' + TABS[i].t.toLowerCase();
    var t = TABS[i];
    if (t.id === 'out') {                         // cerrar sesión pide confirmación (segundo OK en 2,5 s)
      if (!(outArm && Date.now() - outArm < 2500)) { outArm = Date.now(); status('Pulsa OK otra vez para cerrar sesión'); return; }
      outArm = 0; logout(); return;
    }
    items.set([]); $('i-title').textContent = ''; $('i-sub').textContent = ''; $('i-epg').textContent = '';
    if (t.id === 'fav') {
      cats.set([{ category_id: 'f', category_name: 'Favoritos (' + favs.length + ')' }]);
      cats.label = function (c) { return c.category_name; };
      showItems(favs.slice(), 'Favoritos');
      return;
    }
    status('Cargando categorías…');
    api({ action: t.act }, function (err, d) {
      if (tabIdx !== i) return;
      if (err || !d || !d.length) { status(err || 'Sin categorías'); cats.set([]); return; }
      cats.label = function (c) { return c.category_name; };
      cats.set(d, catFocus[t.id] || 0);
      hint(); loadItemsSoon(0);
    }, 6 * 3600 * 1000);
  }

  function loadItemsSoon(delay) {
    clearTimeout(tmrLoad);
    tmrLoad = setTimeout(loadItems, delay === undefined ? 300 : delay);
  }

  function loadItems() {
    var t = TABS[tabIdx], c = cats.cur();
    if (!t.list || !c) return;
    if (searching) { searching = false; q.value = ''; }
    catFocus[t.id] = cats.focus; stack = [];
    var key = t.id + ':' + c.category_id;
    if (mem[key]) { showItems(mem[key], c.category_name); return; }
    var tok = ++loadTok;
    status('Cargando ' + c.category_name + '…');
    var p = { action: t.list, category_id: c.category_id };
    api(p, function (err, d) {
      if (tok !== loadTok) return;
      if (err || !d) { status(err || 'Error'); return; }
      var out = new Array(d.length);
      for (var i = 0; i < d.length; i++) {
        var s = d[i];
        out[i] = { kind: t.kind, id: s.stream_id || s.series_id, name: s.name || '', ext: s.container_extension };
      }
      mem[key] = out; showItems(out, c.category_name);
    });
  }

  function showItems(list, title) {
    items.label = itemLabel; items.set(list);
    $('i-sub').textContent = title + ' · ' + list.length + ' elementos';
    hint(); updateInfo();
    if (goItems) { goItems = false; if (list.length) setZone('items'); }
  }

  function updateInfo() {
    var it = items.cur(), tile = $('tile');
    clearTimeout(tmrEpg); setEpg([]);
    if (!it) { tile.style.display = 'none'; $('i-title').textContent = ''; $('i-kind').textContent = ''; return; }
    tile.style.display = ''; tile.textContent = initials(it.name);
    tile.style.background = 'hsl(' + hue(it.name) + ',42%,30%)';
    $('i-title').textContent = it.name; $('i-kind').textContent = KIND_NAME[it.kind] || '';
    if (it.kind === 'live') {
      if (epgCache[it.id]) setEpg(epgCache[it.id]);
      else tmrEpg = setTimeout(function () { loadEpg(it); }, 500);
    } else if (it.kind === 'series') setEpg([['', 'Pulsa OK para ver los episodios']]);
    else {
      var p = pos[it.kind + it.id];
      setEpg(p ? [['CONTINUAR', 'desde ' + fmt(p)]] : [['', 'Pulsa OK para reproducir']]);
    }
  }

  function b64(s) { try { return decodeURIComponent(escape(atob(s))); } catch (e) { return s; } }
  function loadEpg(it) {
    setEpg([['', 'Cargando guía…']]);
    api({ action: 'get_short_epg', stream_id: it.id, limit: 2 }, function (err, d) {
      var rows = [['', 'Guía no disponible']];
      if (!err && d && d.epg_listings && d.epg_listings.length) {
        rows = d.epg_listings.map(function (e, i) { return [i ? 'DESPUÉS' : 'AHORA', b64(e.title)]; });
      }
      epgCache[it.id] = rows;
      if (items.cur() === it) setEpg(rows);
    });
  }

  function openSeries(it) {
    status('Cargando episodios…');
    api({ action: 'get_series_info', series_id: it.id }, function (err, d) {
      if (err || !d || !d.episodes) { status(err || 'Sin episodios'); return; }
      var out = [], seasons = Object.keys(d.episodes).sort(function (a, b) { return a - b; });
      seasons.forEach(function (s) {
        d.episodes[s].forEach(function (e) {
          out.push({ kind: 'ep', id: e.id, ext: e.container_extension, ser: { kind: 'series', id: it.id, name: it.name },
            name: 'T' + s + ' E' + e.episode_num + ' · ' + (e.title || '') });
        });
      });
      stack.push({ data: items.data, focus: items.focus });
      showItems(out, it.name);
    });
  }

  function logout() {
    cfg.pass = ''; jset('cfg', cfg); mem = {}; epgCache = {};
    show('login'); $('f-pass').value = ''; $('f-server').focus();
  }

  var goItems = false;
  function activate() {
    var it = items.cur(); if (!it) return;
    if (it.kind === 'series') openSeries(it); else play(items.data, items.focus);
  }
  function wireClicks() {
    cats.onclick = function (i) {
      if (screen !== 'main') return;
      cats.focus = i; setZone('cats'); goItems = true; loadItems();
    };
    items.onclick = function (i) {
      if (screen !== 'main') return;
      items.focus = i; setZone('items'); updateInfo(); activate();
    };
  }

  /* ---------------- Búsqueda por sección ---------------- */
  // Busca categoría por categoría (3 en paralelo) y publica resultados a medida que llegan.
  // Nunca descarga el catálogo completo de una vez: evita agotar la memoria de la TV.
  var q, tmrQ, sidx = {}, searching = false, searchTok = 0;
  var IS_TV = /web0s|webos|netcast/i.test(navigator.userAgent) || typeof window.PalmSystem !== 'undefined' || typeof window.webOSSystem !== 'undefined';
  // Teclado propio en la TV (o con ?kb=1 para probarlo en el navegador): no depende del teclado nativo de LG.
  var USE_KB = IS_TV || /[?&]kb=1/.test((window.location && window.location.search) || '');
  function norm(s) {
    s = String(s).toLowerCase();
    return (s.normalize && /[^\x00-\x7f]/.test(s)) ? s.normalize('NFD').replace(/[\u0300-\u036f]/g, '') : s;
  }
  var pendingCat = {};
  // Pide una categoría con un reintento y fusiona peticiones repetidas. cb(lista, error|null).
  function getCat(t, c, cb) {
    var k = t.id + ':' + c.category_id;
    if (sidx[k]) { cb(sidx[k], null); return; }
    if (mem[k]) {                                        // ya abierta antes: reutiliza
      var m = mem[k].map(function (it) { return { it: it, n: norm(it.name) }; });
      sidx[k] = m; cb(m, null); return;
    }
    if (pendingCat[k]) { pendingCat[k].push(cb); return; }
    pendingCat[k] = [cb];
    var tries = 0;
    (function go() {
      api({ action: t.list, category_id: c.category_id }, function (err, d) {
        if ((err || !Array.isArray(d)) && tries++ < 1) { setTimeout(go, 1500); return; }
        var a = [], e = null;
        if (!err && Array.isArray(d)) {
          a = new Array(d.length);
          for (var i = 0; i < d.length; i++) {
            var s = d[i], nm = s.name || '';
            a[i] = { it: { kind: t.kind, id: s.stream_id || s.series_id, name: nm, ext: s.container_extension }, n: norm(nm) };
          }
          sidx[k] = a;
        } else e = err || 'respuesta inválida';
        var cbs = pendingCat[k]; delete pendingCat[k];
        cbs.forEach(function (f) { f(a, e); });
      });
    })();
  }
  function doSearch() {
    var t = TABS[tabIdx], raw = q.value.trim(), term = norm(raw), tok = ++searchTok;
    if (!t.list && t.id !== 'fav') return;
    if (!term) {
      if (searching) { searching = false; if (t.id === 'fav') openTab(tabIdx); else loadItems(); }
      return;
    }
    searching = true; stack = []; loadTok++;
    var toks = term.split(/\s+/), out = [], total = 0, first = true;
    function match(n) { for (var j = 0; j < toks.length; j++) if (n.indexOf(toks[j]) < 0) return false; return true; }
    function sub(done, all) {
      return 'Resultados de "' + raw + '"' + (total > out.length ? ' (primeros ' + out.length + ' de ' + total + ')' : '') +
        (done < all ? ' · buscando ' + done + '/' + all : '');
    }
    function publish(done, all) {
      if (first) { first = false; showItems(out.slice(), sub(done, all)); }
      else {
        items.setKeep(out.slice());
        $('i-sub').textContent = sub(done, all) + ' · ' + out.length + ' elementos';
      }
    }
    if (t.id === 'fav') {
      favs.forEach(function (f) { if (match(norm(f.name))) { total++; out.push(f); } });
      publish(1, 1); if (!total) status('Sin resultados para "' + raw + '"'); return;
    }
    var cs = cats.data.slice(), nxt = 0, active = 0, done = 0, lastPub = 0, fails = 0, lastErr = '';
    if (!cs.length) { status('Sin categorías donde buscar'); return; }
    function pump() {
      while (tok === searchTok && active < 3 && nxt < cs.length) {
        active++;
        (function (c) {
          getCat(t, c, function (arr, err) {
            active--; done++;
            if (err) { fails++; lastErr = err; }
            if (tok !== searchTok) return;
            for (var i = 0; i < arr.length; i++) if (match(arr[i].n)) { total++; if (out.length < 1000) out.push(arr[i].it); }
            var now = Date.now();
            if (done === cs.length || now - lastPub > 700) { lastPub = now; publish(done, cs.length); }
            if (done < cs.length) {
              status('Buscando… ' + done + '/' + cs.length + ' categorías · ' + total + ' resultados' + (fails ? ' · ' + fails + ' sin respuesta (' + lastErr + ')' : ''));
              pump();
            } else {
              hint();
              if (fails && !total) status('No se pudo buscar: ' + fails + ' de ' + cs.length + ' categorías no respondieron (' + lastErr + '). Reintenta en unos segundos.');
              else if (fails) status(total + ' resultados, pero ' + fails + ' categorías no respondieron (' + lastErr + ')');
              else if (!total) status('Sin resultados para "' + raw + '"');
            }
          });
        })(cs[nxt++]);
      }
    }
    status('Buscando…'); pump();
  }
  /* ---- Teclado en pantalla propio ---- */
  var KB_ROWS = [], kbR = 0, kbC = 0, kbPrevEl = null, kbBuilt = false;
  function buildKb() {
    if (kbBuilt) return; kbBuilt = true;
    var spec = [
      '1234567890'.split('').map(function (c) { return { t: c, a: 'ch' }; }),
      'qwertyuiop'.split('').map(function (c) { return { t: c, a: 'ch' }; }),
      'asdfghjklñ'.split('').map(function (c) { return { t: c, a: 'ch' }; }),
      'zxcvbnm.-_'.split('').map(function (c) { return { t: c, a: 'ch' }; }),
      [{ t: 'Espacio', a: 'space', w: 4 }, { t: 'Borrar', a: 'del', w: 3 }, { t: 'Limpiar', a: 'clr', w: 2 }, { t: 'Listo', a: 'ok', w: 2 }]
    ];
    var box = $('kb'); box.innerHTML = '<div id="kb-text" class="ph"></div>';
    spec.forEach(function (row, ri) {
      var re = document.createElement('div'); re.className = 'kr';
      row.forEach(function (k, ci) {
        var d = document.createElement('div'); d.className = 'key' + (k.w ? ' w' + k.w + ' sp' : ''); d.textContent = k.t; k.el = d;
        d.addEventListener('click', function () { kbR = ri; kbC = ci; paintKb(); kbPress(k); });
        re.appendChild(d);
      });
      box.appendChild(re);
    });
    KB_ROWS = spec;
  }
  function paintKb() {
    var el = KB_ROWS[kbR][kbC].el;
    if (kbPrevEl && kbPrevEl !== el) kbPrevEl.className = kbPrevEl.className.replace(' focus', '');
    if (el.className.indexOf(' focus') < 0) el.className += ' focus';
    kbPrevEl = el;
  }
  function kbText() {
    var t = $('kb-text'); if (!t) return;
    t.textContent = q.value || 'Escribe para buscar…'; t.className = q.value ? '' : 'ph';
  }
  function kbPress(k) {
    if (k.a === 'ch') q.value += k.t;
    else if (k.a === 'space') { if (q.value && q.value.slice(-1) !== ' ') q.value += ' '; }
    else if (k.a === 'del') q.value = q.value.slice(0, -1);
    else if (k.a === 'clr') q.value = '';
    else if (k.a === 'ok') { setZone(items.data.length ? 'items' : 'cats'); return; }
    kbText(); pollQ(true);
  }
  var KB_W = [4, 3, 2, 2];
  function kbKey(e) {
    var k = e.keyCode, row = KB_ROWS[kbR], last = KB_ROWS.length - 1;
    function spanIdx(c) { var cum = 0; for (var i = 0; i < KB_W.length; i++) { cum += KB_W[i]; if (c < cum) return i; } return KB_W.length - 1; }
    function spanStart(i) { var s = 0; for (var j = 0; j < i; j++) s += KB_W[j]; return s; }
    if (k === KEY.LEFT) { if (kbC > 0) kbC--; }
    else if (k === KEY.RIGHT) { if (kbC < row.length - 1) kbC++; }
    else if (k === KEY.UP) {
      if (kbR === 0) { setZone('tabs'); return; }
      kbC = kbR === last ? Math.min(spanStart(kbC), KB_ROWS[kbR - 1].length - 1) : Math.min(kbC, KB_ROWS[kbR - 1].length - 1); kbR--;
    }
    else if (k === KEY.DOWN) {
      if (kbR < last) { kbC = kbR + 1 === last ? spanIdx(kbC) : Math.min(kbC, KB_ROWS[kbR + 1].length - 1); kbR++; }
    }
    else if (k === KEY.OK) { kbPress(row[kbC]); return; }
    else if (k >= 48 && k <= 57) { q.value += String(k - 48); kbText(); pollQ(true); return; }
    else if (k === KEY.BACK || k === KEY.ESC || k === KEY.TZ_BACK) { setZone('search'); return; }
    else if (k === KEY.CHDN || k === KEY.CHUP) { setZone(items.data.length ? 'items' : 'cats'); return; }
    paintKb();
  }
  function goSearch() { setZone(USE_KB ? 'kb' : 'search'); }
  var lastQ = '';
  function runSearch() {
    try { doSearch(); } catch (err) { status('Error en la búsqueda: ' + (err && err.message)); }
  }
  function pollQ(force) {
    if (!q || (!force && zone !== 'search' && document.activeElement !== q)) return;
    if (q.value !== lastQ) {
      lastQ = q.value; clearTimeout(tmrQ);
      tmrQ = setTimeout(runSearch, 200);
    }
  }
  function searchKey(e) {
    var k = e.keyCode;
    if (k === KEY.DOWN) { e.preventDefault(); setZone(items.data.length ? 'items' : 'cats'); }
    else if (k === KEY.UP) { e.preventDefault(); setZone('tabs'); }
    else if (k === KEY.BACK || k === KEY.ESC || k === KEY.TZ_BACK) { e.preventDefault(); setZone('tabs'); }
    else if (k === KEY.OK && USE_KB) { e.preventDefault(); setZone('kb'); }
    else if (k === KEY.OK && !IS_TV) { e.preventDefault(); clearTimeout(tmrQ); goItems = true; runSearch(); }
    // En la TV, OK NO se intercepta: es la tecla que abre el teclado en pantalla.
  }

  var tmrTab;
  // Al mover por las pestañas se abre la sección tras una breve pausa (nunca 'Salir').
  function tabSoon() {
    clearTimeout(tmrTab);
    tmrTab = setTimeout(function () { if (TABS[tabIdx].id !== 'out') openTab(tabIdx); }, 350);
  }

  function mainKey(e) {
    var k = e.keyCode, isBack = k === KEY.BACK || k === KEY.ESC || k === KEY.TZ_BACK || k === KEY.BS;
    if (k === KEY.YELLOW) { goSearch(); return; }
    if (zone === 'tabs') {
      if (k === KEY.LEFT && tabIdx > 0) { tabIdx--; paintTabs(); tabSoon(); }
      else if (k === KEY.RIGHT && tabIdx < TABS.length - 1) { tabIdx++; paintTabs(); tabSoon(); }
      else if (k === KEY.RIGHT) goSearch();
      else if (k === KEY.OK) { clearTimeout(tmrTab); openTab(tabIdx); if (TABS[tabIdx].id !== 'out') setZone('cats'); }
      else if (k === KEY.DOWN) setZone('cats');
      else if (isBack) window.close();
      return;
    }
    var L = zone === 'cats' ? cats : items;
    if (k === KEY.DOWN) { if (L.move(1)) after(); }
    else if (k === KEY.UP) { if (!L.move(-1)) setZone('tabs'); else after(); }
    else if (k === KEY.CHUP) { if (L.move(12)) after(); }       // CH+ : una página hacia abajo
    else if (k === KEY.CHDN) { if (L.move(-12)) after(); }      // CH- : una página hacia arriba
    else if (k === KEY.RIGHT) { if (zone === 'cats' && items.data.length) setZone('items'); }
    else if (k === KEY.LEFT) { if (zone === 'items') setZone('cats'); else setZone('tabs'); }
    else if (k === KEY.OK) {
      if (zone === 'cats') { goItems = true; loadItems(); if (items.data.length) { goItems = false; setZone('items'); } return; }
      activate();
    }
    else if (k === KEY.RED && zone === 'items') {
      var f = items.cur(); if (f) { toggleFav(f); items.draw(); }
    }
    else if (isBack) {
      if (zone === 'items') {
        if (stack.length) { var s = stack.pop(); items.set(s.data, s.focus); hint(); updateInfo(); }
        else setZone('cats');
      } else setZone('tabs');
    }
    function after() {
      if (L === cats) { if (TABS[tabIdx].list) loadItemsSoon(); } else updateInfo();
    }
  }

  /* ---------------- Reproductor ---------------- */
  var v, pl = null, tmrOsd, wd = null, wdLast = -1, wdMiss = 0, lastSave = 0;

  function play(list, idx) {
    pl = { list: list, idx: idx, alt: 0 }; v.muted = false;
    show('player'); buildCtrls(); start();
  }
  function start() {
    clearTimeout(sk.tmr); sk.tmr = 0;
    var it = pl.list[pl.idx]; pl.err = 0;
    $('spin').classList.remove('hidden');
    $('osd-title').textContent = it.name;
    $('osd-sub').textContent = it.kind === 'live' ? '● EN VIVO' : '';
    $('bar-fill').style.width = '0';
    $('tl').style.display = it.kind === 'live' ? 'none' : '';
    $('bar-knob').style.left = '0'; $('t-cur').textContent = '0:00'; $('t-end').textContent = '0:00'; $('osd-q').textContent = '';
    v.src = streamUrl(it, pl.alt);
    v.defaultPlaybackRate = v.playbackRate = it.kind === 'live' ? 1 : rates[rateI];
    var p = v.play(); if (p && p.catch) p.catch(function () {});
    osd();
    clearInterval(wd); wdLast = -1; wdMiss = 0;
    if (it.kind === 'live') wd = setInterval(watchdog, 5000);
  }
  // Si un canal en vivo se congela 15 s, se reconecta solo.
  function watchdog() {
    if (v.paused) return;
    if (v.currentTime === wdLast) { if (++wdMiss >= 3) { wdMiss = 0; start(); } }
    else { wdLast = v.currentTime; wdMiss = 0; }
  }
  function osd() {
    $('osd').classList.remove('hidden'); clock(); updateTimes(); refreshCtrls();
    clearTimeout(tmrOsd);
    tmrOsd = setTimeout(function () { if (!v.paused) $('osd').classList.add('hidden'); }, 5000);   // en pausa no se oculta
  }
  function stopPlayer() {
    clearTimeout(sk.tmr); sk.tmr = 0;
    var it = pl && pl.list[pl.idx];
    if (it && it.kind !== 'live' && v.duration) savePos(it, v.currentTime, v.duration);
    clearInterval(wd); clearTimeout(tmrOsd);
    v.pause(); v.removeAttribute('src'); v.load();   // libera el decodificador
    pl = null; show('main'); setZone(zone === 'tabs' ? 'cats' : zone); items.draw();
  }
  function zap(d) {
    jump(pl.idx + d);
  }
  function fmt(s) {
    s = Math.floor(s || 0); var h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60;
    return (h ? h + ':' : '') + (m < 10 && h ? '0' : '') + m + ':' + (x < 10 ? '0' : '') + x;
  }
  function initPlayer() {
    v = $('video');
    v.addEventListener('playing', function () { $('spin').classList.add('hidden'); if (pl) { refreshCtrls(); checkAudio(); } });
    v.addEventListener('pause', function () { if (pl) { refreshCtrls(); osd(); } });
    v.addEventListener('play', function () { if (pl) refreshCtrls(); });
    $('player').addEventListener('click', function () { if (pl) { if (osdOn() && !v.paused) $('osd').classList.add('hidden'); else osd(); } });
    $('bar').addEventListener('click', function (ev) {
      ev.stopPropagation();
      if (!pl || !v.duration || !isFinite(v.duration)) return;
      clearTimeout(sk.tmr); sk.tmr = 0;
      v.currentTime = v.duration * (ev.offsetX / this.clientWidth); osd();
    });
    v.addEventListener('waiting', function () { $('spin').classList.remove('hidden'); });
    v.addEventListener('loadedmetadata', function () {
      var it = pl && pl.list[pl.idx];
      if (it && it.kind !== 'live') {
        var p = pos[it.kind + it.id];
        if (p && p < v.duration - 60) v.currentTime = p;
      }
      if (pl) { buildCtrls(true); showTag(); }
      // Diagnóstico: cuántas pistas expone la TV (si subtítulos = 0 el botón CC no se muestra)
      if (it && it.kind !== 'live') setTimeout(function () {
        if (pl && pl.list[pl.idx] === it) toast('Pistas · audio: ' + arr(v.audioTracks).length + ' · subtítulos: ' + subs().length);
      }, 2500);
    });
    v.addEventListener('resize', showTag);
    // Las pistas de texto pueden detectarse después de loadedmetadata: se reconstruyen los botones al aparecer
    try { if (v.textTracks && v.textTracks.addEventListener) v.textTracks.addEventListener('addtrack', function () { if (pl) buildCtrls(true); }); } catch (e) {}
    v.addEventListener('timeupdate', function () {
      var it = pl && pl.list[pl.idx];
      if (!it || it.kind === 'live' || !v.duration) return;
      if (sk.tmr) return;
      var pct = (v.currentTime / v.duration * 100) + '%';
      $('bar-fill').style.width = pct; $('bar-knob').style.left = pct;
      if (!$('osd').classList.contains('hidden')) updateTimes();
      var n = Date.now(); if (n - lastSave > 20000) { lastSave = n; savePos(it, v.currentTime, v.duration); }
    });
    v.addEventListener('ended', function () {
      var it = pl && pl.list[pl.idx];
      if (it && it.kind === 'ep' && pl.idx < pl.list.length - 1) zap(1); else if (pl) stopPlayer();
    });
    v.addEventListener('error', function () {
      if (!pl) return;
      var it = pl.list[pl.idx];
      if (it.kind === 'live' && !pl.alt) { pl.alt = 1; start(); return; }   // reintento con .ts
      $('spin').classList.add('hidden');
      var c = v.error ? v.error.code : '?';
      $('osd-sub').textContent = 'No se pudo reproducir (código ' + c + '). ' + streamUrl(it, pl.alt).replace(/\/[^\/]*\/[^\/]*\/(\d+)/, '/***/***/$1') + ' · OK: reintentar · Atrás: volver'; pl.err = 1;
      $('osd').classList.remove('hidden'); clearTimeout(tmrOsd);
    });
  }
  /* ---- Controles en pantalla ---- */
  var ctrls = [], ctrlIdx = 0;
  function osdOn() { return !$('osd').classList.contains('hidden'); }
  // Salto acumulativo: pulsaciones seguidas en la misma dirección suman y aceleran (x1, x3, x6);
  // se muestra el destino en la barra y se aplica al soltar (0,6 s sin pulsar).
  var sk = { tgt: null, delta: 0, n: 0, dir: 0, tmr: 0 };
  function seekPaint() {
    var pct = (sk.tgt / v.duration * 100) + '%';
    $('bar-fill').style.width = pct; $('bar-knob').style.left = pct;
    $('t-cur').textContent = fmt(sk.tgt);
  }
  function seek(d) {
    if (!v.duration || !isFinite(v.duration)) return;
    var dir = d < 0 ? -1 : 1;
    if (!sk.tmr || dir !== sk.dir) { sk.tgt = v.currentTime; sk.delta = 0; sk.n = 0; }
    sk.dir = dir; sk.n++;
    var step = Math.abs(d) * (sk.n < 4 ? 1 : sk.n < 8 ? 3 : 6);
    var t = Math.max(0, Math.min(v.duration - 1, sk.tgt + dir * step));
    sk.delta += t - sk.tgt; sk.tgt = t;
    clearTimeout(sk.tmr);
    sk.tmr = setTimeout(function () {
      sk.tmr = 0; if (pl) v.currentTime = sk.tgt; osd();
    }, 600);
    var a = Math.round(Math.abs(sk.delta)), tx = a >= 60 ? fmt(a) : a + ' s';
    toast((sk.delta < 0 ? '◀◀ −' : '▶▶ +') + tx + '  ·  ' + fmt(sk.tgt));
    osd(); seekPaint();
  }
  function togglePlay() { if (v.paused) { var p = v.play(); if (p && p.catch) p.catch(function () {}); } else v.pause(); osd(); }
  var rates = [1, 1.25, 1.5, 2, 0.75], rateI = 0, fitI = 0, tmrToast, tmrNum;
  var FITS = [['contain', 'Ajuste: Original'], ['cover', 'Ajuste: Zoom'], ['fill', 'Ajuste: Estirar']];
  function toast(m) {
    var t = $('toast'); t.textContent = m; t.classList.remove('hidden');
    clearTimeout(tmrToast); tmrToast = setTimeout(function () { t.classList.add('hidden'); }, 1800);
  }
  function arr(l) { var o = []; if (l) for (var i = 0; i < l.length; i++) o.push(l[i]); return o; }
  function tname(t, i) { return t.label || t.language || ('Pista ' + (i + 1)); }
  function subs() { return arr(v.textTracks).filter(function (t) { return t.kind === 'subtitles' || t.kind === 'captions'; }); }
  function quality() {
    var h = v.videoHeight; if (!h) return '';
    return h >= 2000 ? '4K' : h >= 1000 ? 'FHD' : h >= 700 ? 'HD' : 'SD';
  }
  function showTag() {
    if (!pl || pl.err) return;
    var it = pl.list[pl.idx];
    $('osd-q').textContent = quality();
    if (it.kind === 'live') $('osd-sub').textContent = '● EN VIVO';
  }
  // Si pasan 6 s reproduciendo y el navegador no produjo audio, avisa (p. ej. AC3 en Chrome de escritorio).
  var tmrAud;
  // Solo fiable en navegadores de escritorio: en la TV el audio lo decodifica el hardware y el
  // contador siempre marca 0 (falso positivo), así que allí no se comprueba.
  function checkAudio() {
    clearTimeout(tmrAud);
    if (IS_TV) return;
    tmrAud = setTimeout(function () {
      if (!pl || v.paused || v.muted || v.currentTime < 3) return;
      if (v.webkitAudioDecodedByteCount === 0) {
        $('osd-sub').textContent = 'Sin audio: este dispositivo no decodifica el códec (AC3/DTS/TrueHD según el equipo). Prueba el botón Audio.';
        osd();
      }
    }, 6000);
  }
  function jump(n) {
    if (n < 0 || n >= pl.list.length || n === pl.idx) return;
    pl.last = pl.idx; pl.idx = n; pl.alt = 0; buildCtrls(); start();
  }
  function cycleAudio() {
    var a = arr(v.audioTracks);
    if (a.length < 2) { toast('Esta película tiene una sola pista de audio'); return; }
    var cur = 0; a.forEach(function (t, i) { if (t.enabled) cur = i; });
    var n = (cur + 1) % a.length; a.forEach(function (t, i) { t.enabled = i === n; });
    toast('Audio: ' + tname(a[n], n)); checkAudio();
  }
  function cycleSubs() {
    var s = subs(), cur = -1; s.forEach(function (t, i) { if (t.mode === 'showing') cur = i; });
    var n = cur + 1 >= s.length ? -1 : cur + 1;
    s.forEach(function (t, i) { t.mode = i === n ? 'showing' : 'disabled'; });
    toast(n < 0 ? 'Subtítulos: desactivados' : 'Subtítulos: ' + tname(s[n], n));
  }
  var ICONS = {
    play: 'M8 5v14l11-7z', pause: 'M6 5h4v14H6zM14 5h4v14h-4z',
    prev: 'M6 6h2v12H6zM9.5 12L18 18V6z', next: 'M16 6h2v12h-2zM6 18l8.5-6L6 6z',
    rw: 'M11 18V6l-8.5 6zM11.5 12l8.5 6V6z', ff: 'M4 18l8.5-6L4 6zM13 6v12l8.5-6z',
    last: 'M12 5V1L7 6l5 5V7c3.3 0 6 2.7 6 6s-2.7 6-6 6-6-2.7-6-6H4c0 4.4 3.6 8 8 8s8-3.6 8-8-3.6-8-8-8z',
    star: 'M12 17.3L18.2 21l-1.6-7L22 9.2l-7.2-.6L12 2 9.2 8.6 2 9.2 7.5 14 5.8 21z',
    aspect: 'M19 12h-2v3h-3v2h5v-5zM7 9h3V7H5v5h2V9zm14-6H3a2 2 0 00-2 2v14a2 2 0 002 2h18a2 2 0 002-2V5a2 2 0 00-2-2zm0 16H3V5h18v14z',
    audio: 'M12 3v10.6A4 4 0 1014 17V7h4V3z',
    cc: 'M19 4H5a2 2 0 00-2 2v12a2 2 0 002 2h14a2 2 0 002-2V6a2 2 0 00-2-2zm-8 7H9.5v-.5h-2v3h2V13H11v1a1 1 0 01-1 1H7a1 1 0 01-1-1v-4a1 1 0 011-1h3a1 1 0 011 1zm7 0h-1.5v-.5h-2v3h2V13H18v1a1 1 0 01-1 1h-3a1 1 0 01-1-1v-4a1 1 0 011-1h3a1 1 0 011 1z',
    vol: 'M3 9v6h4l5 5V4L7 9zm13.5 3A4.5 4.5 0 0014 8v8a4.5 4.5 0 002.5-4z',
    mute: 'M16.5 12A4.5 4.5 0 0014 8v2.2l2.4 2.4zm2.5 0c0 .9-.2 1.8-.5 2.6l1.5 1.5A9 9 0 0021 12c0-4.3-3-7.9-7-8.8v2.1c2.9.9 5 3.500 5 6.700zM4.3 3L3 4.300 7.700 9H3v6h4l5 5v-6.700l4.300 4.300c-.7.500-1.400.900-2.300 1.200v2.100a9 9 0 003.700-1.800l2 2 1.300-1.300-9-9zM12 4L9.900 6.100 12 8.200z',
    home: 'M10 20v-6h4v6h5v-8h3L12 3 2 12h3v8z',
    back: 'M20 11H7.800l5.600-5.600L12 4l-8 8 8 8 1.400-1.400L7.800 13H20z'
  };
  function icn(k) {
    if (k.indexOf('txt:') === 0) return '<b>' + k.slice(4) + '</b>';
    // 'last' (recargar/último canal): el aro está centrado en y=13 y la punta de flecha sube hasta y=1;
    // se sube 1 unidad para que el aro (lo que el ojo toma como centro) quede en y=12
    return '<svg viewBox="0 0 24 24"><path d="' + ICONS[k] + '"' + (k === 'last' ? ' transform="translate(0 -1)"' : '') + '/></svg>';
  }
  function buildCtrls(keep) {
    var it = pl.list[pl.idx], list = [], multi = pl.list.length > 1, old = ctrlIdx, live = it.kind === 'live';
    function C(g, i, t, f, o) { var c = { g: g, i: i, t: t, f: f }; if (o) for (var k in o) c[k] = o[k]; list.push(c); }
    // Salida: grupo aparte, en el extremo izquierdo (lejos de los controles de reproducción)
    C('l', 'back', 'Volver', stopPlayer, { exit: 1 });
    C('l', 'home', 'Menú principal', function () { stopPlayer(); setZone('tabs'); }, { exit: 1 });
    if (live) {
      C('c', 'prev', 'Canal anterior', function () { jump(pl.idx - 1); });
      if (pl.last !== undefined) C('c', 'last', 'Último canal', function () { jump(pl.last); });
      C('c', 'next', 'Canal siguiente', function () { jump(pl.idx + 1); });
      C('r', 'star', function () { return favIdx(it) >= 0 ? 'Quitar favorito' : 'Añadir favorito'; },
        function () { toggleFav(it); }, { on: function () { return favIdx(it) >= 0; } });
    } else {
      if (it.kind === 'ep' && multi) C('c', 'prev', 'Episodio anterior', function () { jump(pl.idx - 1); });
      C('c', 'rw', 'Atrasar 10 s', function () { seek(-10); });
      C('c', function () { return v.paused ? 'play' : 'pause'; }, function () { return v.paused ? 'Reproducir' : 'Pausa'; }, togglePlay, { main: 1 });
      C('c', 'ff', 'Adelantar 10 s', function () { seek(10); });
      if (it.kind === 'ep' && multi) C('c', 'next', 'Episodio siguiente', function () { jump(pl.idx + 1); });
      var fv = it.kind === 'ep' ? it.ser : it;
      if (fv) C('r', 'star', function () { return favIdx(fv) >= 0 ? 'Quitar de favoritos' : 'Añadir ' + (it.kind === 'ep' ? 'serie ' : '') + 'a favoritos'; },
        function () { toggleFav(fv); toast(favIdx(fv) >= 0 ? 'Añadido a favoritos' : 'Quitado de favoritos'); }, { on: function () { return favIdx(fv) >= 0; } });
      C('r', function () { return 'txt:' + rates[rateI] + 'x'; }, 'Velocidad', function () {
        rateI = (rateI + 1) % rates.length; v.playbackRate = v.defaultPlaybackRate = rates[rateI]; toast('Velocidad ' + rates[rateI] + 'x'); });
    }
    C('r', 'aspect', function () { return FITS[fitI][1]; }, function () {
      fitI = (fitI + 1) % FITS.length; v.style.objectFit = FITS[fitI][0]; toast(FITS[fitI][1]); });
    if (!live) C('r', 'audio', 'Audio', cycleAudio);
    if (subs().length) C('r', 'cc', 'Subtítulos', cycleSubs);
    C('r', function () { return v.muted ? 'mute' : 'vol'; }, function () { return v.muted ? 'Activar sonido' : 'Silenciar'; },
      function () { v.muted = !v.muted; toast(v.muted ? 'Silenciado' : 'Sonido activado'); });
    ctrls = list; ctrlIdx = 0;
    if (keep) ctrlIdx = Math.min(old, list.length - 1);
    else { for (var i = list.length - 1; i >= 0; i--) if (list[i].g === 'c') ctrlIdx = i;
      for (var i2 = 0; i2 < list.length; i2++) if (list[i2].main) ctrlIdx = i2; }
    $('cl').innerHTML = ''; $('cc').innerHTML = ''; $('cr').innerHTML = '';
    list.forEach(function (c, i) {
      var d = document.createElement('div'); c.el = d;
      d.addEventListener('click', function (ev) { ev.stopPropagation(); ctrlIdx = i; c.f(); if (pl) { refreshCtrls(); osd(); } });
      $(c.g === 'c' ? 'cc' : c.g === 'l' ? 'cl' : 'cr').appendChild(d);
    });
    refreshCtrls();
  }
  function refreshCtrls() {
    for (var i = 0; i < ctrls.length; i++) {
      var c = ctrls[i], ic = typeof c.i === 'function' ? c.i() : c.i, t = typeof c.t === 'function' ? c.t() : c.t, key = ic + '|' + t;
      if (c._k !== key) { c._k = key; c.el.innerHTML = icn(ic) + '<span class="lb">' + t + '</span>'; }
      c.el.className = 'cbtn' + (c.main ? ' main' : '') + (c.exit ? ' exit' : '') + (c.on && c.on() ? ' on' : '') + (i === ctrlIdx ? ' focus' : '');
    }
    var big = $('bigplay'), paused = v.paused && pl && pl.list[pl.idx].kind !== 'live';
    big.classList.toggle('hidden', !paused);
    if (paused) big.innerHTML = icn('pause');
  }
  function updateTimes() {
    if (!v.duration || !isFinite(v.duration)) return;
    $('t-cur').textContent = fmt(sk.tmr ? sk.tgt : v.currentTime); $('t-end').textContent = fmt(v.duration);
  }
  function clock() { var d = new Date(), m = d.getMinutes(); $('osd-clock').textContent = d.getHours() + ':' + (m < 10 ? '0' : '') + m; }

  function playerKey(e) {
    var k = e.keyCode, it = pl.list[pl.idx], live = it.kind === 'live', vis = osdOn();
    if (k === KEY.BACK || k === KEY.ESC || k === KEY.TZ_BACK || k === KEY.BS || k === KEY.STOP) { stopPlayer(); return; }
    if (pl.err && k === KEY.OK) { pl.alt = 0; start(); return; }
    if (live && ((k >= 48 && k <= 57) || (k >= 96 && k <= 105))) {      // salto por número de canal
      pl.num = (pl.num || '') + String(k >= 96 ? k - 96 : k - 48);
      toast('Canal ' + pl.num); osd();
      clearTimeout(tmrNum);
      tmrNum = setTimeout(function () {
        if (!pl) return;
        var n = parseInt(pl.num, 10) - 1; pl.num = '';
        if (n >= 0 && n < pl.list.length) jump(n); else toast('Canal inexistente');
      }, 1800);
      return;
    }
    // Teclas multimedia del mando: siempre actúan directo
    if (k === KEY.PLAY || k === KEY.PAUSE) { togglePlay(); return; }
    if (k === KEY.FF) { if (live) osd(); else seek(30); return; }
    if (k === KEY.RW) { if (live) osd(); else seek(-30); return; }
    if (k === KEY.CHUP) { if (live || it.kind === 'ep') zap(1); return; }     // CH+ : siguiente canal
    if (k === KEY.CHDN) { if (live || it.kind === 'ep') zap(-1); return; }    // CH- : canal anterior
    if (k === KEY.UP || k === KEY.DOWN) { if (live || it.kind === 'ep') zap(k === KEY.UP ? -1 : 1); else osd(); return; }
    if (!vis) {                       // menú oculto: muéstralo; izq/der buscan directo en películas
      if (!live && k === KEY.LEFT) seek(-10);
      else if (!live && k === KEY.RIGHT) seek(10);
      else osd();
      return;
    }
    if (k === KEY.LEFT) { if (ctrlIdx > 0) ctrlIdx--; refreshCtrls(); osd(); }
    else if (k === KEY.RIGHT) { if (ctrlIdx < ctrls.length - 1) ctrlIdx++; refreshCtrls(); osd(); }
    else if (k === KEY.OK) {
      var cb = ctrls[ctrlIdx];
      if (cb.exit && !(cb._arm && Date.now() - cb._arm < 2500)) { cb._arm = Date.now(); toast('Pulsa OK otra vez para salir'); osd(); return; }
      cb._arm = 0; cb.f(); if (pl) { refreshCtrls(); osd(); }
    }
  }

  /* ---------------- Login ---------------- */
  function show(s) {
    screen = s;
    ['login', 'main', 'player'].forEach(function (n) { $(n).classList.toggle('hidden', n !== s); });
  }
  function doLogin() {
    var s = $('f-server').value.trim(), u = $('f-user').value.trim(), p = $('f-pass').value;
    if (!s || !u || !p) { $('f-msg').textContent = 'Completa todos los campos'; return; }
    if (!/^https?:\/\//i.test(s)) s = 'http://' + s;
    cfg = { server: s.replace(/\/+$/, ''), user: u, pass: p };
    $('f-msg').textContent = 'Conectando…';
    api({}, function (err, d) {
      if (err) { $('f-msg').textContent = err; return; }
      if (!d || !d.user_info || String(d.user_info.auth) !== '1') { $('f-msg').textContent = 'Credenciales incorrectas'; return; }
      if (d.user_info.status && d.user_info.status !== 'Active') { $('f-msg').textContent = 'Cuenta ' + d.user_info.status; return; }
      jset('cfg', cfg); enterMain();
    });
  }
  var loginOrder = ['f-server', 'f-user', 'f-pass', 'f-go'];
  function loginKey(e) {
    if (e.keyCode === KEY.BACK) { e.preventDefault(); window.close(); return; }   // Atrás en el login = salir
    var cur = document.activeElement ? document.activeElement.id : '', i = loginOrder.indexOf(cur);
    if (e.keyCode === KEY.DOWN || (e.keyCode === KEY.OK && cur !== 'f-go' && !IS_TV)) {
      e.preventDefault(); $(loginOrder[Math.min(loginOrder.length - 1, i + 1)]).focus();
    } else if (e.keyCode === KEY.UP) {
      e.preventDefault(); $(loginOrder[Math.max(0, i - 1)]).focus();
    } else if (e.keyCode === KEY.OK && cur === 'f-go') { e.preventDefault(); doLogin(); }
  }

  function enterMain() {
    show('main'); tabIdx = 0; zone = 'cats'; setZone('cats'); openTab(0);
  }

  /* ---------------- Escala adaptable ---------------- */
  // 1rem = 10px en 1920x1080. En pantallas pequeñas se limita para que el texto siga legible.
  function fit() {
    var w = window.innerWidth, h = window.innerHeight, s;
    if (w >= 1000) s = Math.min(w / 1920, h / 1080);
    else s = Math.max(0.6, Math.min(1, w / 640)) * 0.9;
    s = Math.max(0.45, s);
    document.documentElement.style.fontSize = (10 * s) + 'px';
    ROW = Math.round(6 * 10 * s);
    if (cats) { cats.relayout(); items.relayout(); }
  }
  var tmrFit;
  window.addEventListener('resize', function () { clearTimeout(tmrFit); tmrFit = setTimeout(fit, 100); });
  fit();

  /* ---------------- Arranque ---------------- */
  // Botón Atrás (461): lo gestiona la app. La plataforma no debe retroceder en el historial ni cerrar la app.
  var lastBack = 0;
  function onKey(e0) {
    var e = e0;
    // Los mandos LG (webOS) envían 33/34 para CH+/CH-; otras plataformas 427/428. Se aceptan ambos.
    if (e0.keyCode === 33 || e0.keyCode === 34) {
      e = { keyCode: e0.keyCode === 33 ? KEY.CHUP : KEY.CHDN, preventDefault: function () { e0.preventDefault(); } };
    }
    if (e.keyCode === KEY.BACK) lastBack = Date.now();
    if (screen === 'login') { loginKey(e); return; }
    if (screen === 'main' && zone === 'kb') { e.preventDefault(); kbKey(e); return; }
    if (screen === 'main' && zone === 'search') { searchKey(e); return; }   // el input necesita las teclas de texto
    e.preventDefault();
    if (screen === 'player') playerKey(e); else mainKey(e);
  }
  document.addEventListener('keydown', onKey);
  document.addEventListener('keyup', function (e) {
    if (e.keyCode === KEY.BACK) { e.preventDefault(); e.stopPropagation(); }
  });
  // Respaldo: si webOS igualmente convierte el Atrás en navegación de historial, se vuelve a apilar un
  // estado y se trata como un Atrás normal de la app (sin duplicar el que ya manejó keydown).
  try { history.pushState({ a: 1 }, '', window.location.href); } catch (err) {}
  window.addEventListener('popstate', function () {
    try { history.pushState({ a: 1 }, '', window.location.href); } catch (err) {}
    if (Date.now() - lastBack < 500) return;
    lastBack = Date.now();
    if (!window.appBack()) window.close();
  });
  // true si la app gestionó el Atrás internamente; false = estamos en el inicio y se puede salir.
  window.appBack = function () {
    if (screen === 'login' || (screen === 'main' && zone === 'tabs')) return false;
    onKey({ keyCode: KEY.BACK, preventDefault: function () {} });
    return true;
  };

  window.addEventListener('load', function () {
    cats = new VList($('cats')); items = new VList($('items')); fit();
    q = $('q'); if (USE_KB) q.readOnly = true;
    $('ver').textContent = 'v1.0.20';
    var lv = document.createElement('div'); lv.className = 'ver-login'; lv.textContent = $('ver').textContent; $('login').appendChild(lv);
    // Rueda del Magic Remote / ratón: mueve el foco de la lista bajo el puntero (3 filas por paso).
    [['cats', cats], ['items', items]].forEach(function (p) {
      $(p[0]).addEventListener('wheel', function (e) {
        if (screen !== 'main' || !e.deltaY) return;
        e.preventDefault();
        if (zone !== p[0]) { if (!p[1].data.length) return; setZone(p[0]); }
        if (p[1].move(e.deltaY > 0 ? 3 : -3)) {
          if (p[1] === cats) { if (TABS[tabIdx].list) loadItemsSoon(); } else updateInfo();
        }
      }, { passive: false });
    });
    items.num = true; items.isFav = function (it) { return favIdx(it) >= 0; };
    // El teclado en pantalla de la LG no siempre dispara 'input' al escribir: se escuchan varios
    // eventos y además se revisa el contenido del campo cada 300 ms mientras se está en el buscador.
    ['input', 'keyup', 'change', 'blur', 'compositionend'].forEach(function (ev) {
      q.addEventListener(ev, function () { pollQ(true); });
    });
    setInterval(function () { pollQ(false); }, 300);
    q.addEventListener('focus', function () {            // clic/táctil directo en el buscador
      if (zone === 'search' || zone === 'kb') return;
      if (USE_KB) { setZone('kb'); return; }
      zone = 'search'; cats.active = items.active = false; cats.draw(); items.draw(); paintTabs();
    });
    buildTabs(); initPlayer(); wireClicks();
    $('f-go').addEventListener('click', doLogin);
    if (cfg) { $('f-server').value = cfg.server; $('f-user').value = cfg.user; $('f-pass').value = cfg.pass || ''; }
    if (cfg && cfg.pass) {
      api({}, function (err, d) {
        if (!err && d && d.user_info && String(d.user_info.auth) === '1') enterMain();
        else { show('login'); $('f-msg').textContent = err || 'Sesión expirada'; $('f-go').focus(); }
      });
    } else { show('login'); $('f-server').focus(); }
  });
})();
