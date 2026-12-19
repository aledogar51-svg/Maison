/* Éditeur de schéma (réseau internet, tableau électrique, nourrice d'eau).
   Même principe pour les trois : des appareils dessinés, reliés par des liaisons. */
import { ICONS, ATTR } from './icons.js';

const COL = { temp: { c: '#ff8a00', n: 'Temporaire' }, check: { c: '#e6261f', n: 'À vérifier' }, ok: { c: '#00a05a', n: 'Configuré' }, other: { c: '#8a3ffc', n: 'Autre' } };
const LINKS = {
  internet: { cable: { n: 'Câble Ethernet', c: 'var(--ink)', w: 3.5 }, wifi: { n: 'Wi-Fi', c: '#0a5cff', w: 2.5, dash: true } },
  elec: { cable: { n: 'Câble', c: '#BA7517', w: 3.5 } },
  eau: { ef: { n: 'Eau froide', c: '#378ADD', w: 5 }, ec: { n: 'Eau chaude', c: '#D85A30', w: 5 } },
};
const FIELDS = {
  internet: [['ip', 'Adresse IP / MAC']],
  elec: [['calibre', 'Calibre (A)'], ['section', 'Section du câble (mm²)'], ['repere', 'Repère sur le tableau']],
  eau: [['diametre', 'Diamètre du tuyau'], ['repere', 'Repère']],
};
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export class Editor {
  constructor(root, kind, api) {
    this.root = root; this.kind = kind; this.api = api;   // api: { get(), set(net), changed() }
    this.I = ICONS[kind]; this.L = LINKS[kind];
    this.sel = null; this.multi = new Set(); this.tool = 'sel'; this.linkFrom = null; this.hist = []; this.Z = 1; this.multiTap = false; this.hl = new Set(); this.hlNodes = new Set(); this.hlLinks = new Set();
    this.build();
  }
  get S() { return this.api.get(); }
  build() {
    const linkBtns = Object.entries(this.L).map(([k, v]) => `<button type="button" data-tool="${k}">Relier : ${esc(v.n.toLowerCase())}</button>`).join('');
    this.root.innerHTML = `
      <div class="ed-bar">
        <button type="button" data-tool="sel" class="on">Déplacer</button>${linkBtns}
        <button type="button" data-act="multi">Sélection multiple</button>
        <button type="button" data-act="undo">Annuler</button>
        <button type="button" data-act="zo" aria-label="Dézoomer">−</button><button type="button" data-act="zi" aria-label="Zoomer">+</button>
        <button type="button" data-act="fit">Ajuster</button>
      </div>
      <div class="ed-pal">${Object.entries(this.I).map(([k, i]) => `<button type="button" data-t="${k}"><svg viewBox="${i.v}" ${ATTR}>${i.b}</svg><span>${esc(i.n)}</span></button>`).join('')}</div>
      <div class="ed-main"><div class="ed-stage"><svg class="ed-cv" xmlns="http://www.w3.org/2000/svg"></svg></div><div class="ed-side"></div></div>
      <p class="ed-msg" role="status"></p>`;
    this.cv = this.root.querySelector('.ed-cv'); this.stage = this.root.querySelector('.ed-stage'); this.side = this.root.querySelector('.ed-side'); this.msg = this.root.querySelector('.ed-msg');
    this.root.querySelector('.ed-bar').onclick = e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.tool) this.setTool(b.dataset.tool);
      const a = b.dataset.act;
      if (a === 'undo') this.undo(); if (a === 'zi') this.zoom(this.Z + 0.15); if (a === 'zo') this.zoom(this.Z - 0.15); if (a === 'fit') this.fit();
      if (a === 'multi') { this.multiTap = !this.multiTap; b.classList.toggle('on', this.multiTap); this.say(this.multiTap ? 'Touche les appareils à sélectionner, puis fais glisser l\'un d\'eux.' : ''); }
    };
    this.root.querySelector('.ed-pal').onclick = e => {
      const b = e.target.closest('button'); if (!b) return;
      this.push(); const t = b.dataset.t, i = this.I[t];
      const x = Math.round((this.stage.scrollLeft + this.stage.clientWidth / 2) / this.Z - i.w / 2), y = Math.round((this.stage.scrollTop + this.stage.clientHeight / 2) / this.Z - i.h / 2);
      const n = { id: this.nid('n'), t, name: i.n, x: Math.max(0, x), y: Math.max(0, y), qty: 1 };
      this.S.nodes.push(n); this.multi = new Set([n.id]); this.sel = { k: 'n', id: n.id }; this.setTool('sel'); this.commit();
      this.side.querySelector('#f-name')?.select();
    };
    this.bindPointer();
    this.root.addEventListener('keydown', e => {
      if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); this.undo(); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') { e.preventDefault(); this.multi = new Set(this.S.nodes.map(n => n.id)); this.sel = null; this.draw(); }
      else if ((e.key === 'Delete' || e.key === 'Backspace') && (this.sel || this.multi.size)) { e.preventDefault(); this.del(); }
      else if (e.key === 'Escape') { this.multi.clear(); this.sel = null; this.setTool('sel'); }
    });
    this.root.tabIndex = -1;
  }
  say(t) { this.msg.textContent = t || ''; }
  nid(p) { let i = 1; const ids = new Set([...this.S.nodes, ...this.S.links].map(o => o.id)); while (ids.has(p + i)) i++; return p + i; }
  node(id) { return this.S.nodes.find(n => n.id === id); }
  icon(n) { return this.I[n.t] || this.I.autre || Object.values(this.I)[0]; }
  push() { this.hist.push(JSON.stringify(this.S)); if (this.hist.length > 80) this.hist.shift(); }
  undo() { const h = this.hist.pop(); if (!h) { this.say('Rien à annuler.'); return; } this.api.set(JSON.parse(h)); this.sel = null; this.multi.clear(); this.commit(); }
  commit() { this.draw(); this.api.changed(); }
  setTool(t) { this.tool = t; this.linkFrom = null; this.root.querySelectorAll('[data-tool]').forEach(b => b.classList.toggle('on', b.dataset.tool === t)); this.say(t === 'sel' ? '' : 'Touche le premier élément, puis le second.'); this.draw(); }
  size() { let w = 900, h = 600; for (const n of this.S.nodes) { const i = this.icon(n); w = Math.max(w, n.x + i.w + 260); h = Math.max(h, n.y + i.h + 220); } return [w, h]; }
  zoom(z) { this.Z = Math.min(1.8, Math.max(0.3, z)); this.draw(); }
  fit() { let m = 400, mh = 300; for (const n of this.S.nodes) { m = Math.max(m, n.x + this.icon(n).w + 90); mh = Math.max(mh, n.y + this.icon(n).h + 70); } this.zoom(Math.min(1, (this.stage.clientWidth - 8) / m, Math.max(0.45, (this.stage.clientHeight - 8) / mh))); this.stage.scrollTo(0, 0); }
  ctr(n) { const i = this.icon(n); return [n.x + i.w / 2, n.y + i.h / 2]; }
  ends(a, b) {
    const ia = this.icon(a), ib = this.icon(b), [ax, ay] = this.ctr(a), [bx, by] = this.ctr(b);
    const below = x => 32 + (this.sub(x) ? 18 : 0);
    if (!this.horiz(a) && Math.abs(by - ay) > Math.abs(bx - ax) * 0.4) return by > ay ? [ax, a.y + ia.h + below(a), bx, b.y - 4] : [ax, a.y - 4, bx, b.y + ib.h + below(b)];
    return bx > ax ? [a.x + ia.w + 4, ay, b.x - 4, by] : [a.x - 4, ay, b.x + ib.w + 4, by];
  }
  horiz(n) { return n.t === 'disjgen'; }
  isBar(n) { return /^nourrice/.test(n.t); }
  /* Départs d'une nourrice : chaque tuyau part de son propre piquage, et les tracés s'emboîtent sans se croiser. */
  fanRoutes() {
    const out = {}, by = {};
    /* Différentiel : un peigne comme sur un rail. Le tronc sort à droite du différentiel puis dessert chaque disjoncteur par le haut. */
    const comb = {};
    for (const l of this.S.links) { const a = this.node(l.a), b = this.node(l.b); if (a && b && a.t === 'diff' && b.y > a.y + this.icon(a).h / 2) (comb[a.id] ||= []).push([l, b]); }
    for (const id in comb) {
      const a = this.node(id), ia = this.icon(a), sx = a.x + ia.w + 4, sy = Math.round(a.y + ia.h / 2), tx0 = a.x + ia.w + 28;
      const bus = Math.round(Math.min(...comb[id].map(([, b]) => b.y)) - 26);
      for (const [l, b] of comb[id]) { const tx = Math.round(this.ctr(b)[0]); out[l.id] = `${sx},${sy} ${tx0},${sy} ${tx0},${bus} ${tx},${bus} ${tx},${b.y - 4}`; }
    }
    for (const l of this.S.links) { const a = this.node(l.a), b = this.node(l.b); if (a && b && this.isBar(a) && b.y > a.y + this.icon(a).h) (by[a.id] ||= []).push([l, b]); }
    for (const id in by) {
      const a = this.node(id), ia = this.icon(a), list = by[id].sort((p, q) => this.ctr(p[1])[0] - this.ctr(q[1])[0]), n = list.length, sy = a.y + ia.h;
      const tyMin = Math.min(...list.map(([, b]) => b.y - 4)), xs = list.map((_, i) => a.x + 12 + (i + 0.5) * (ia.w - 24) / n), txs = list.map(([, b]) => this.ctr(b)[0]);
      const left = list.map((_, i) => i).filter(i => txs[i] < xs[i] - 3), right = list.map((_, i) => i).filter(i => txs[i] > xs[i] + 3);
      const step = Math.max(6, Math.min(16, (tyMin - 24 - sy) / (Math.max(left.length, right.length) + 1)));
      list.forEach(([l, b], i) => {
        const sx = Math.round(xs[i]), tx = txs[i], ty = b.y - 4;
        let ym = null; const li = left.indexOf(i), ri = right.indexOf(i);
        if (li >= 0) ym = sy + step * (left.length - li); else if (ri >= 0) ym = sy + step * (ri + 1);
        out[l.id] = ym == null ? `${sx},${sy} ${sx},${ty}` : `${sx},${sy} ${sx},${Math.round(ym)} ${tx},${Math.round(ym)} ${tx},${ty}`;
      });
    }
    return out;
  }
  label(n) { return n.name + (n.qty > 1 ? ' (x' + n.qty + ')' : ''); }
  sub(n) {
    if (this.kind === 'elec' && n.calibre) return n.calibre + ' A' + (n.repere ? ' · ' + n.repere : '');
    if (this.kind === 'internet') { const s = [...new Set(this.S.links.filter(l => l.k === 'wifi' && l.a === n.id && l.ssid).map(l => l.ssid + (l.band ? ' · ' + l.band : '')))]; return s.length ? 'Wi-Fi : ' + s.join(', ') : ''; }
    if (this.kind === 'eau' && n.repere) return n.repere;
    return '';
  }
  draw() {
    const [W, H] = this.size(); const Z = this.Z;
    this.cv.setAttribute('viewBox', `0 0 ${W} ${H}`); this.cv.setAttribute('width', W * Z); this.cv.setAttribute('height', H * Z);
    let h = '';
    const fan = this.fanRoutes();
    for (const l of this.S.links) {
      const a = this.node(l.a), b = this.node(l.b); if (!a || !b) continue;
      const [x1, y1, x2, y2] = this.ends(a, b), on = this.sel?.k === 'l' && this.sel.id === l.id, ty = this.L[l.k] || Object.values(this.L)[0], cl = COL[l.col];
      /* Internet : traits droits. Électricité et eau : traits à angle droit, comme un vrai synoptique. */
      let pts = fan[l.id] || `${x1},${y1} ${x2},${y2}`;
      if (!fan[l.id] && this.kind !== 'internet') { const vert = !this.horiz(a) && Math.abs(y2 - y1) >= Math.abs(x2 - x1) * 0.4; if (vert) { const ym = Math.round((y1 + y2) / 2); pts = `${x1},${y1} ${x1},${ym} ${x2},${ym} ${x2},${y2}`; } else { const xm = Math.round((x1 + x2) / 2); pts = `${x1},${y1} ${xm},${y1} ${xm},${y2} ${x2},${y2}`; } }
      const dim = this.hl.size && !this.hlLinks.has(l.id);
      h += `<g data-l="${l.id}" style="cursor:pointer" opacity="${dim ? .15 : 1}"><polyline points="${pts}" fill="none" stroke="${on ? '#ffb400' : 'transparent'}" stroke-opacity="${on ? .45 : 1}" stroke-width="18" stroke-linecap="round" stroke-linejoin="round"/><polyline points="${pts}" fill="none" stroke="${cl ? cl.c : ty.c}" stroke-width="${ty.w + (cl ? 1 : 0)}" ${ty.dash ? 'stroke-dasharray="8 6"' : ''} stroke-linecap="round" stroke-linejoin="round"/></g>`;
    }
    for (const n of this.S.nodes) {
      const i = this.icon(n), on = (this.sel?.k === 'n' && this.sel.id === n.id) || this.multi.has(n.id) || this.linkFrom === n.id, s = this.sub(n);
      const hit = this.hl.has(n.id), dimN = this.hl.size && !this.hlNodes.has(n.id);
      h += `<g data-n="${n.id}" style="cursor:${this.tool === 'sel' ? 'grab' : 'crosshair'}" opacity="${dimN ? .25 : 1}">${hit ? `<rect x="${n.x - 16}" y="${n.y - 14}" width="${i.w + 32}" height="${i.h + (s ? 62 : 46)}" rx="14" fill="#ffb400" fill-opacity=".3" stroke="#ffb400" stroke-width="4"/>` : ''}${on ? `<rect x="${n.x - 8}" y="${n.y - 8}" width="${i.w + 16}" height="${i.h + 16}" rx="10" fill="none" stroke="${this.linkFrom === n.id ? '#ffb400' : '#e6261f'}" stroke-width="2.5" stroke-dasharray="5 4"/>` : ''}<rect x="${n.x}" y="${n.y}" width="${i.w}" height="${i.h}" fill="transparent"/><svg x="${n.x}" y="${n.y}" width="${i.w}" height="${i.h}" viewBox="${i.v}" ${ATTR}>${i.b}</svg><text x="${n.x + i.w / 2}" y="${this.isBar(n) ? n.y - 8 : n.y + i.h + 22}" text-anchor="middle" font-size="16" font-weight="600" fill="var(--ink)">${esc(this.label(n))}</text>${s ? `<text x="${n.x + i.w / 2}" y="${n.y + i.h + 40}" text-anchor="middle" font-size="13" fill="var(--muted)">${esc(s)}</text>` : ''}</g>`;
    }
    if (this.band) { const b = this.band; h += `<rect x="${Math.min(b.x0, b.x1)}" y="${Math.min(b.y0, b.y1)}" width="${Math.abs(b.x1 - b.x0)}" height="${Math.abs(b.y1 - b.y0)}" fill="#0a5cff" fill-opacity=".08" stroke="#0a5cff" stroke-width="1.5" stroke-dasharray="6 4"/>`; }
    this.cv.innerHTML = h; this.props();
  }
  props() {
    const p = this.side;
    if (this.multi.size > 1) { p.innerHTML = `<h3>${this.multi.size} éléments sélectionnés</h3><p class="hint">Fais glisser l'un d'eux pour les déplacer ensemble.</p><div class="row"><button type="button" id="m-del">Supprimer</button></div>`; p.querySelector('#m-del').onclick = () => this.del(); return; }
    if (!this.sel) { p.innerHTML = `<p class="hint">Touche un élément ou une liaison pour le modifier. Pour relier deux éléments, choisis « Relier » puis touche-les l'un après l'autre. Pour en déplacer plusieurs : cadre à la souris, Maj+clic, ou « Sélection multiple ».</p>`; return; }
    const field = (id, lab, val, type = 'text') => `<label for="${id}">${lab}</label><input id="${id}" type="${type}" value="${esc(val)}" autocomplete="off">`;
    const sel = (id, lab, opts, val) => `<label for="${id}">${lab}</label><select id="${id}">${opts.map(([v, t]) => `<option value="${esc(v)}"${v === (val || '') ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select>`;
    const bind = (obj, map) => { for (const [id, k] of map) { const el = p.querySelector('#' + id); if (!el) continue; if (el.tagName === 'SELECT') el.onchange = e => { this.push(); obj[k] = e.target.value; this.commit(); }; else { el.onfocus = () => this.push(); el.oninput = e => { obj[k] = el.type === 'number' ? Math.max(1, parseInt(e.target.value) || 1) : e.target.value; this.keepFocus(); }; } } };
    if (this.sel.k === 'n') {
      const n = this.node(this.sel.id); if (!n) { this.sel = null; return this.props(); }
      p.innerHTML = field('f-name', 'Nom', n.name) + field('f-qty', 'Quantité', n.qty || 1, 'number') +
        sel('f-type', 'Type', Object.entries(this.I).map(([k, i]) => [k, i.n]), n.t) +
        FIELDS[this.kind].map(([k, lab]) => field('f-' + k, lab, n[k] || '')).join('') +
        `<label for="f-note">Note</label><textarea id="f-note" rows="3">${esc(n.note || '')}</textarea>` +
        `<div class="row"><button type="button" id="f-dup">Dupliquer</button><button type="button" id="f-del">Supprimer</button></div>`;
      bind(n, [['f-name', 'name'], ['f-qty', 'qty'], ['f-type', 't'], ['f-note', 'note'], ...FIELDS[this.kind].map(([k]) => ['f-' + k, k])]);
      p.querySelector('#f-dup').onclick = () => { this.push(); const c = { ...n, id: this.nid('n'), x: n.x + 40, y: n.y + 40 }; this.S.nodes.push(c); this.sel = { k: 'n', id: c.id }; this.multi = new Set([c.id]); this.commit(); };
      p.querySelector('#f-del').onclick = () => this.del();
      return;
    }
    const l = this.S.links.find(x => x.id === this.sel.id); if (!l) { this.sel = null; return this.props(); }
    const wifi = this.kind === 'internet' && l.k === 'wifi';
    p.innerHTML = `<h3>${esc(this.node(l.a)?.name)} ↔ ${esc(this.node(l.b)?.name)}</h3>` +
      sel('l-k', 'Type de liaison', Object.entries(this.L).map(([k, v]) => [k, v.n]), l.k) +
      sel('l-col', 'Couleur de la liaison', [['', 'Normale'], ...Object.entries(COL).map(([k, v]) => [k, v.n])], l.col) +
      (wifi ? field('l-ssid', 'Nom du réseau (SSID)', l.ssid || '') +
        `<label for="l-pwd">Mot de passe</label><div class="pw"><input id="l-pwd" class="secret" type="text" value="${esc(l.pwd || '')}" autocomplete="off" autocapitalize="off" spellcheck="false"><button type="button" id="l-eye">Afficher</button></div>` +
        sel('l-band', 'Bande', [['', '—'], ['2,4 GHz', '2,4 GHz'], ['5 GHz', '5 GHz'], ['2,4 + 5 GHz (auto)', '2,4 + 5 GHz (auto)']], l.band) +
        field('l-ch', 'Canal', l.ch || '') + sel('l-sec', 'Sécurité', [['', '—'], ['WPA2', 'WPA2'], ['WPA2/WPA3', 'WPA2/WPA3'], ['WPA3', 'WPA3']], l.sec)
        : field('l-port', this.kind === 'internet' ? 'Port / câble' : this.kind === 'elec' ? 'Câble (section, longueur)' : 'Tuyau (diamètre, matière)', l.port || '')) +
      `<label for="l-note">Note</label><textarea id="l-note" rows="2">${esc(l.note || '')}</textarea>` +
      `<div class="row"><button type="button" id="l-del">Supprimer</button>${wifi ? '<button type="button" id="l-copy">Copier le mot de passe</button><button type="button" id="l-all">Appliquer à ses autres liaisons Wi-Fi</button>' : ''}</div>`;
    bind(l, [['l-k', 'k'], ['l-col', 'col'], ['l-ssid', 'ssid'], ['l-pwd', 'pwd'], ['l-band', 'band'], ['l-ch', 'ch'], ['l-sec', 'sec'], ['l-port', 'port'], ['l-note', 'note']]);
    p.querySelector('#l-del').onclick = () => this.del();
    if (wifi) {
      p.querySelector('#l-eye').onclick = e => { const i = p.querySelector('#l-pwd'); i.classList.toggle('secret'); e.target.textContent = i.classList.contains('secret') ? 'Afficher' : 'Masquer'; };
      p.querySelector('#l-copy').onclick = () => navigator.clipboard?.writeText(l.pwd || '').then(() => this.say('Mot de passe copié.'), () => this.say('Copie impossible ici.'));
      p.querySelector('#l-all').onclick = () => { this.push(); let c = 0; for (const x of this.S.links) if (x !== l && x.k === 'wifi' && (x.a === l.a || x.b === l.a)) { for (const k of ['ssid', 'pwd', 'band', 'ch', 'sec']) x[k] = l[k]; c++; } this.commit(); this.say(c + ' liaison(s) mise(s) à jour.'); };
    }
  }
  keepFocus() { const id = document.activeElement?.id, s = document.activeElement?.selectionStart; this.commit(); const el = id && this.side.querySelector('#' + id); if (el) { el.focus(); try { if (s != null) el.setSelectionRange(s, s); } catch (e) {} } }
  del() {
    if (this.multi.size > 1) { this.push(); const m = this.multi; const S = this.S; S.nodes = S.nodes.filter(n => !m.has(n.id)); S.links = S.links.filter(l => !m.has(l.a) && !m.has(l.b)); this.multi = new Set(); this.sel = null; return this.commit(); }
    if (!this.sel) return; this.push(); const S = this.S, id = this.sel.id;
    if (this.sel.k === 'n') { S.nodes = S.nodes.filter(n => n.id !== id); S.links = S.links.filter(l => l.a !== id && l.b !== id); } else S.links = S.links.filter(l => l.id !== id);
    this.sel = null; this.multi = new Set(); this.commit();
  }
  pt(e) { const r = this.cv.getBoundingClientRect(); return [(e.clientX - r.left) / this.Z, (e.clientY - r.top) / this.Z]; }
  bindPointer() {
    const cv = this.cv;
    cv.addEventListener('pointerdown', e => {
      this.root.focus({ preventScroll: true });
      const g = e.target.closest('[data-n],[data-l]'), [x, y] = this.pt(e), add = e.shiftKey || e.ctrlKey || e.metaKey || this.multiTap;
      if (!g) {
        this.linkFrom = null;
        if (e.pointerType === 'touch') { this.pan = { x: e.clientX, y: e.clientY, sl: this.stage.scrollLeft, st: this.stage.scrollTop }; }
        else if (this.tool === 'sel') { this.band = { x0: x, y0: y, x1: x, y1: y, moved: false }; }
        cv.setPointerCapture(e.pointerId);
        if (!add) { this.sel = null; this.multi = new Set(); }
        this.draw(); return;
      }
      if (g.dataset.l) { this.sel = { k: 'l', id: g.dataset.l }; this.multi = new Set(); this.draw(); return; }
      const id = g.dataset.n;
      if (this.tool !== 'sel') {
        if (!this.linkFrom) { this.linkFrom = id; this.say('Maintenant, touche le second élément.'); this.draw(); return; }
        if (this.linkFrom !== id) { this.push(); this.S.links.push({ id: this.nid('l'), a: this.linkFrom, b: id, k: this.tool }); this.say('Liaison ajoutée. Continue, ou reviens sur « Déplacer ».'); }
        this.linkFrom = null; this.commit(); return;
      }
      if (add) { if (this.sel?.k === 'n') this.multi.add(this.sel.id); this.multi.has(id) ? this.multi.delete(id) : this.multi.add(id); this.sel = this.multi.size === 1 ? { k: 'n', id: [...this.multi][0] } : null; }
      else if (!this.multi.has(id) || this.multi.size < 2) { this.multi = new Set([id]); this.sel = { k: 'n', id }; }
      const group = this.S.nodes.filter(n => this.multi.has(n.id));
      this.drag = { x0: x, y0: y, start: group.map(n => [n, n.x, n.y]), moved: false };
      cv.setPointerCapture(e.pointerId); this.draw();
    });
    cv.addEventListener('pointermove', e => {
      if (this.pan) { this.stage.scrollLeft = this.pan.sl - (e.clientX - this.pan.x); this.stage.scrollTop = this.pan.st - (e.clientY - this.pan.y); return; }
      const [x, y] = this.pt(e);
      if (this.band) { Object.assign(this.band, { x1: x, y1: y, moved: true }); this.draw(); return; }
      if (!this.drag) return;
      const dx = Math.round((x - this.drag.x0) / 8) * 8, dy = Math.round((y - this.drag.y0) / 8) * 8;
      if (!this.drag.moved && (dx || dy)) { this.push(); this.drag.moved = true; }
      for (const [n, ox, oy] of this.drag.start) { n.x = Math.max(0, ox + dx); n.y = Math.max(0, oy + dy); }
      this.draw();
    });
    const up = () => {
      this.pan = null;
      if (this.drag) { if (this.drag.moved) this.api.changed(); this.drag = null; }
      if (this.band) {
        const b = this.band;
        if (b.moved) { const x0 = Math.min(b.x0, b.x1), x1 = Math.max(b.x0, b.x1), y0 = Math.min(b.y0, b.y1), y1 = Math.max(b.y0, b.y1); for (const n of this.S.nodes) { const i = this.icon(n); if (n.x < x1 && n.x + i.w > x0 && n.y < y1 && n.y + i.h > y0) this.multi.add(n.id); } this.sel = this.multi.size === 1 ? { k: 'n', id: [...this.multi][0] } : null; }
        this.band = null; this.draw();
      }
    };
    cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  }
  /* Recherche : met en surbrillance les éléments trouvés et le chemin qui les alimente (disjoncteur, différentiel, vanne…). */
  highlight(ids, focus = true, zoomIn = false) {
    if (zoomIn && this.Z < 0.8) this.Z = 0.8;
    this.hl = new Set(ids); this.hlNodes = new Set(ids); this.hlLinks = new Set();
    const todo = [...ids], seen = new Set();
    while (todo.length) { const id = todo.pop(); if (seen.has(id)) continue; seen.add(id); for (const l of this.S.links) if (l.b === id) { this.hlLinks.add(l.id); this.hlNodes.add(l.a); todo.push(l.a); } }
    this.draw();
    if (focus && ids.length) { const n = this.node(ids[0]); if (n) { const [cx, cy] = this.ctr(n); this.stage.scrollTo({ left: cx * this.Z - this.stage.clientWidth / 2, top: cy * this.Z - this.stage.clientHeight / 2, behavior: 'smooth' }); } }
  }
  refresh() { this.sel = null; this.multi = new Set(); this.draw(); }
}
