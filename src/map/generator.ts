import { BALANCE } from '../config/balance';

export enum Tile {
  Floor = 0,
  OuterWall = 1,
  InnerWall = 2,
  Statue = 3,
  Stairs = 4,
}

export interface Point {
  x: number;
  y: number;
}

export interface DungeonMap {
  w: number;
  h: number;
  /** tiles[y][x] */
  tiles: Tile[][];
  start: Point;
  stairs: Point;
  /** 部屋に属する床タイル（石像・家具の候補） */
  roomTiles: Point[];
}

const rnd = (a: number, b: number) => a + Math.floor(Math.random() * (b - a + 1));

function shuffle<T>(arr: T[]): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function isBlocking(t: Tile): boolean {
  return t === Tile.OuterWall || t === Tile.InnerWall || t === Tile.Statue;
}

export function isBreakable(t: Tile): boolean {
  return t === Tile.InnerWall || t === Tile.Statue;
}

/** 通行可能タイル上の BFS 距離（-1 = 到達不能） */
export function bfs(map: DungeonMap, from: Point): Int32Array {
  const { w, h, tiles } = map;
  const dist = new Int32Array(w * h).fill(-1);
  const q: number[] = [from.y * w + from.x];
  dist[q[0]] = 0;
  let head = 0;
  while (head < q.length) {
    const i = q[head++];
    const x = i % w;
    const y = (i / w) | 0;
    const d = dist[i];
    const nb = [i - 1, i + 1, i - w, i + w];
    const nx = [x - 1, x + 1, x, x];
    const ny = [y, y, y - 1, y + 1];
    for (let k = 0; k < 4; k++) {
      if (nx[k] < 0 || ny[k] < 0 || nx[k] >= w || ny[k] >= h) continue;
      const j = nb[k];
      if (dist[j] !== -1) continue;
      if (isBlocking(tiles[ny[k]][nx[k]])) continue;
      dist[j] = d + 1;
      q.push(j);
    }
  }
  return dist;
}

export function generateDungeon(): DungeonMap {
  const cfg = BALANCE.map;
  // 迷路生成のため奇数サイズに揃える
  const w = cfg.width % 2 === 0 ? cfg.width + 1 : cfg.width;
  const h = cfg.height % 2 === 0 ? cfg.height + 1 : cfg.height;
  const tiles: Tile[][] = [];
  for (let y = 0; y < h; y++) {
    const row: Tile[] = [];
    for (let x = 0; x < w; x++) {
      row.push(x === 0 || y === 0 || x === w - 1 || y === h - 1 ? Tile.OuterWall : Tile.InnerWall);
    }
    tiles.push(row);
  }

  // 1) 再帰的バックトラッカーで迷路を掘る
  const visited = new Set<number>();
  const stack: Point[] = [{ x: 1, y: 1 }];
  visited.add(1 * w + 1);
  tiles[1][1] = Tile.Floor;
  while (stack.length) {
    const cur = stack[stack.length - 1];
    const dirs = shuffle([
      [2, 0],
      [-2, 0],
      [0, 2],
      [0, -2],
    ]);
    let carved = false;
    for (const [dx, dy] of dirs) {
      const nx = cur.x + dx;
      const ny = cur.y + dy;
      if (nx <= 0 || ny <= 0 || nx >= w - 1 || ny >= h - 1) continue;
      if (visited.has(ny * w + nx)) continue;
      tiles[cur.y + dy / 2][cur.x + dx / 2] = Tile.Floor;
      tiles[ny][nx] = Tile.Floor;
      visited.add(ny * w + nx);
      stack.push({ x: nx, y: ny });
      carved = true;
      break;
    }
    if (!carved) stack.pop();
  }

  // 2) 部屋（礼拝室）を掘る
  const roomTiles: Point[] = [];
  for (let i = 0; i < cfg.roomAttempts; i++) {
    const rw = rnd(cfg.roomMinSize, cfg.roomMaxSize) | 1;
    const rh = rnd(cfg.roomMinSize, cfg.roomMaxSize) | 1;
    const rx = rnd(0, Math.floor((w - rw - 2) / 2)) * 2 + 1;
    const ry = rnd(0, Math.floor((h - rh - 2) / 2)) * 2 + 1;
    if (rx + rw >= w - 1 || ry + rh >= h - 1) continue;
    for (let y = ry; y < ry + rh; y++) {
      for (let x = rx; x < rx + rw; x++) {
        tiles[y][x] = Tile.Floor;
        roomTiles.push({ x, y });
      }
    }
  }

  // 3) ループを作るために一部の壁を抜く
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      if (tiles[y][x] !== Tile.InnerWall) continue;
      const horiz = tiles[y][x - 1] === Tile.Floor && tiles[y][x + 1] === Tile.Floor;
      const vert = tiles[y - 1][x] === Tile.Floor && tiles[y + 1][x] === Tile.Floor;
      if ((horiz || vert) && Math.random() < cfg.extraLoopChance) tiles[y][x] = Tile.Floor;
    }
  }

  const map: DungeonMap = { w, h, tiles, start: { x: 1, y: 1 }, stairs: { x: 1, y: 1 }, roomTiles };

  // 4) スタート地点：ランダムな床。ゴール：そこから最も遠い床
  const floors: Point[] = [];
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) if (tiles[y][x] === Tile.Floor) floors.push({ x, y });
  map.start = floors[Math.floor(Math.random() * floors.length)];
  let dist = bfs(map, map.start);
  let best = map.start;
  let bestD = -1;
  for (const p of floors) {
    const d = dist[p.y * w + p.x];
    if (d > bestD) {
      bestD = d;
      best = p;
    }
  }
  // 逆側からも測り直して、両端を可能な限り離す
  map.start = best;
  dist = bfs(map, map.start);
  bestD = -1;
  for (const p of floors) {
    const d = dist[p.y * w + p.x];
    if (d > bestD) {
      bestD = d;
      best = p;
    }
  }
  map.stairs = best;
  tiles[map.stairs.y][map.stairs.x] = Tile.Stairs;

  // 5) 石像・謎の家具を配置（通路を塞いで到達不能にならないように検証）
  const reachableCount = () => {
    const d = bfs(map, map.start);
    let n = 0;
    for (let i = 0; i < d.length; i++) if (d[i] >= 0) n++;
    return n;
  };
  const baseReach = reachableCount();
  const candidates = shuffle([...roomTiles, ...shuffle(floors).slice(0, 40)]);
  let placed = 0;
  let removed = 0;
  for (const p of candidates) {
    if (placed >= cfg.statueCount) break;
    if (tiles[p.y][p.x] !== Tile.Floor) continue;
    if (Math.abs(p.x - map.start.x) + Math.abs(p.y - map.start.y) < 3) continue;
    if (Math.abs(p.x - map.stairs.x) + Math.abs(p.y - map.stairs.y) < 2) continue;
    tiles[p.y][p.x] = Tile.Statue;
    if (reachableCount() === baseReach - removed - 1) {
      placed++;
      removed++;
    } else {
      tiles[p.y][p.x] = Tile.Floor;
    }
  }

  return map;
}
