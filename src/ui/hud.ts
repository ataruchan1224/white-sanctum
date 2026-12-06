import { Tile, type DungeonMap } from '../map/generator';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

export interface HudData {
  hp: number;
  maxHp: number;
  mp: number;
  maxMp: number;
  xp: number;
  xpNext: number;
  level: number;
  weaponLevel: number;
  floor: number;
  weaponName: string;
  magicName: string;
  magicCost: number;
  atk: number;
  vit: number;
  int: number;
  agi: number;
}

export class Hud {
  private log = $('log');
  private flash = $('damage-flash');
  private flashTimer = 0;
  private minimap = $<HTMLCanvasElement>('minimap');
  private mctx = this.minimap.getContext('2d')!;
  private lastText = '';

  show(v: boolean) {
    $('hud').classList.toggle('hidden', !v);
    $('crosshair').style.display = v ? 'block' : 'none';
    $('weapon').style.display = v ? 'block' : 'none';
  }

  update(d: HudData) {
    const text = JSON.stringify(d);
    if (text === this.lastText) return;
    this.lastText = text;
    const pct = (a: number, b: number) => `${Math.max(0, Math.min(100, (a / b) * 100))}%`;
    $('hp-bar').style.width = pct(d.hp, d.maxHp);
    $('mp-bar').style.width = pct(d.mp, d.maxMp);
    $('xp-bar').style.width = pct(d.xp, d.xpNext);
    $('hp-text').textContent = `${Math.ceil(d.hp)}/${d.maxHp}`;
    $('mp-text').textContent = `${Math.floor(d.mp)}/${d.maxMp}`;
    $('xp-text').textContent = `${d.xp}/${d.xpNext}`;
    $('lv-text').textContent = `Lv ${d.level}`;
    $('wlv-text').textContent = `武器Lv ${d.weaponLevel}`;
    $('weapon-name').textContent = d.weaponName;
    $('magic-name').textContent = `${d.magicName}（MP ${d.magicCost}）`;
    $('floor-text').textContent = `B${d.floor}F`;
    $('atk-text').textContent = `ATK ${d.atk}`;
    $('vit-text').textContent = `VIT ${d.vit}`;
    $('int-text').textContent = `INT ${d.int}`;
    $('agi-text').textContent = `AGI ${d.agi}`;
  }

  message(text: string, color = '#ddd') {
    const el = document.createElement('div');
    el.textContent = text;
    el.style.color = color;
    this.log.appendChild(el);
    while (this.log.children.length > 5) this.log.removeChild(this.log.firstChild!);
  }

  clearLog() {
    this.log.innerHTML = '';
  }

  private white = $('white-flash');
  private whiteTimer = 0;

  whiteFlash(strength = 0.4) {
    this.whiteTimer = strength;
    this.white.style.opacity = String(strength);
  }

  damageFlash(strength = 0.55) {
    this.flashTimer = strength;
    this.flash.style.opacity = String(strength);
  }

  tick(dt: number) {
    if (this.whiteTimer > 0) {
      this.whiteTimer = Math.max(0, this.whiteTimer - dt * 2.5);
      this.white.style.opacity = String(this.whiteTimer);
    }
    if (this.flashTimer > 0) {
      this.flashTimer = Math.max(0, this.flashTimer - dt * 1.6);
      this.flash.style.opacity = String(this.flashTimer);
    }
  }

  drawMinimap(map: DungeonMap, explored: Uint8Array, broken: Set<number>, items: { x: number; y: number }[], enemies: { x: number; y: number }[], px: number, py: number, yaw: number) {
    const ctx = this.mctx;
    const W = this.minimap.width;
    const cell = W / Math.max(map.w, map.h);
    ctx.fillStyle = '#050505';
    ctx.fillRect(0, 0, W, W);
    for (let y = 0; y < map.h; y++) {
      for (let x = 0; x < map.w; x++) {
        const i = y * map.w + x;
        if (!explored[i]) continue;
        const t = map.tiles[y][x];
        let c = '#3a3a38';
        if (t === Tile.OuterWall) c = '#6a6862';
        else if (t === Tile.InnerWall) c = '#d8d4c8';
        else if (t === Tile.Statue) c = '#a08060';
        else if (t === Tile.Stairs) c = '#40d8ff';
        else if (broken.has(i)) c = '#2e5a3c';
        ctx.fillStyle = c;
        ctx.fillRect(x * cell, y * cell, cell, cell);
        if (broken.has(i) && t === Tile.Floor) {
          ctx.fillStyle = '#5ac07a';
          ctx.fillRect(x * cell + cell * 0.35, y * cell + cell * 0.35, cell * 0.3, cell * 0.3);
        }
      }
    }
    ctx.fillStyle = '#ffd040';
    for (const it of items) {
      if (!explored[it.y * map.w + it.x]) continue;
      ctx.fillRect(it.x * cell + cell * 0.38, it.y * cell + cell * 0.38, cell * 0.24, cell * 0.24);
    }
    // 敵の位置（赤いドット、探索済みの場所のみ）
    ctx.fillStyle = '#ff2a2a';
    for (const e of enemies) {
      // 探索済みのマスにいる敵だけ表示
      const tx = Math.floor(e.x), ty = Math.floor(e.y);
      if (tx < 0 || ty < 0 || tx >= map.w || ty >= map.h || !explored[ty * map.w + tx]) continue;
      ctx.beginPath();
      ctx.arc(e.x * cell, e.y * cell, Math.max(2.5, cell * 0.32), 0, Math.PI * 2);
      ctx.fill();
    }
    // 自分の位置と向き（敵と区別するため白）
    const cx = px * cell;
    const cy = py * cell;
    const fx = -Math.sin(yaw);
    const fy = -Math.cos(yaw);
    const r = cell * 0.9;
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cx + fx * r, cy + fy * r);
    ctx.lineTo(cx - fx * r * 0.6 + fy * r * 0.55, cy - fy * r * 0.6 - fx * r * 0.55);
    ctx.lineTo(cx - fx * r * 0.6 - fy * r * 0.55, cy - fy * r * 0.6 + fx * r * 0.55);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
}
