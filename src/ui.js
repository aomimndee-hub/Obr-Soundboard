import OBR from '@owlbear-rodeo/sdk';
import { LIB_KEY, ST_KEY, EM_KEY, CH_UNLOCK, ytId, curPos, isFinished, META_LIMIT, metaSize, getLocal, setLocal, getStatus, fileKey, putFile } from './shared.js';

const $ = (id) => document.getElementById(id);
let lib = [], st = {}, role = 'PLAYER', emCount = {}, built = '';
const uid = () => Math.random().toString(36).slice(2, 7);
const fmt = (s) => { s = Math.floor(s || 0); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
const isGM = () => role === 'GM';

// ---------- เขียนสถานะที่ sync กับทุกคน (GM เท่านั้น) ----------
// เขียนทีละคำสั่งตามลำดับ ไม่งั้นกดเร็วๆ แล้วค่าที่อ่านมาก่อนจะเขียนทับกันเอง
let writes = Promise.resolve();
function updateRoom(change) {
  const job = writes.then(async () => {
    const md = await OBR.room.getMetadata();
    const next = change(md[LIB_KEY] || [], md[ST_KEY] || {});
    if (!next) return false;
    await OBR.room.setMetadata(next);
    return true;
  }).catch((e) => {
    console.warn(e);
    OBR.notification.show('บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง', 'ERROR').catch(() => {});
    return false;
  });
  writes = job;
  return job;
}
const patchState = (id, patch) => updateRoom((l, s) => l.some((t) => t.i === id)
  && { [ST_KEY]: { ...s, [id]: { p: 0, t: 0, o: 0, v: 0.8, l: 0, ...(s[id] || {}), ...patch } } });
// แก้รายการเสียง; ถ้าทำให้ใหญ่ขึ้นจนเกินเพดานจะไม่บันทึก (ลบ/ย่อได้เสมอ)
const editLib = (edit) => updateRoom((l, s) => {
  const next = edit(l), size = metaSize(next, s);
  if (size > META_LIMIT && size > metaSize(l, s)) {
    OBR.notification.show('รายการเสียงเต็มแล้ว (ข้อจำกัด metadata 16KB) ลบบางรายการก่อน', 'WARNING');
    return null;
  }
  return { [LIB_KEY]: next };
});
const addTracks = (add) => editLib((l) => [...l, ...add]);
const rename = (id, n) => editLib((l) => l.map((t) => (t.i === id ? { ...t, n } : t)));
const removeTrack = (id) => updateRoom((l, s) => {
  const { [id]: _, ...rest } = s;
  return { [LIB_KEY]: l.filter((t) => t.i !== id), [ST_KEY]: rest };
});
// ลากแถบเสียง: ส่งค่าไม่ถี่กว่า 150ms และส่งค่าสุดท้ายเสมอ
const volTimers = new Map(), volNext = new Map();
function setVolume(id, v) {
  volNext.set(id, v);
  if (!volTimers.has(id)) volTimers.set(id, setTimeout(() => { volTimers.delete(id); patchState(id, { v: volNext.get(id) }); }, 150));
}
const curPosNow = (id) => {
  const s = st[id] || {}, status = getStatus();
  return curPos(s, (status.dur || {})[id]);
};
const durOf = (id) => (getStatus().dur || {})[id] || 0;
const playing = (id) => !!(st[id] || {}).p && !isFinished(st[id], durOf(id));
const play = (id) => {
  const s = st[id] || {}, dur = durOf(id);
  const from = s.p || (dur && s.o >= dur) ? 0 : s.o || 0; // เล่นจบแล้ว -> เริ่มใหม่จากต้น
  return patchState(id, { p: 1, o: 0, t: Date.now() - from * 1000 });
};
const pause = (id) => patchState(id, { p: 0, o: curPosNow(id) });
const stop = (id) => patchState(id, { p: 0, o: 0 });
const seek = (id, sec) => ((st[id] || {}).p ? patchState(id, { t: Date.now() - sec * 1000 }) : patchState(id, { o: sec }));

// ---------- วาดรายการเสียง ----------
function build() {
  const sig = JSON.stringify(lib) + role;
  if (sig === built) return;
  built = sig;
  const box = $('list');
  box.innerHTML = '';
  if (!isGM()) return;
  if (!lib.length) { box.innerHTML = '<div class="empty">ยังไม่มีเสียง' + (isGM() ? ' — เพิ่มด้านบนได้เลย' : ' — รอ GM เพิ่มเสียง') + '</div>'; return; }
  for (const t of lib) {
    const d = document.createElement('div');
    d.className = 'track'; d.dataset.id = t.i;
    const icon = t.k === 'y' ? '▶️' : t.k === 'f' ? '📁' : '🔗';
    d.innerHTML = `
      <div class="top"><span>${icon}</span><span class="name"></span><span class="badge sp hidden">📍 อิงระยะ</span>
        <span class="badge miss hidden">⚠ ไม่มีไฟล์</span><span class="badge fail hidden" title="ลิงก์เสีย เป็นวิดีโอส่วนตัว หรือเจ้าของไม่ให้ฝัง">⚠ เล่นไม่ได้</span>
        ${isGM() ? `<button class="ghost bPlay" title="เล่น / พัก">▶</button><button class="ghost bStop" title="หยุด">⏹</button><button class="ghost bLoop" title="วนซ้ำ">🔁</button><button class="ghost bRen" title="เปลี่ยนชื่อ">✎</button><button class="ghost bDel" title="ลบ">🗑</button>` : ''}</div>
      <div class="sub missRow hidden"><span style="grid-column:1/4">ต้องนำเข้าไฟล์ชื่อเดียวกัน: <label class="btn">เลือกไฟล์<input type="file" accept="audio/*" class="fMiss" hidden></label></span></div>
      ${isGM() ? `<div class="sub"><span>เวลา</span><input type="range" class="seek" min="0" max="1" step="1"><span class="time">0:00</span></div>
      <div class="sub"><span>ระดับเสียง (ทุกคน)</span><input type="range" class="gv" min="0" max="1" step="0.01"><span></span></div>` : ''}
      <div class="sub"><span>เสียงของฉัน</span><input type="range" class="pv" min="0" max="1" step="0.01"><button class="ghost bMute">🔈</button></div>`;
    d.querySelector('.name').textContent = t.n;
    d.querySelector('.name').title = t.n;
    const q = (c) => d.querySelector(c);
    if (isGM()) {
      q('.bPlay').onclick = () => (playing(t.i) ? pause(t.i) : play(t.i));
      q('.bStop').onclick = () => stop(t.i);
      q('.bLoop').onclick = () => patchState(t.i, { l: (st[t.i] || {}).l ? 0 : 1 });
      q('.bRen').onclick = () => startRename(d, t);
      q('.bDel').onclick = () => {             // ลบแล้วกู้ไม่ได้ -> ต้องกดซ้ำภายใน 3 วิ
        const b = q('.bDel');
        if (b.classList.contains('sure')) { removeTrack(t.i); return; }
        b.classList.add('sure'); b.title = 'กดอีกครั้งเพื่อลบ';
        setTimeout(() => { b.classList.remove('sure'); b.title = 'ลบ'; }, 3000);
      };
      q('.gv').oninput = (e) => setVolume(t.i, +e.target.value);
      q('.seek').onchange = (e) => seek(t.i, +e.target.value);
    }
    q('.pv').oninput = (e) => { const l = getLocal(); l.t = l.t || {}; l.t[t.i] = { ...(l.t[t.i] || {}), v: +e.target.value }; setLocal(l); };
    q('.bMute').onclick = () => { const l = getLocal(); l.t = l.t || {}; const c = l.t[t.i] || {}; l.t[t.i] = { ...c, m: c.m ? 0 : 1 }; setLocal(l); refresh(); };
    q('.fMiss').onchange = async (e) => {
      const f = e.target.files[0]; if (!f) return;
      if (f.name !== t.s || f.size !== t.z) { OBR.notification.show(`ไฟล์ไม่ตรง ต้องเป็น "${t.s}" ขนาด ${t.z} bytes`, 'ERROR'); return; }
      await putFile(fileKey(t), f); OBR.notification.show('นำเข้าแล้ว ✓');
    };
    box.appendChild(d);
  }
}
function startRename(d, t) {
  if (d.querySelector('.renIn')) return;
  const name = d.querySelector('.name'), inp = document.createElement('input');
  inp.type = 'text'; inp.className = 'renIn'; inp.value = t.n;
  let done = false;
  const end = (save) => {
    if (done) return;
    done = true;
    const n = inp.value.trim();
    inp.remove(); name.classList.remove('hidden');
    if (save && n && n !== t.n) rename(t.i, n);
  };
  inp.onkeydown = (e) => { if (e.key === 'Enter') end(true); else if (e.key === 'Escape') end(false); };
  inp.onblur = () => end(true);
  name.classList.add('hidden'); name.after(inp); inp.focus(); inp.select();
}
// แถบเลื่อนที่กำลังถูกลากหรือเพิ่งปรับ -> อย่าเพิ่งเขียนค่าทับ (ใช้ focus ไม่ได้ เพราะปล่อยแล้ว focus ยังค้าง)
let held = null;
const touched = new WeakMap();
document.addEventListener('pointerdown', (e) => { held = e.target; }, true);
for (const ev of ['pointerup', 'pointercancel']) document.addEventListener(ev, () => { held = null; }, true);
document.addEventListener('input', (e) => touched.set(e.target, Date.now()), true);
const active = (el) => held === el || Date.now() - (touched.get(el) || 0) < 800;
function refresh() {
  const status = getStatus(), local = getLocal();
  $('unlock').classList.toggle('hidden', !status.blocked);
  $('notoken').classList.toggle('hidden', !(role !== 'GM' && Object.values(status.spatial || {}).some(Boolean) && !status.hasListener));
  if (!active($('master'))) $('master').value = local.master ?? 0.8;
  document.querySelectorAll('.gmOnly,#gmAdd').forEach((e) => e.classList.toggle('hidden', !isGM()));
  const find = $('findIn').value.trim().toLowerCase();
  $('findRow').classList.toggle('hidden', !isGM() || (lib.length < 6 && !find));
  const names = new Map(lib.map((t) => [t.i, t.n.toLowerCase()]));
  const rings = local.rings !== false;
  $('ringBtn').textContent = rings ? 'เปิดอยู่' : 'ปิดอยู่';
  $('ringBtn').setAttribute('aria-pressed', rings);
  for (const d of document.querySelectorAll('.track')) {
    d.classList.toggle('hidden', !!find && !(names.get(d.dataset.id) || '').includes(find));
    const id = d.dataset.id, s = st[id] || {}, q = (c) => d.querySelector(c);
    const mine = (local.t && local.t[id]) || {};
    if (!active(q('.pv'))) q('.pv').value = mine.v ?? 1;
    q('.bMute').textContent = mine.m ? '🔇' : '🔈';
    q('.sp').classList.toggle('hidden', !(emCount[id] > 0));
    const miss = (status.missing || []).includes(id);
    q('.miss').classList.toggle('hidden', !miss); q('.missRow').classList.toggle('hidden', !miss);
    q('.fail').classList.toggle('hidden', !(status.failed || []).includes(id));
    if (isGM()) {
      const on = playing(id);
      q('.bPlay').textContent = on ? '⏸' : '▶'; q('.bPlay').classList.toggle('on', on);
      q('.bLoop').classList.toggle('on', !!s.l);
      if (!active(q('.gv'))) q('.gv').value = s.v ?? 0.8;
      const dur = (status.dur || {})[id] || 0, pos = dur ? Math.min(curPosNow(id), dur) : curPosNow(id);
      const sk = q('.seek'); sk.max = Math.max(1, Math.floor(dur));
      if (!active(sk)) sk.value = Math.floor(pos);
      q('.time').textContent = fmt(pos) + (dur ? '/' + fmt(dur) : '');
    }
  }
  const sh = status.share || {}, msg = [];
  if (sh.waiting) msg.push(`กำลังส่งไฟล์เสียงให้ผู้เล่น ${sh.waiting} คน…${typeof sh.pct === 'number' ? ` ${sh.pct}% (ส่งผ่าน Owlbear ช้ากว่าปกติ)` : ''}`);
  if (sh.failed) msg.push(`ผู้เล่น ${sh.failed} คนรับไฟล์ไม่ได้ — กำลังลองใหม่`);
  $('shareInfo').textContent = msg.join(' ');
  $('shareInfo').classList.toggle('hidden', !isGM() || !msg.length);
  const total = metaSize(lib, st);
  $('sizeInfo').textContent = `พื้นที่รายการ: ${(total / 1000).toFixed(1)} / ${META_LIMIT / 1000} KB`;
}

// ---------- เพิ่มเสียง ----------
async function addUrl() {
  const u = $('urlIn').value.trim(); if (!u) return;
  const id = ytId(u);
  const name = $('nameIn').value.trim();
  const t = id ? { i: uid(), n: name || 'YouTube ' + id, k: 'y', s: id } : { i: uid(), n: name || 'เสียง ' + (lib.length + 1), k: 'u', s: u };
  if (!id && !/^https?:\/\//.test(u)) { OBR.notification.show('ลิงก์ไม่ถูกต้อง', 'ERROR'); return; }
  if (await addTracks([t])) { $('urlIn').value = ''; $('nameIn').value = ''; }
}
$('addUrl').onclick = addUrl;
$('urlIn').onkeydown = $('nameIn').onkeydown = (e) => e.key === 'Enter' && addUrl();
$('findIn').oninput = refresh;
$('fileIn').onchange = async (e) => {
  const add = [];
  for (const f of e.target.files) {
    const t = { i: uid(), n: f.name.replace(/\.[^.]+$/, ''), k: 'f', s: f.name, z: f.size };
    await putFile(fileKey(t), f); add.push(t);
  }
  e.target.value = '';
  if (add.length) await addTracks(add);
};
$('stopAll').onclick = () => updateRoom((l, s) => {
  const next = {};                             // เก็บเฉพาะเสียงที่ยังมีอยู่ (ล้างสถานะค้างของเสียงที่ลบไปแล้ว)
  for (const t of l) if (s[t.i]) next[t.i] = { ...s[t.i], p: 0, o: 0 };
  return { [ST_KEY]: next };
});
$('master').oninput = (e) => { const l = getLocal(); l.master = +e.target.value; setLocal(l); };
$('ringBtn').onclick = () => { const l = getLocal(); l.rings = l.rings === false; setLocal(l); refresh(); };
$('unlockBtn').onclick = () => OBR.broadcast.sendMessage(CH_UNLOCK, {}, { destination: 'LOCAL' });
document.addEventListener('pointerdown', () => OBR.broadcast.sendMessage(CH_UNLOCK, {}, { destination: 'LOCAL' }).catch(() => {}), { once: true });

// ---------- เริ่มต้น ----------
async function countEmitters() {
  try {
    if (!(await OBR.scene.isReady())) { emCount = {}; return; }
    const its = await OBR.scene.items.getItems((i) => i.metadata && i.metadata[EM_KEY]);
    emCount = {}; for (const i of its) { const k = i.metadata[EM_KEY].tid; emCount[k] = (emCount[k] || 0) + 1; }
  } catch (e) {}
}
OBR.onReady(async () => {
  role = await OBR.player.getRole();
  OBR.player.onChange((p) => { role = p.role; build(); refresh(); });
  const apply = (md) => { lib = md[LIB_KEY] || []; st = md[ST_KEY] || {}; build(); refresh(); };
  apply(await OBR.room.getMetadata());
  OBR.room.onMetadataChange(apply);
  let unsub = null;
  const onScene = async (ready) => {
    if (unsub) { unsub(); unsub = null; }
    await countEmitters();
    if (ready) unsub = OBR.scene.items.onChange(async () => { await countEmitters(); refresh(); });
  };
  OBR.scene.onReadyChange(onScene);
  onScene(await OBR.scene.isReady());
  setInterval(refresh, 500);
});
