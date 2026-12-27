// ส่งไฟล์เสียงจากเครื่อง GM ไปเครื่องผู้เล่นโดยตรง (WebRTC) ไม่ผ่านเว็บฝากไฟล์
// broadcast ของ Owlbear ใช้แค่จับคู่เครื่อง: need (ขอ) -> offer (GM ตอบ) -> answer -> ส่งไฟล์
import { NS, fileKey, getFile, putFile, hasFile } from './shared.js';

const CH = NS + '/share';
const RTC = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] };
const CHUNK = 16384, BUFFER_MAX = 1 << 20, MAX_SENDS = 4;
const OFFER_WAIT = 12000, STALL = 20000, RETRY = 8000;

// รอเก็บที่อยู่เครือข่ายให้ครบก่อน จะได้ส่งข้อความจับคู่แค่ครั้งเดียว
const gathered = (pc) => new Promise((res) => {
  if (pc.iceGatheringState === 'complete') { res(); return; }
  const timer = setTimeout(res, 3000);
  pc.addEventListener('icegatheringstatechange', () => {
    if (pc.iceGatheringState === 'complete') { clearTimeout(timer); res(); }
  });
});

export function createShare({ broadcast, getLib, isPlaying, isGM, onReceived }) {
  const say = (msg) => broadcast.sendMessage(CH, msg, { destination: 'REMOTE' }).catch(() => {});
  const have = new Set();       // ไฟล์ที่เครื่องนี้มีแล้ว
  const retryAt = new Map();    // ไฟล์ที่รับไม่สำเร็จ -> เวลาที่จะลองใหม่
  const sends = new Map();      // rid -> การส่งที่กำลังทำอยู่ (ฝั่ง GM)
  const peers = new Map();      // connectionId -> { left, fail, ts } (ฝั่ง GM ใช้แสดงผล)
  let get = null;               // ไฟล์ที่กำลังรับอยู่ (ทีละไฟล์)
  let busy = false, fails = 0, lastReport = '', lastReportAt = 0;

  // ---------- ฝั่งส่ง ----------
  async function startSend(rid, key) {
    if (!isGM() || sends.has(rid) || sends.size >= MAX_SENDS) return;
    if (!getLib().some((t) => t.k === 'f' && fileKey(t) === key)) return; // ส่งเฉพาะไฟล์ในรายการ
    const s = { pc: null, timer: 0 };
    sends.set(rid, s);
    const end = () => { clearTimeout(s.timer); if (s.pc) s.pc.close(); sends.delete(rid); };
    s.alive = () => { clearTimeout(s.timer); s.timer = setTimeout(end, STALL); };
    s.alive();
    try {
      const blob = await getFile(key);
      if (!blob) { end(); return; }
      const pc = s.pc = new RTCPeerConnection(RTC);
      const ch = pc.createDataChannel('file');
      ch.bufferedAmountLowThreshold = BUFFER_MAX / 2;
      ch.onclose = end;                         // ผู้รับปิดเองเมื่อได้ครบ
      ch.onopen = () => pump(ch, blob, s).catch(end);
      await pc.setLocalDescription(await pc.createOffer());
      await gathered(pc);
      say({ t: 'offer', rid, sdp: pc.localDescription.sdp });
    } catch (e) { console.warn(e); end(); }
  }
  async function pump(ch, blob, s) {
    for (let at = 0; at < blob.size && ch.readyState === 'open'; at += CHUNK) {
      if (ch.bufferedAmount > BUFFER_MAX) await new Promise((r) => {
        ch.addEventListener('bufferedamountlow', r, { once: true });
        ch.addEventListener('close', r, { once: true });
      });
      const part = await blob.slice(at, at + CHUNK).arrayBuffer();
      if (ch.readyState !== 'open') return;
      ch.send(part); s.alive();
    }
  }

  // ---------- ฝั่งรับ ----------
  function startGet(track) {
    const key = fileKey(track);
    const g = get = { rid: crypto.randomUUID(), key, pc: null, timer: 0 };
    const parts = []; let size = 0;
    g.end = (ok) => {
      if (get !== g) return;
      clearTimeout(g.timer); if (g.pc) g.pc.close(); get = null;
      if (ok) { have.add(key); retryAt.delete(key); fails = 0; onReceived(key); }
      else { retryAt.set(key, Date.now() + RETRY); if (g.pc) fails++; }
      sync();
    };
    g.wait = (ms) => { clearTimeout(g.timer); g.timer = setTimeout(() => g.end(false), ms); };
    g.accept = async (sdp) => {
      if (g.pc) return;
      g.wait(OFFER_WAIT);
      const pc = g.pc = new RTCPeerConnection(RTC);
      pc.ondatachannel = ({ channel }) => {
        g.wait(STALL);
        channel.binaryType = 'arraybuffer';
        channel.onclose = () => { if (size < track.z) g.end(false); };
        channel.onmessage = async ({ data }) => {
          parts.push(data); size += data.byteLength; g.wait(STALL);
          if (size < track.z) return;
          if (size > track.z) { g.end(false); return; }
          try { await putFile(key, new Blob(parts)); g.end(true); } catch (e) { console.warn(e); g.end(false); }
        };
      };
      try {
        await pc.setRemoteDescription({ type: 'offer', sdp });
        await pc.setLocalDescription(await pc.createAnswer());
        await gathered(pc);
        if (get === g) say({ t: 'answer', rid: g.rid, sdp: pc.localDescription.sdp });
      } catch (e) { console.warn(e); g.end(false); }
    };
    g.wait(OFFER_WAIT);
    say({ t: 'need', rid: g.rid, key });
  }

  // เรียกซ้ำได้ตลอด: หาไฟล์ที่ยังขาดแล้วขอทีละไฟล์ (ไฟล์ที่กำลังเล่นได้ก่อน)
  async function sync() {
    if (busy) return;
    busy = true;
    try {
      const missing = [];
      for (const t of getLib()) {
        if (t.k !== 'f') continue;
        const key = fileKey(t);
        if (!have.has(key) && await hasFile(key).catch(() => false)) have.add(key);
        if (!have.has(key)) missing.push(t);
      }
      if (get && !missing.some((t) => fileKey(t) === get.key)) {   // ถูกลบระหว่างรับ หรือได้ไฟล์มาแล้ว
        clearTimeout(get.timer); if (get.pc) get.pc.close(); get = null;
      }
      if (!get) {
        const next = missing.filter((t) => (retryAt.get(fileKey(t)) || 0) <= Date.now())
          .sort((a, b) => isPlaying(b.i) - isPlaying(a.i))[0];
        if (next) startGet(next);
      }
      report(missing.length);
    } finally { busy = false; }
  }
  function report(left) {
    const fail = left > 0 && fails > 0, sig = left + '|' + fail;
    if (sig === lastReport && (!left || Date.now() - lastReportAt < 15000)) return;
    lastReport = sig; lastReportAt = Date.now();
    if (!isGM()) say({ t: 'state', left, fail });
  }

  broadcast.onMessage(CH, ({ data: m, connectionId }) => {
    if (!m) return;
    if (m.t === 'need') startSend(m.rid, m.key);
    else if (m.t === 'offer') { if (get && get.rid === m.rid) get.accept(m.sdp); }
    else if (m.t === 'answer') {
      const s = sends.get(m.rid);
      if (s && s.pc) s.pc.setRemoteDescription({ type: 'answer', sdp: m.sdp }).catch((e) => console.warn(e));
    } else if (m.t === 'state') {
      if (m.left > 0) peers.set(connectionId, { fail: !!m.fail, ts: Date.now() }); else peers.delete(connectionId);
    }
  });

  return {
    sync,
    summary() {                                 // ให้หน้าต่างของ GM แสดงว่าใครยังรับไม่ครบ
      for (const [id, p] of peers) if (Date.now() - p.ts > 40000) peers.delete(id);
      const all = [...peers.values()], failed = all.filter((p) => p.fail).length;
      return { waiting: all.length - failed, failed };
    },
  };
}
