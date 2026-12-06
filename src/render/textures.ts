import * as THREE from 'three';
import type { EnemyKind } from '../config/balance';

/* ------------------------------------------------------------------
 * すべてのテクスチャは Canvas で動的生成（外部アセットなし）
 * ------------------------------------------------------------------ */

type Ctx = CanvasRenderingContext2D;

function canvas(w: number, h: number): [HTMLCanvasElement, Ctx] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  return [c, ctx];
}

function toTexture(c: HTMLCanvasElement, pixel = false, repeat = false): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  if (pixel) {
    t.magFilter = THREE.NearestFilter;
    t.minFilter = THREE.NearestFilter;
    t.generateMipmaps = false;
  } else {
    t.anisotropy = 4;
  }
  if (repeat) {
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
  }
  return t;
}

const rand = (a: number, b: number) => a + Math.random() * (b - a);

function noise(ctx: Ctx, w: number, h: number, amount: number) {
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (Math.random() - 0.5) * amount;
    d[i] += n;
    d[i + 1] += n;
    d[i + 2] += n;
  }
  ctx.putImageData(img, 0, 0);
}

function stains(ctx: Ctx, w: number, h: number, count: number, color: string) {
  for (let i = 0; i < count; i++) {
    const x = rand(0, w);
    const y = rand(0, h);
    const r = rand(6, w * 0.35);
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, color);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  }
}

interface Crack {
  pts: [number, number][];
  width: number;
}

function makeCrack(w: number, h: number, ox?: number, oy?: number): Crack {
  let x = ox ?? rand(w * 0.15, w * 0.85);
  let y = oy ?? rand(h * 0.1, h * 0.9);
  let ang = rand(0, Math.PI * 2);
  const pts: [number, number][] = [[x, y]];
  const len = Math.floor(rand(6, 14));
  for (let i = 0; i < len; i++) {
    ang += rand(-0.8, 0.8);
    const step = rand(4, 10);
    x += Math.cos(ang) * step;
    y += Math.sin(ang) * step;
    pts.push([x, y]);
  }
  return { pts, width: rand(1, 2.2) };
}

function drawCrack(ctx: Ctx, c: Crack, heavy: boolean) {
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  // 影
  ctx.strokeStyle = 'rgba(20,18,14,0.85)';
  ctx.lineWidth = c.width * (heavy ? 1.8 : 1);
  ctx.beginPath();
  c.pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.stroke();
  // ハイライト
  ctx.strokeStyle = 'rgba(255,255,250,0.5)';
  ctx.lineWidth = 0.7;
  ctx.beginPath();
  c.pts.forEach(([x, y], i) => (i ? ctx.lineTo(x + 1, y + 1) : ctx.moveTo(x + 1, y + 1)));
  ctx.stroke();
  // 枝分かれ
  if (heavy) {
    for (let i = 2; i < c.pts.length; i += 3) {
      const [bx, by] = c.pts[i];
      const b = makeCrack(0, 0, bx, by);
      b.pts = b.pts.slice(0, 4);
      ctx.strokeStyle = 'rgba(20,18,14,0.7)';
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      b.pts.forEach(([x, y], k) => (k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.stroke();
    }
  }
}

/** 白い壁：汚れ・既存の細かいヒビ・幅木。ダメージ段階ごとに3枚 */
function makeWallSet(base: string, stainColor: string, size = 128): THREE.CanvasTexture[] {
  const [bc, bctx] = canvas(size, size);
  bctx.fillStyle = base;
  bctx.fillRect(0, 0, size, size);
  stains(bctx, size, size, 7, stainColor);
  // 縦の垂れ汚れ
  for (let i = 0; i < 5; i++) {
    const x = rand(0, size);
    const len = rand(10, size * 0.6);
    const g = bctx.createLinearGradient(0, 0, 0, len);
    g.addColorStop(0, 'rgba(110,95,60,0.18)');
    g.addColorStop(1, 'rgba(110,95,60,0)');
    bctx.fillStyle = g;
    bctx.fillRect(x, 0, rand(1, 3), len);
  }
  noise(bctx, size, size, 14);
  // 細かいヘアライン
  for (let i = 0; i < 2; i++) {
    const c = makeCrack(size, size);
    c.pts = c.pts.slice(0, 5);
    c.width = 0.6;
    bctx.globalAlpha = 0.35;
    drawCrack(bctx, c, false);
    bctx.globalAlpha = 1;
  }
  // 幅木
  bctx.fillStyle = 'rgba(70,66,58,0.55)';
  bctx.fillRect(0, size - 7, size, 7);
  bctx.fillStyle = 'rgba(255,255,255,0.15)';
  bctx.fillRect(0, size - 7, size, 1);

  const cracks: Crack[] = [];
  for (let i = 0; i < 9; i++) cracks.push(makeCrack(size, size, size * 0.5 + rand(-20, 20), size * 0.45 + rand(-20, 20)));

  const out: THREE.CanvasTexture[] = [toTexture(bc)];
  for (let stage = 1; stage <= 2; stage++) {
    const [c, ctx] = canvas(size, size);
    ctx.drawImage(bc, 0, 0);
    const n = stage === 1 ? 3 : cracks.length;
    for (let i = 0; i < n; i++) drawCrack(ctx, cracks[i], stage === 2);
    if (stage === 2) {
      // 欠け落ちた穴
      for (let i = 0; i < 4; i++) {
        const x = size * 0.5 + rand(-22, 22);
        const y = size * 0.45 + rand(-22, 22);
        ctx.fillStyle = 'rgba(30,28,24,0.85)';
        ctx.beginPath();
        const r = rand(3, 8);
        for (let k = 0; k < 7; k++) {
          const a = (k / 7) * Math.PI * 2;
          const rr = r * rand(0.6, 1.2);
          k ? ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr) : ctx.moveTo(x + rr, y);
        }
        ctx.fill();
      }
      stains(ctx, size, size, 2, 'rgba(60,50,40,0.15)');
    }
    out.push(toTexture(c));
  }
  return out;
}

function makeFloor(): THREE.CanvasTexture {
  const size = 128;
  const [c, ctx] = canvas(size, size);
  ctx.fillStyle = '#bdbab0';
  ctx.fillRect(0, 0, size, size);
  const n = 4;
  const s = size / n;
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const v = 180 + Math.floor(rand(-10, 10));
      ctx.fillStyle = `rgb(${v},${v - 2},${v - 8})`;
      ctx.fillRect(x * s + 1, y * s + 1, s - 2, s - 2);
    }
  }
  ctx.fillStyle = 'rgba(60,55,45,0.6)';
  for (let i = 0; i <= n; i++) {
    ctx.fillRect(i * s - 1, 0, 2, size);
    ctx.fillRect(0, i * s - 1, size, 2);
  }
  stains(ctx, size, size, 8, 'rgba(90,75,50,0.2)');
  noise(ctx, size, size, 16);
  const t = toTexture(c, false, true);
  return t;
}

function makeCeiling(): THREE.CanvasTexture {
  const size = 128;
  const [c, ctx] = canvas(size, size);
  ctx.fillStyle = '#d9d6c8';
  ctx.fillRect(0, 0, size, size);
  // 吸音ボードの斑点
  for (let i = 0; i < 500; i++) {
    ctx.fillStyle = `rgba(90,85,70,${rand(0.05, 0.25)})`;
    ctx.fillRect(rand(0, size), rand(0, size), 1, 1);
  }
  ctx.fillStyle = 'rgba(80,76,66,0.7)';
  ctx.fillRect(0, 0, size, 2);
  ctx.fillRect(0, size / 2 - 1, size, 2);
  ctx.fillRect(0, 0, 2, size);
  ctx.fillRect(size / 2 - 1, 0, 2, size);
  stains(ctx, size, size, 4, 'rgba(140,110,50,0.25)');
  noise(ctx, size, size, 10);
  return toTexture(c, false, true);
}

/* ---------------- ドット風スプライト ---------------- */

type Painter = (p: (x: number, y: number, w: number, h: number, col: string) => void, frame: number) => void;

function sprite(w: number, h: number, paint: Painter, frame = 0): THREE.CanvasTexture {
  const [c, ctx] = canvas(w, h);
  const p = (x: number, y: number, ww: number, hh: number, col: string) => {
    ctx.fillStyle = col;
    ctx.fillRect(x, y, ww, hh);
  };
  paint(p, frame);
  return toTexture(c, true);
}

const cultist: Painter = (p, f) => {
  const sway = f ? 1 : 0;
  // ローブ
  p(10, 12, 12, 18, '#2a2230');
  p(9 - sway, 18, 14 + sway * 2, 12, '#241c29');
  p(8 - sway, 26, 16 + sway * 2, 4, '#1c1620');
  // フード
  p(11, 3, 10, 11, '#3a2f42');
  p(10, 6, 12, 7, '#3a2f42');
  p(13, 6, 6, 6, '#08060a');
  // 目
  p(14, 8, 1, 1, '#d8c060');
  p(17, 8, 1, 1, '#d8c060');
  // 袖と手
  p(7, 14, 3, 9, '#2e2535');
  p(22, 14, 3, 9, '#2e2535');
  p(7, 22, 3, 2, '#b8a898');
  p(22, 22, 3, 2, '#b8a898');
  // 胸の紋章
  p(15, 15, 2, 5, '#9a2020');
  p(13, 17, 6, 1, '#9a2020');
};

const zombie: Painter = (p, f) => {
  const a = f ? 1 : 0;
  const skin = '#7f9a5c';
  const dark = '#56693c';
  p(12, 2, 8, 8, skin);
  p(12, 8, 8, 2, dark);
  p(13, 5, 2, 2, '#1a1a10');
  p(17, 5, 2, 2, '#1a1a10');
  p(14, 8, 4, 1, '#3a1010');
  // 胴（ぼろ服）
  p(11, 10, 10, 10, '#5a5048');
  p(12, 14, 3, 3, dark);
  p(17, 12, 2, 4, '#4a2020');
  // 前に突き出した腕
  p(5, 11 + a, 6, 3, skin);
  p(21, 11 - a, 6, 3, skin);
  p(4, 11 + a, 2, 3, dark);
  p(26, 11 - a, 2, 3, dark);
  // 脚
  p(12, 20, 3, 10 - a, '#3e3a44');
  p(17, 20, 3, 10 - (1 - a), '#3e3a44');
  p(11, 29 - a, 4, 2, '#2a2620');
  p(17, 29 - (1 - a), 4, 2, '#2a2620');
};

const robot: Painter = (p, f) => {
  // 箱型ボディ
  p(6, 8, 20, 16, '#8a9096');
  p(6, 8, 20, 2, '#b8c0c6');
  p(6, 22, 20, 2, '#5a6066');
  p(24, 8, 2, 16, '#6a7076');
  // バイザー
  p(9, 11, 14, 5, '#1a1a1e');
  p(10 + (f ? 8 : 2), 12, 4, 3, '#ff3030');
  // リベット
  for (const [x, y] of [[8, 18], [23, 18], [8, 21], [23, 21]]) p(x, y, 1, 1, '#4a4e52');
  p(13, 18, 6, 3, '#4a4e52');
  p(14, 19, 1, 1, f ? '#40ff60' : '#205a30');
  p(17, 19, 1, 1, f ? '#205a30' : '#40ff60');
  // アンテナ
  p(15, 3, 2, 5, '#6a7076');
  p(14, 1, 4, 2, f ? '#ff3030' : '#802020');
  // 脚（キャタピラ）
  p(7, 24, 18, 5, '#3a3e42');
  for (let i = 0; i < 6; i++) p(8 + i * 3 + (f ? 1 : 0), 25, 1, 3, '#202326');
};

const cat: Painter = (p, f) => {
  const goo = '#6b5a4a';
  const goo2 = '#4e4034';
  // 溶けた水たまり
  p(2, 20, 28, 4, goo2);
  p(4, 18, 24, 3, goo);
  p(0, 22, 4, 2, goo2);
  p(28, 21, 4, 2, goo2);
  // 胴の盛り上がり
  p(8, 11, 16, 8, goo);
  p(10, 9, 12, 3, goo);
  // 頭と耳
  p(10, 5, 10, 7, '#7a6858');
  p(10, 2, 3, 3, '#7a6858');
  p(17, 2, 3, 3, '#7a6858');
  // 目（片方が垂れている）
  p(12, 7, 2, 2, '#e8e060');
  p(16, 8 + f, 2, 2, '#e8e060');
  p(16, 10 + f, 1, 3, '#8a8050');
  // しずく
  p(6, 24, 2, 3 + f, goo2);
  p(22, 24, 2, 2 + (1 - f), goo2);
  // しっぽ
  p(24, 12 - f, 5, 2, goo);
  p(28, 10 - f, 2, 3, goo);
};

const ghost: Painter = (p, f) => {
  const w = 'rgba(235,238,250,0.92)';
  const s = 'rgba(190,195,220,0.9)';
  p(10, 3, 12, 4, w);
  p(8, 6, 16, 16, w);
  p(7, 10, 18, 10, w);
  // 裾のゆらぎ
  for (let i = 0; i < 6; i++) {
    const h = (i + f) % 2 ? 4 : 2;
    p(7 + i * 3, 20, 3, h, i % 2 ? s : w);
  }
  // 腕
  p(4, 12, 4, 3, s);
  p(24, 12, 4, 3, s);
  // うつろな目と口
  p(12, 9, 3, 4, '#0a0a14');
  p(18, 9, 3, 4, '#0a0a14');
  p(15, 15, 2, 3 + f, '#0a0a14');
};

const PAINTERS: Record<EnemyKind, Painter> = { cultist, zombie, robot, cat, ghost };

function statuePainter(crackStage: number, variant: number): Painter {
  return (p) => {
    if (variant === 0) {
      // 祈る石像
      const g = '#a7a59c';
      const g2 = '#7d7b73';
      p(8, 26, 16, 6, g2); // 台座
      p(9, 25, 14, 1, '#c4c2b8');
      p(11, 12, 10, 13, g);
      p(10, 18, 12, 7, g);
      p(13, 4, 6, 7, g);
      p(14, 7, 1, 1, '#4a4840');
      p(17, 7, 1, 1, '#4a4840');
      p(14, 13, 4, 4, '#c0beb4'); // 合わせた手
      p(6, 9, 5, 9, '#b9b7ad'); // 翼
      p(21, 9, 5, 9, '#b9b7ad');
      p(15, 3, 2, 1, '#d8d0a0'); // 光輪
      p(12, 2, 8, 1, '#c8c090');
    } else {
      // 謎の家具（布をかぶった棚）
      p(6, 6, 20, 24, '#6a5040');
      p(5, 4, 22, 6, '#cfcabd');
      p(4, 8, 4, 18, '#cfcabd');
      p(24, 8, 4, 16, '#cfcabd');
      p(9, 12, 14, 1, '#3a2a20');
      p(9, 19, 14, 1, '#3a2a20');
      p(11, 14, 3, 4, '#d0c8a8'); // 瓶
      p(18, 21, 4, 5, '#8a2a2a'); // 謎の箱
      p(15, 15, 2, 2, '#e8e0a0');
    }
    // ヒビ
    if (crackStage >= 1) {
      p(14, 14, 1, 6, '#2a2822');
      p(15, 19, 1, 4, '#2a2822');
      p(12, 9, 1, 4, '#2a2822');
    }
    if (crackStage >= 2) {
      p(18, 10, 1, 8, '#2a2822');
      p(19, 17, 2, 1, '#2a2822');
      p(10, 20, 4, 1, '#2a2822');
      p(13, 21, 1, 4, '#2a2822');
      p(16, 5, 1, 4, '#2a2822');
      p(20, 22, 2, 2, '#1a1814');
    }
  };
}

export type ItemKind = 'weaponPart' | 'hpPotion' | 'mpPotion';

const ITEM_PAINTERS: Record<ItemKind, Painter> = {
  weaponPart: (p) => {
    // 歯車
    const c = '#e0a040';
    p(11, 8, 10, 16, c);
    p(8, 11, 16, 10, c);
    p(14, 5, 4, 3, c);
    p(14, 24, 4, 3, c);
    p(5, 14, 3, 4, c);
    p(24, 14, 3, 4, c);
    p(14, 14, 4, 4, '#3a2a10');
    p(11, 8, 10, 1, '#ffd890');
  },
  hpPotion: (p) => {
    p(14, 5, 4, 4, '#c0c0c0');
    p(13, 4, 6, 2, '#8a6a40');
    p(10, 9, 12, 14, '#c02030');
    p(11, 10, 3, 6, '#ff8090');
    p(9, 12, 14, 9, '#c02030');
  },
  mpPotion: (p) => {
    p(14, 5, 4, 4, '#c0c0c0');
    p(13, 4, 6, 2, '#8a6a40');
    p(10, 9, 12, 14, '#2050d0');
    p(11, 10, 3, 6, '#80b0ff');
    p(9, 12, 14, 9, '#2050d0');
  },
};

function makeFire(): THREE.CanvasTexture {
  const [c, ctx] = canvas(64, 64);
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,220,1)');
  g.addColorStop(0.2, 'rgba(255,210,80,1)');
  g.addColorStop(0.5, 'rgba(255,100,20,0.85)');
  g.addColorStop(1, 'rgba(120,10,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  // 炎の舌
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2;
    const r = 18 + Math.random() * 10;
    const f = ctx.createRadialGradient(32 + Math.cos(a) * r, 32 + Math.sin(a) * r, 0, 32 + Math.cos(a) * r, 32 + Math.sin(a) * r, 9);
    f.addColorStop(0, 'rgba(255,150,40,0.8)');
    f.addColorStop(1, 'rgba(255,60,0,0)');
    ctx.fillStyle = f;
    ctx.fillRect(0, 0, 64, 64);
  }
  return toTexture(c);
}

function makeGlow(color: string): THREE.CanvasTexture {
  const [c, ctx] = canvas(64, 64);
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.25, color);
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  return toTexture(c);
}

/* ---------------- 武器オーバーレイ ---------------- */

/**
 * tier: 0=鉄パイプ 1=斧 2=ビームサーベル 3=黄金の剣
 * castTier: 詠唱中の魔法の段階（-1 = 詠唱していない）
 */
export function paintWeapon(cv: HTMLCanvasElement, tier: number, castTier: number) {
  const ctx = cv.getContext('2d')!;
  ctx.clearRect(0, 0, cv.width, cv.height);
  ctx.imageSmoothingEnabled = false;
  const s = 8; // ピクセルサイズ
  const p = (x: number, y: number, w: number, h: number, col: string) => {
    ctx.fillStyle = col;
    ctx.fillRect(x * s, y * s, w * s, h * s);
  };
  /** 右下(手元)から左上へ伸びる斜めの棒 */
  const shaft = (from: number, to: number, w: number, mid: string, hi: string, lo: string) => {
    for (let i = from; i < to; i++) {
      const x = 26 - i, y = 31 - i;
      p(x, y, w, w, mid);
      p(x, y, 1, 1, hi);
      p(x + w - 1, y + w - 1, 1, 1, lo);
    }
  };

  if (tier === 0) {
    // 鉄パイプ：継ぎ手つきの錆びた管
    shaft(0, 21, 3, '#8a8a88', '#c4c4c0', '#4e4e4c');
    p(13, 15, 4, 4, '#6e6c68');
    p(13, 15, 4, 1, '#a8a6a0');
    p(19, 21, 4, 4, '#6e6c68');
    p(19, 21, 4, 1, '#a8a6a0');
    p(5, 10, 3, 3, '#3a3a38'); // 先端の穴
    p(16, 18, 1, 1, '#8a5a30');
    p(10, 14, 2, 1, '#8a5a30'); // 錆
  } else if (tier === 1) {
    // 斧：木の柄と大きな刃
    shaft(0, 20, 2, '#7a4a28', '#a8703c', '#4a2a14');
    p(16, 19, 2, 1, '#3a2010');
    p(19, 22, 2, 1, '#3a2010');
    // 刃（左上）
    p(2, 4, 6, 10, '#9aa0a6');
    p(1, 5, 2, 8, '#d8dee4');
    p(0, 6, 1, 6, '#f4f8fa');
    p(8, 7, 3, 4, '#6a7076');
    p(3, 4, 5, 1, '#c0c6cc');
    p(3, 13, 5, 1, '#5a6066');
    p(5, 8, 2, 2, '#4a4e52'); // 穴
  } else if (tier === 2) {
    // ビームサーベル：光る刃
    ctx.save();
    ctx.shadowColor = '#40e8ff';
    ctx.shadowBlur = 28;
    for (let i = 7; i < 30; i++) {
      const x = 26 - i, y = 31 - i;
      p(x, y, 3, 3, 'rgba(80,230,255,0.85)');
    }
    for (let i = 7; i < 30; i++) {
      const x = 26 - i, y = 31 - i;
      p(x + 1, y + 1, 1, 1, '#f0ffff');
    }
    ctx.restore();
    // 柄
    shaft(0, 7, 3, '#9aa2aa', '#e0e6ec', '#4a5058');
    p(19, 24, 4, 1, '#2a2e34');
    p(22, 27, 2, 2, '#ff4040');
  } else {
    // 黄金の剣：鍔と輝く刃
    ctx.save();
    ctx.shadowColor = '#ffe070';
    ctx.shadowBlur = 18;
    for (let i = 7; i < 29; i++) {
      const x = 26 - i, y = 31 - i;
      p(x, y, 3, 3, '#f2d878');
      p(x, y, 1, 1, '#fffbe8');
      p(x + 2, y + 2, 1, 1, '#b08a28');
    }
    p(0, 4, 2, 2, '#fffbe8'); // 切っ先
    ctx.restore();
    // 鍔
    for (let k = -3; k <= 3; k++) p(19 + k, 24 - k, 2, 2, '#c89a30');
    p(16, 27, 2, 2, '#e04050');
    p(22, 21, 2, 2, '#e04050');
    shaft(0, 6, 2, '#6a3a20', '#9a5a30', '#3a1a08');
    p(26, 31, 2, 2, '#e8c050');
  }
  // 手
  p(23, 25, 6, 5, '#c89878');
  p(22, 26, 2, 3, '#a87858');
  p(24, 30, 6, 2, '#2a2430');

  if (castTier >= 0) {
    const colors = [
      ['rgba(200,230,255,0.95)', 'rgba(90,150,255,0.6)'],
      ['rgba(255,240,200,0.95)', 'rgba(255,110,30,0.65)'],
      ['rgba(255,255,255,1)', 'rgba(150,200,255,0.7)'],
      ['rgba(255,250,220,1)', 'rgba(255,80,20,0.75)'],
    ][castTier];
    const r = castTier === 3 ? 14 : 9;
    const g = ctx.createRadialGradient(8 * s, 26 * s, 0, 8 * s, 26 * s, r * s);
    g.addColorStop(0, colors[0]);
    g.addColorStop(0.4, colors[1]);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 8 * s, 24 * s, 24 * s);
    p(5, 25, 6, 5, '#c89878');
  }
}

function makeWave(): THREE.CanvasTexture {
  const [c, ctx] = canvas(128, 64);
  // 三日月形の斬撃
  ctx.save();
  ctx.shadowColor = '#ffd040';
  ctx.shadowBlur = 14;
  ctx.fillStyle = 'rgba(255,236,150,0.95)';
  ctx.beginPath();
  ctx.ellipse(64, 54, 58, 40, 0, Math.PI, Math.PI * 2);
  ctx.ellipse(64, 62, 52, 30, 0, Math.PI * 2, Math.PI, true);
  ctx.fill();
  ctx.restore();
  ctx.fillStyle = 'rgba(255,255,240,0.9)';
  ctx.beginPath();
  ctx.ellipse(64, 54, 50, 34, 0, Math.PI * 1.1, Math.PI * 1.9);
  ctx.ellipse(64, 58, 48, 30, 0, Math.PI * 1.9, Math.PI * 1.1, true);
  ctx.fill();
  return toTexture(c);
}

/* ---------------- キャッシュ ---------------- */

export interface TextureBank {
  wall: THREE.CanvasTexture[];
  outerWall: THREE.CanvasTexture;
  floor: THREE.CanvasTexture;
  ceiling: THREE.CanvasTexture;
  enemies: Record<EnemyKind, THREE.CanvasTexture[]>;
  statues: THREE.CanvasTexture[][]; // [variant][stage]
  items: Record<ItemKind, THREE.CanvasTexture>;
  magic: THREE.CanvasTexture;
  fire: THREE.CanvasTexture;
  wave: THREE.CanvasTexture;
  stairsGlow: THREE.CanvasTexture;
}

let bank: TextureBank | null = null;

export function getTextures(): TextureBank {
  if (bank) return bank;
  const enemies = {} as Record<EnemyKind, THREE.CanvasTexture[]>;
  (Object.keys(PAINTERS) as EnemyKind[]).forEach((k) => {
    enemies[k] = [sprite(32, 32, PAINTERS[k], 0), sprite(32, 32, PAINTERS[k], 1)];
  });
  const items = {} as Record<ItemKind, THREE.CanvasTexture>;
  (Object.keys(ITEM_PAINTERS) as ItemKind[]).forEach((k) => (items[k] = sprite(32, 32, ITEM_PAINTERS[k])));
  bank = {
    wall: makeWallSet('#dcd9cd', 'rgba(150,125,70,0.18)'),
    outerWall: makeWallSet('#b9b6ab', 'rgba(70,60,40,0.3)')[0],
    floor: makeFloor(),
    ceiling: makeCeiling(),
    enemies,
    statues: [0, 1].map((v) => [0, 1, 2].map((s) => sprite(32, 32, statuePainter(s, v)))),
    items,
    magic: makeGlow('rgba(110,170,255,0.8)'),
    fire: makeFire(),
    wave: makeWave(),
    stairsGlow: makeGlow('rgba(140,230,255,0.7)'),
  };
  return bank;
}
