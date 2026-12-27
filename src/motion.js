// ตำแหน่งสดของ token ระหว่างถูกลาก (ก่อนที่ Owlbear จะบันทึกตำแหน่งจริงตอนปล่อย)

// ส่งค่าล่าสุดเสมอ ไม่ส่งซ้อนกัน และเว้นอย่างน้อย gap ms: ค่าที่มาระหว่างรอจะถูกแทนด้วยค่าใหม่สุด
export function latest(send, gap) {
  let next = null, busy = false;
  return async (v) => {
    next = { v };
    if (busy) return;
    busy = true;
    while (next) {
      const cur = next.v; next = null;
      const pause = new Promise((r) => setTimeout(r, gap));
      try { await send(cur); } catch (e) { console.warn(e); await new Promise((r) => setTimeout(r, gap * 4)); }
      await pause;
    }
    busy = false;
  };
}

const STEP = 16, HOLD = 3000, SETTLE = 1500;
export function createMotion(onMove, now = () => performance.now()) {
  const live = new Map(); // id -> { from, to, t0, dur, last, until }
  let timer = null;
  const at = (m) => {
    const k = m.dur ? Math.min(1, (now() - m.t0) / m.dur) : 1;
    return { x: m.from.x + (m.to.x - m.from.x) * k, y: m.from.y + (m.to.y - m.from.y) * k };
  };
  function step() {
    const t = now();
    let moving = false, expired = false;
    for (const [id, m] of live) {
      if (t > m.until) { live.delete(id); expired = true; }
      else if (t - m.t0 < m.dur + STEP) moving = true;
    }
    if (moving || expired) onMove();
    if (!live.size) { clearInterval(timer); timer = null; }
  }
  return {
    pos(item) { const m = live.get(item.id); return m ? at(m) : item.position; },
    // glide = ค่ามาจากเครือข่ายเป็นช่วงๆ -> เลื่อนต่อเนื่องไปหาจุดใหม่ แทนที่จะกระโดด
    set(id, p, { glide = false, end = false, start = null } = {}) {
      const t = now(), old = live.get(id), to = { x: p.x, y: p.y };
      const from = glide ? (old ? at(old) : start || to) : to;
      const dur = glide ? old && t - old.last < 200 ? Math.max(50, t - old.last) : 100 : 0;
      live.set(id, { from, to, t0: t, dur, last: t, end, until: t + (end ? SETTLE : HOLD) });
      timer ||= setInterval(step, STEP);
      onMove();
    },
    // Owlbear บันทึกตำแหน่งจริงแล้ว -> เลิกใช้ตำแหน่งสด
    settle(items) {
      for (const i of items) {
        const m = live.get(i.id);
        if (m && m.end && now() - m.t0 >= m.dur && Math.hypot(i.position.x - m.to.x, i.position.y - m.to.y) < 1) live.delete(i.id);
      }
    },
  };
}
