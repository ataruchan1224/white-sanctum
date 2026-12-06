import { BALANCE } from '../config/balance';

/** タッチ操作の状態（Game が毎フレーム読む） */
export const touch = {
  /** タッチ端末かどうか */
  active: false,
  /** 仮想スティックの入力 -1〜1（moveY は上が負） */
  moveX: 0,
  moveY: 0,
  /** 前フレームから累積した横ドラッグ量（px） */
  turnPx: 0,
  attack: false,
  magic: false,
};

const $ = (id: string) => document.getElementById(id)!;

export function isTouchDevice(): boolean {
  return (
    window.matchMedia?.('(pointer: coarse)').matches ||
    'ontouchstart' in window ||
    (navigator.maxTouchPoints ?? 0) > 0
  );
}

/** タッチUIを組み立てる。タッチ端末でなければ何もしない */
export function setupTouch(onMute: () => void) {
  if (!isTouchDevice()) return;
  touch.active = true;
  document.body.classList.add('touch');

  const C = BALANCE.touch;

  // ---- 左側：フローティング仮想スティック ----
  const zone = $('move-zone');
  const stick = $('stick');
  const knob = $('stick-knob');
  let stickId: number | null = null;
  let cx = 0;
  let cy = 0;

  const updateStick = (x: number, y: number) => {
    let dx = x - cx;
    let dy = y - cy;
    const len = Math.hypot(dx, dy);
    if (len > C.stickRadius) {
      dx = (dx / len) * C.stickRadius;
      dy = (dy / len) * C.stickRadius;
    }
    knob.style.transform = `translate(${dx}px, ${dy}px)`;
    let nx = dx / C.stickRadius;
    let ny = dy / C.stickRadius;
    const m = Math.hypot(nx, ny);
    if (m < C.deadzone) nx = ny = 0;
    touch.moveX = nx;
    touch.moveY = ny;
  };

  zone.addEventListener('pointerdown', (e) => {
    if (stickId !== null) return;
    e.preventDefault();
    stickId = e.pointerId;
    zone.setPointerCapture(e.pointerId);
    cx = e.clientX;
    cy = e.clientY;
    stick.style.left = `${cx}px`;
    stick.style.top = `${cy}px`;
    stick.classList.add('on');
    document.body.classList.add('touched');
    updateStick(cx, cy);
  });
  zone.addEventListener('pointermove', (e) => {
    if (e.pointerId === stickId) updateStick(e.clientX, e.clientY);
  });
  const endStick = (e: PointerEvent) => {
    if (e.pointerId !== stickId) return;
    stickId = null;
    touch.moveX = touch.moveY = 0;
    knob.style.transform = '';
    stick.classList.remove('on');
  };
  zone.addEventListener('pointerup', endStick);
  zone.addEventListener('pointercancel', endStick);

  // ---- 右側：ドラッグで視点の左右回転 ----
  const look = $('look-zone');
  let lookId: number | null = null;
  let lastX = 0;
  look.addEventListener('pointerdown', (e) => {
    if (lookId !== null) return;
    e.preventDefault();
    lookId = e.pointerId;
    look.setPointerCapture(e.pointerId);
    lastX = e.clientX;
    document.body.classList.add('touched');
  });
  look.addEventListener('pointermove', (e) => {
    if (e.pointerId !== lookId) return;
    touch.turnPx += e.clientX - lastX;
    lastX = e.clientX;
  });
  const endLook = (e: PointerEvent) => {
    if (e.pointerId === lookId) lookId = null;
  };
  look.addEventListener('pointerup', endLook);
  look.addEventListener('pointercancel', endLook);

  // ---- ボタン（押している間は連続攻撃） ----
  const hold = (id: string, key: 'attack' | 'magic') => {
    const b = $(id);
    const on = (e: PointerEvent) => {
      e.preventDefault();
      b.setPointerCapture(e.pointerId);
      touch[key] = true;
      b.classList.add('pressed');
    };
    const off = () => {
      touch[key] = false;
      b.classList.remove('pressed');
    };
    b.addEventListener('pointerdown', on);
    b.addEventListener('pointerup', off);
    b.addEventListener('pointercancel', off);
    b.addEventListener('lostpointercapture', off);
  };
  hold('btn-attack', 'attack');
  hold('btn-magic', 'magic');
  $('btn-mute-touch').addEventListener('click', onMute);

  // 長押しメニュー・ダブルタップ拡大・スクロールを抑止
  document.addEventListener('contextmenu', (e) => e.preventDefault());
  document.addEventListener('gesturestart', (e) => e.preventDefault());
  document.addEventListener('dblclick', (e) => e.preventDefault());

  // 縦向きのときは横向きを勧める
  const checkOrientation = () => {
    const portrait = window.innerHeight > window.innerWidth;
    $('rotate-hint').classList.toggle('hidden', !portrait);
  };
  window.addEventListener('resize', checkOrientation);
  checkOrientation();
}

/** ゲーム中だけタッチUIを表示する */
export function showTouchUI(v: boolean) {
  if (!touch.active) return;
  $('touch-ui').classList.toggle('hidden', !v);
  if (!v) {
    touch.attack = touch.magic = false;
    touch.moveX = touch.moveY = 0;
  }
}
