import * as THREE from 'three';
import { BALANCE, type EnemyKind, type EnemyStats, type MagicTier, type WeaponTier } from '../config/balance';
import { bfs, generateDungeon, isBlocking, isBreakable, Tile, type DungeonMap } from '../map/generator';
import { getTextures, paintWeapon, type ItemKind, type TextureBank } from '../render/textures';
import { AudioSystem, type SoundHandle } from '../audio/audio';
import { Hud } from '../ui/hud';
import { touch } from '../ui/touch';

const T = BALANCE.map.tileSize;
const H = BALANCE.map.wallHeight;
const rand = (a: number, b: number) => a + Math.random() * (b - a);
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

interface Breakable {
  obj: THREE.Mesh | THREE.Sprite;
  hp: number;
  maxHp: number;
  kind: 'wall' | 'statue';
  variant: number;
  stage: number;
}

interface Fixture {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  x: number;
  z: number;
  prone: boolean;
  dead: boolean;
  brightness: number;
  timer: number;
  burst: number;
  toggleT: number;
}

interface Enemy {
  kind: EnemyKind;
  stats: EnemyStats;
  sprite: THREE.Sprite;
  mat: THREE.SpriteMaterial;
  x: number;
  z: number;
  hp: number;
  maxHp: number;
  state: 'wander' | 'chase';
  target: { x: number; z: number } | null;
  dir: [number, number];
  attackCd: number;
  soundT: number;
  sound: SoundHandle | null;
  silenced: boolean;
  frameT: number;
  frame: number;
  hitT: number;
  bobT: number;
  stuckT: number;
  alive: boolean;
}

interface Item {
  kind: ItemKind;
  sprite: THREE.Sprite;
  x: number;
  z: number;
  tx: number;
  ty: number;
  t: number;
}

interface Projectile {
  kind: 'orb' | 'fire' | 'wave';
  sprite: THREE.Sprite;
  x: number;
  y: number;
  z: number;
  dx: number;
  dz: number;
  speed: number;
  life: number;
  dmg: number;
  wallHits: number;
  /** 貫通する斬撃波が同じ敵に二度当たらないように */
  hitSet: Set<Enemy>;
  trailT: number;
  color: number;
}

interface Fx {
  objs: THREE.Object3D[];
  mats: THREE.Material[];
  geos: THREE.BufferGeometry[];
  life: number;
  max: number;
  /** k = 残り寿命の割合（1→0） */
  update?: (k: number) => void;
}

function tierFor<T extends { minLevel: number }>(tiers: T[], level: number): T {
  let t = tiers[0];
  for (const x of tiers) if (level >= x.minLevel) t = x;
  return t;
}

interface Burst {
  mat: THREE.MeshLambertMaterial;
  life: number;
  maxLife: number;
  parts: { mesh: THREE.Mesh; vx: number; vy: number; vz: number; rx: number; ry: number; size: number }[];
}

export interface PlayerStats {
  hp: number;
  maxHp: number;
  mp: number;
  maxMp: number;
  xp: number;
  level: number;
  weaponLevel: number;
  atk: number;
  vit: number;
  int: number;
  agi: number;
  kills: number;
}

export interface RunSummary {
  level: number;
  kills: number;
  floor: number;
  weaponLevel: number;
}

export interface GameCallbacks {
  onGameOver(s: RunSummary): void;
  onClear(s: RunSummary): void;
}

const ENEMY_COLORS: Record<EnemyKind, number> = {
  cultist: 0x3a2f42,
  zombie: 0x6f8a4c,
  robot: 0x8a9096,
  cat: 0x6b5a4a,
  ghost: 0xe8ecff,
};

export class Game {
  private renderer: THREE.WebGLRenderer;
  private camera: THREE.PerspectiveCamera;
  private scene = new THREE.Scene();
  private tex: TextureBank;
  private wallMats: THREE.MeshLambertMaterial[] = [];
  private map!: DungeonMap;
  private breakables = new Map<number, Breakable>();
  private broken = new Set<number>();
  private explored!: Uint8Array;
  private exploreT = 0;
  private flow!: Int32Array;
  private flowKey = -1;
  private fixtures: Fixture[] = [];
  private lightPool: THREE.PointLight[] = [];
  private stairsMat!: THREE.MeshBasicMaterial;
  private stairsInner!: THREE.MeshBasicMaterial;
  private enemies: Enemy[] = [];
  private items: Item[] = [];
  private projectiles: Projectile[] = [];
  private bursts: Burst[] = [];
  private fx: Fx[] = [];
  private flashLight = new THREE.PointLight(0xffffff, 0, 16, 1.4);
  private flashT = 0;
  private flashMax = 1;
  private flashPeak = 0;
  private shakeT = 0;
  private crumbleCooldown = 0;
  private lastWeaponTier = 0;
  private lastMagicTier = 0;
  private debrisGeo = new THREE.BoxGeometry(1, 1, 1);
  private keys = new Set<string>();
  private mouse = new Set<number>();
  private state: 'idle' | 'playing' | 'over' | 'clear' = 'idle';
  private floor = 1;
  private clock = new THREE.Clock();
  private hudT = 0;

  // プレイヤー
  private px = 0;
  private pz = 0;
  private yaw = 0;
  private p!: PlayerStats;
  private attackCd = 0;
  private magicCd = 0;
  private invuln = 0;
  private swingT = 0;
  private castT = 0;
  private bobT = 0;
  private stepT = 0;
  private weaponCanvas = document.getElementById('weapon') as HTMLCanvasElement;
  private weaponPaintKey = '';

  constructor(
    container: HTMLElement,
    private audio: AudioSystem,
    private hud: Hud,
    private cb: GameCallbacks,
  ) {
    this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, touch.active ? BALANCE.touch.pixelRatio : 1.5));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(this.renderer.domElement);
    this.camera = new THREE.PerspectiveCamera(72, window.innerWidth / window.innerHeight, 0.05, 80);
    this.camera.rotation.order = 'YXZ';
    this.tex = getTextures();
    this.wallMats = this.tex.wall.map((t) => new THREE.MeshLambertMaterial({ map: t }));
    this.bindInput();
    window.addEventListener('resize', () => this.onResize());
    this.renderer.setAnimationLoop(() => this.frame());
  }

  /* ================= ライフサイクル ================= */

  newRun() {
    const s = BALANCE.player.startStats;
    this.p = {
      hp: 0, maxHp: 0, mp: 0, maxMp: 0, xp: 0, level: 1, weaponLevel: 1,
      atk: s.atk, vit: s.vit, int: s.int, agi: s.agi, kills: 0,
    };
    this.recalcMax();
    this.p.hp = this.p.maxHp;
    this.p.mp = this.p.maxMp;
    this.floor = 1;
    this.lastWeaponTier = 0;
    this.lastMagicTier = 0;
    this.hud.clearLog();
    this.buildLevel();
    this.hud.message('教会の奥から、何かの気配がする…', '#c8b0ff');
  }

  nextFloor() {
    this.floor++;
    this.buildLevel();
    this.hud.message(`B${this.floor}F：さらに深く潜った。妹の気配が近い…`, '#c8b0ff');
  }

  private recalcMax() {
    const P = BALANCE.player;
    this.p.maxHp = Math.round(P.baseHP + this.p.vit * P.hpPerVit);
    this.p.maxMp = Math.round(P.baseMP + this.p.int * P.mpPerInt);
  }

  private xpNext() {
    return Math.round(BALANCE.level.xpBase * Math.pow(this.p.level, BALANCE.level.xpGrowth));
  }

  private disposeScene() {
    for (const e of this.enemies) e.sound?.stop();
    this.audio.stopSpeech();
    this.scene.traverse((o) => {
      if (o instanceof THREE.Mesh || o instanceof THREE.Sprite) {
        if (o.geometry !== this.debrisGeo && o instanceof THREE.Mesh) o.geometry.dispose();
        const m = o.material as THREE.Material;
        if (!this.wallMats.includes(m as THREE.MeshLambertMaterial)) m.dispose();
      }
    });
    this.scene = new THREE.Scene();
  }

  private buildLevel() {
    this.disposeScene();
    const R = BALANCE.render;
    this.scene.background = new THREE.Color(R.fogColor);
    this.scene.fog = new THREE.FogExp2(R.fogColor, R.fogDensity);
    this.scene.add(new THREE.AmbientLight(0xffffff, R.ambientIntensity));

    this.map = generateDungeon();
    const { w, h, tiles } = this.map;
    this.breakables.clear();
    this.broken.clear();
    this.enemies = [];
    this.items = [];
    this.projectiles = [];
    this.bursts = [];
    this.fx = [];
    this.fixtures = [];
    this.flashT = 0;
    this.flashLight.intensity = 0;
    this.scene.add(this.flashLight);
    this.explored = new Uint8Array(w * h);
    this.flowKey = -1;

    // 床と天井
    this.tex.floor.repeat.set(w, h);
    this.tex.ceiling.repeat.set(w, h);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(w * T, h * T), new THREE.MeshLambertMaterial({ map: this.tex.floor }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.set((w * T) / 2, 0, (h * T) / 2);
    this.scene.add(floor);
    const ceil = new THREE.Mesh(new THREE.PlaneGeometry(w * T, h * T), new THREE.MeshLambertMaterial({ map: this.tex.ceiling }));
    ceil.rotation.x = Math.PI / 2;
    ceil.position.set((w * T) / 2, H, (h * T) / 2);
    this.scene.add(ceil);

    // 壁・石像
    const boxGeo = new THREE.BoxGeometry(T, H, T);
    const outerMat = new THREE.MeshLambertMaterial({ map: this.tex.outerWall });
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const t = tiles[y][x];
        const cx = x * T + T / 2;
        const cz = y * T + T / 2;
        if (t === Tile.OuterWall) {
          // 内側に面していない外壁は省略
          const visible = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => {
            const nx = x + dx, ny = y + dy;
            return nx >= 0 && ny >= 0 && nx < w && ny < h && tiles[ny][nx] !== Tile.OuterWall;
          });
          if (!visible) continue;
          const m = new THREE.Mesh(boxGeo, outerMat);
          m.position.set(cx, H / 2, cz);
          this.scene.add(m);
        } else if (t === Tile.InnerWall) {
          const m = new THREE.Mesh(boxGeo, this.wallMats[0]);
          m.position.set(cx, H / 2, cz);
          this.scene.add(m);
          const hp = BALANCE.walls.innerWallHP;
          this.breakables.set(y * w + x, { obj: m, hp, maxHp: hp, kind: 'wall', variant: 0, stage: 0 });
        } else if (t === Tile.Statue) {
          const variant = Math.random() < 0.6 ? 0 : 1;
          const mat = new THREE.SpriteMaterial({ map: this.tex.statues[variant][0], transparent: true, alphaTest: 0.2 });
          const s = new THREE.Sprite(mat);
          s.scale.set(T * 0.85, T * 0.95, 1);
          s.position.set(cx, (T * 0.95) / 2, cz);
          this.scene.add(s);
          const hp = BALANCE.walls.statueHP;
          this.breakables.set(y * w + x, { obj: s, hp, maxHp: hp, kind: 'statue', variant, stage: 0 });
        }
      }
    }
    // boxGeo は共有なので最初のメッシュの dispose で一緒に解放される（重複 dispose は無害）

    this.buildStairs();
    this.buildFixtures();

    // プレイヤー
    this.px = this.map.start.x * T + T / 2;
    this.pz = this.map.start.y * T + T / 2;
    // 開けている方向を向く
    const dirs: [number, number, number][] = [[0, -1, 0], [-1, 0, Math.PI / 2], [0, 1, Math.PI], [1, 0, -Math.PI / 2]];
    const open = dirs.find(([dx, dy]) => !isBlocking(tiles[this.map.start.y + dy][this.map.start.x + dx]));
    this.yaw = open ? open[2] : 0;
    this.scene.add(this.camera);
    const pl = new THREE.PointLight(0xfff2dd, R.playerLightIntensity, R.playerLightDistance, R.playerLightDecay);
    pl.position.set(0, 0.1, 0.2);
    this.camera.add(pl);

    this.spawnEnemies();
    this.state = 'playing';
    this.clock.getDelta();
  }

  private buildStairs() {
    const { x, y } = this.map.stairs;
    const cx = x * T + T / 2;
    const cz = y * T + T / 2;
    this.stairsMat = new THREE.MeshBasicMaterial({
      color: 0x7fdcff, transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false,
    });
    const outer = new THREE.Mesh(new THREE.CylinderGeometry(T * 0.38, T * 0.38, H, 20, 1, true), this.stairsMat);
    outer.position.set(cx, H / 2, cz);
    this.scene.add(outer);
    this.stairsInner = new THREE.MeshBasicMaterial({
      color: 0xe8fbff, transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
    });
    const inner = new THREE.Mesh(new THREE.CylinderGeometry(T * 0.12, T * 0.12, H, 12, 1, true), this.stairsInner);
    inner.position.set(cx, H / 2, cz);
    this.scene.add(inner);
    // 下り階段（床の黒い穴と段）
    for (let i = 0; i < 4; i++) {
      const step = new THREE.Mesh(
        new THREE.BoxGeometry(T * 0.7, 0.02, T * 0.16),
        new THREE.MeshLambertMaterial({ color: new THREE.Color().setScalar(0.5 - i * 0.12) }),
      );
      step.position.set(cx, 0.01 + i * 0.001, cz - T * 0.24 + i * T * 0.16);
      this.scene.add(step);
    }
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.tex.stairsGlow, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
    glow.scale.set(T * 1.6, T * 1.6, 1);
    glow.position.set(cx, H * 0.5, cz);
    this.scene.add(glow);
    const light = new THREE.PointLight(0x80e0ff, 5, 8, 1.5);
    light.position.set(cx, H * 0.6, cz);
    this.scene.add(light);
  }

  private buildFixtures() {
    const R = BALANCE.render;
    const { w, h, tiles } = this.map;
    const has = new Set<number>();
    const geoX = new THREE.BoxGeometry(T * 0.7, 0.05, T * 0.14);
    const geoZ = new THREE.BoxGeometry(T * 0.14, 0.05, T * 0.7);
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        if (tiles[y][x] !== Tile.Floor && tiles[y][x] !== Tile.Statue) continue;
        if (Math.random() > R.fluorescentChance) continue;
        if (has.has(y * w + x - 1) || has.has((y - 1) * w + x) || has.has((y - 1) * w + x - 1) || has.has((y - 1) * w + x + 1)) continue;
        has.add(y * w + x);
        const mat = new THREE.MeshBasicMaterial({ color: 0xffffff });
        // 通路の向きに合わせる
        const horizontal = !isBlocking(tiles[y][x - 1]) || !isBlocking(tiles[y][x + 1]);
        const mesh = new THREE.Mesh(horizontal ? geoX : geoZ, mat);
        const fx = x * T + T / 2;
        const fz = y * T + T / 2;
        mesh.position.set(fx, H - 0.03, fz);
        this.scene.add(mesh);
        const dead = Math.random() < R.fluorescentDeadChance;
        this.fixtures.push({
          mesh, mat, x: fx, z: fz, dead,
          prone: !dead && Math.random() < R.fluorescentFlickerChance,
          brightness: dead ? 0 : 1, timer: rand(R.flickerIdle[0], R.flickerIdle[1]), burst: 0, toggleT: 0,
        });
        if (dead) mat.color.setScalar(0.12);
      }
    }
    // 光源は固定数（シェーダの再コンパイルを避ける）
    this.lightPool = [];
    const lightCount = touch.active ? BALANCE.touch.maxActiveFluorescentLights : R.maxActiveFluorescentLights;
    for (let i = 0; i < lightCount; i++) {
      const l = new THREE.PointLight(0xeef4ff, 0, R.fluorescentDistance, R.fluorescentDecay);
      l.position.set(0, -10, 0);
      this.scene.add(l);
      this.lightPool.push(l);
    }
  }

  private spawnEnemies() {
    const E = BALANCE.enemies;
    const { w, h, tiles } = this.map;
    const dist = bfs(this.map, this.map.start);
    const cands: [number, number][] = [];
    for (let y = 1; y < h - 1; y++)
      for (let x = 1; x < w - 1; x++)
        if (tiles[y][x] === Tile.Floor && dist[y * w + x] >= E.minSpawnDistanceTiles) cands.push([x, y]);
    for (let i = cands.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [cands[i], cands[j]] = [cands[j], cands[i]];
    }
    const kinds = Object.keys(E.types) as EnemyKind[];
    const total = kinds.reduce((a, k) => a + E.types[k].spawnWeight, 0);
    const n = Math.min(cands.length, E.count + (this.floor - 1) * E.countPerFloor);
    const hpScale = 1 + (this.floor - 1) * E.hpScalePerFloor;
    for (let i = 0; i < n; i++) {
      // 最初の5体は5種類を1体ずつ保証
      let kind: EnemyKind;
      if (i < kinds.length) kind = kinds[i];
      else {
        let r = Math.random() * total;
        kind = kinds[0];
        for (const k of kinds) {
          r -= E.types[k].spawnWeight;
          if (r <= 0) {
            kind = k;
            break;
          }
        }
      }
      const [tx, ty] = cands[i];
      this.addEnemy(kind, tx * T + T / 2, ty * T + T / 2, hpScale);
    }
  }

  private addEnemy(kind: EnemyKind, x: number, z: number, hpScale: number) {
    const stats = BALANCE.enemies.types[kind];
    const mat = new THREE.SpriteMaterial({
      map: this.tex.enemies[kind][0], transparent: true, alphaTest: 0.1, opacity: kind === 'ghost' ? 0.78 : 1,
      depthWrite: kind !== 'ghost',
    });
    const sprite = new THREE.Sprite(mat);
    sprite.scale.set(stats.scale[0], stats.scale[1], 1);
    this.scene.add(sprite);
    const hp = Math.round(stats.hp * hpScale);
    this.enemies.push({
      kind, stats, sprite, mat, x, z, hp, maxHp: hp, state: 'wander', target: null, dir: [0, 0],
      attackCd: 0, soundT: rand(0, stats.soundInterval[1]), sound: null, silenced: false,
      frameT: Math.random(), frame: 0, hitT: 0, bobT: Math.random() * 10, stuckT: 0, alive: true,
    });
  }

  /* ================= 入力 ================= */

  private bindInput() {
    window.addEventListener('keydown', (e) => {
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
      this.keys.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => {
      this.keys.clear();
      this.mouse.clear();
    });
    const el = this.renderer.domElement;
    el.addEventListener('mousedown', (e) => {
      e.preventDefault();
      if (touch.active) return; // タッチ端末ではボタンで攻撃する
      this.mouse.add(e.button);
    });
    window.addEventListener('mouseup', (e) => this.mouse.delete(e.button));
    el.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  private k(...codes: string[]) {
    return codes.some((c) => this.keys.has(c));
  }

  private onResize() {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  }

  /* ================= 衝突・視線 ================= */

  private tileAt(wx: number, wz: number): Tile {
    const x = Math.floor(wx / T);
    const y = Math.floor(wz / T);
    if (x < 0 || y < 0 || x >= this.map.w || y >= this.map.h) return Tile.OuterWall;
    return this.map.tiles[y][x];
  }

  private blocked(x: number, z: number, r: number): boolean {
    const x0 = Math.floor((x - r) / T), x1 = Math.floor((x + r) / T);
    const y0 = Math.floor((z - r) / T), y1 = Math.floor((z + r) / T);
    for (let ty = y0; ty <= y1; ty++) {
      for (let tx = x0; tx <= x1; tx++) {
        if (tx < 0 || ty < 0 || tx >= this.map.w || ty >= this.map.h) return true;
        const t = this.map.tiles[ty][tx];
        if (!isBlocking(t)) continue;
        // 石像は少し小さめの当たり判定
        const pad = t === Tile.Statue ? T * 0.15 : 0;
        const cx = clamp(x, tx * T + pad, (tx + 1) * T - pad);
        const cz = clamp(z, ty * T + pad, (ty + 1) * T - pad);
        if ((x - cx) ** 2 + (z - cz) ** 2 < r * r) return true;
      }
    }
    return false;
  }

  /** 壁（石像以外）に遮られずに見通せるか */
  private los(x0: number, z0: number, x1: number, z1: number): boolean {
    const d = Math.hypot(x1 - x0, z1 - z0);
    const n = Math.ceil(d / 0.25);
    const tx1 = Math.floor(x1 / T), ty1 = Math.floor(z1 / T);
    for (let i = 1; i < n; i++) {
      const x = x0 + ((x1 - x0) * i) / n;
      const z = z0 + ((z1 - z0) * i) / n;
      const tx = Math.floor(x / T), ty = Math.floor(z / T);
      if (tx === tx1 && ty === ty1) return true;
      const t = this.tileAt(x, z);
      if (t === Tile.OuterWall || t === Tile.InnerWall) return false;
    }
    return true;
  }

  /* ================= メインループ ================= */

  private frame() {
    const dt = Math.min(this.clock.getDelta(), 0.05);
    if (this.state === 'playing') this.update(dt);
    this.hud.tick(dt);
    if (this.map) this.renderer.render(this.scene, this.camera);
  }

  private update(dt: number) {
    this.updatePlayer(dt);
    this.updateCombat(dt);
    this.updateProjectiles(dt);
    this.updateEnemies(dt);
    this.updateItems(dt);
    this.updateBursts(dt);
    this.updateFx(dt);
    this.crumbleCooldown -= dt;
    this.checkTierChange();
    this.updateFixtures(dt);
    this.updateStairs(dt);
    this.updateExplored(dt);
    this.updateWeaponOverlay(dt);

    this.hudT -= dt;
    if (this.hudT <= 0) {
      this.hudT = 0.1;
      this.hud.update({
        hp: this.p.hp, maxHp: this.p.maxHp, mp: this.p.mp, maxMp: this.p.maxMp,
        xp: this.p.xp, xpNext: this.xpNext(), level: this.p.level, weaponLevel: this.p.weaponLevel,
        floor: this.floor, weaponName: this.weaponTier.name, magicName: this.magicTier.name, magicCost: this.magicTier.mpCost, atk: this.p.atk, vit: this.p.vit, int: this.p.int, agi: this.p.agi,
      });
      this.hud.drawMinimap(
        this.map, this.explored, this.broken, this.items.map((i) => ({ x: i.tx, y: i.ty })),
        this.enemies.filter((e) => e.alive).map((e) => ({ x: e.x / T, y: e.z / T })),
        this.px / T, this.pz / T, this.yaw,
      );
    }

    // ゴール判定
    const tx = Math.floor(this.px / T), ty = Math.floor(this.pz / T);
    if (tx === this.map.stairs.x && ty === this.map.stairs.y) this.reachStairs();
  }

  private get fwd(): [number, number] {
    return [-Math.sin(this.yaw), -Math.cos(this.yaw)];
  }

  private updatePlayer(dt: number) {
    const P = BALANCE.player;
    const turn = (this.k('KeyQ', 'ArrowLeft') ? 1 : 0) - (this.k('KeyE', 'ArrowRight') ? 1 : 0);
    this.yaw += turn * P.turnSpeed * dt;
    // スマホ：右側ドラッグで旋回（右へドラッグ＝右を向く）
    if (touch.turnPx !== 0) {
      this.yaw -= touch.turnPx * BALANCE.touch.lookSensitivity;
      touch.turnPx = 0;
    }
    let f = (this.k('KeyW', 'ArrowUp') ? 1 : 0) - (this.k('KeyS', 'ArrowDown') ? 1 : 0);
    let s = (this.k('KeyD') ? 1 : 0) - (this.k('KeyA') ? 1 : 0);
    // スマホ：仮想スティック（アナログ入力）
    f = clamp(f - touch.moveY, -1, 1);
    s = clamp(s + touch.moveX, -1, 1);
    const [fx, fz] = this.fwd;
    const rx = Math.cos(this.yaw), rz = -Math.sin(this.yaw);
    let mx = fx * f + rx * s;
    let mz = fz * f + rz * s;
    const len = Math.hypot(mx, mz);
    const moving = len > 0.01;
    if (moving) {
      const speed = P.baseMoveSpeed + this.p.agi * P.moveSpeedPerAgi;
      // スティックを少しだけ倒したときはゆっくり歩く
      const amount = Math.min(1, len);
      mx = (mx / len) * speed * amount * dt;
      mz = (mz / len) * speed * amount * dt;
      if (!this.blocked(this.px + mx, this.pz, P.radius)) this.px += mx;
      if (!this.blocked(this.px, this.pz + mz, P.radius)) this.pz += mz;
      this.bobT += dt * (6 + this.p.agi * 0.25);
      this.stepT -= dt;
      if (this.stepT <= 0) {
        this.stepT = 0.42;
        this.audio.playerStep();
      }
    }
    const bob = moving ? Math.sin(this.bobT * 2) * 0.04 : 0;
    let sx = 0, sy = 0;
    if (this.shakeT > 0) {
      this.shakeT -= dt;
      const a = this.shakeT * 0.3;
      sx = rand(-a, a);
      sy = rand(-a, a);
    }
    this.camera.position.set(this.px + sx, P.eyeHeight + bob + sy, this.pz);
    this.camera.rotation.set(0, this.yaw, 0);

    this.p.mp = Math.min(this.p.maxMp, this.p.mp + P.mpRegen * dt);
    this.invuln = Math.max(0, this.invuln - dt);
  }

  /* ================= 戦闘 ================= */

  private updateCombat(dt: number) {
    this.attackCd -= dt;
    this.magicCd -= dt;
    if ((this.k('Space') || this.mouse.has(0) || touch.attack) && this.attackCd <= 0) this.meleeAttack();
    if ((this.k('KeyF') || this.mouse.has(2) || touch.magic) && this.magicCd <= 0) this.castMagic();
  }

  /** その階のカルト教団員のHP（攻撃回数の基準） */
  private cultistHp() {
    const E = BALANCE.enemies;
    return Math.round(E.types.cultist.hp * (1 + (this.floor - 1) * E.hpScalePerFloor));
  }

  /**
   * 「カルト教団員を hits 回で倒せる」ダメージ。
   * ステータスによる上乗せは、必要回数が減らない範囲に収める。
   */
  private tierDamage(hits: number, statBonus: number) {
    const hp = this.cultistHp();
    let d = (hp / (hits - 0.3)) * rand(0.97, 1.03) * (1 + Math.max(0, statBonus));
    if (hits > 1) d = Math.min(d, (hp / (hits - 1)) * 0.97);
    return Math.round(d * 10) / 10;
  }

  get weaponTier(): WeaponTier {
    return tierFor(BALANCE.weapon.tiers, this.p.weaponLevel);
  }

  get magicTier(): MagicTier {
    return tierFor(BALANCE.magic.tiers, this.p.level);
  }

  private weaponDamage() {
    const bonus = (this.p.atk - BALANCE.player.startStats.atk) * BALANCE.weapon.bonusPerAtk;
    return this.tierDamage(this.weaponTier.hitsToKillCultist, bonus);
  }

  private magicDamage() {
    const bonus = (this.p.int - BALANCE.player.startStats.int) * BALANCE.magic.bonusPerInt;
    return this.tierDamage(this.magicTier.hitsToKillCultist, bonus);
  }

  private meleeAttack() {
    const W = BALANCE.weapon;
    const tier = this.weaponTier;
    const ti = BALANCE.weapon.tiers.indexOf(tier);
    this.attackCd = tier.cooldown;
    this.swingT = 0.001;
    this.audio.swing(ti);
    const [fx, fz] = this.fwd;
    const dmg = this.weaponDamage();

    // 黄金の剣：剣の軌道が飛び出す（近〜中距離）
    if (ti === 3) this.launchWave(fx, fz, dmg, tier.wallHits);

    // 敵を優先
    let best: Enemy | null = null;
    let bestD = Infinity;
    const cosArc = Math.cos((W.arcDeg * Math.PI) / 180);
    for (const e of this.enemies) {
      if (!e.alive) continue;
      const dx = e.x - this.px, dz = e.z - this.pz;
      const d = Math.hypot(dx, dz);
      if (d > tier.range + 0.3) continue;
      const dot = d < 0.01 ? 1 : (dx * fx + dz * fz) / d;
      if (dot < cosArc && d > 0.7) continue;
      if (!e.stats.passWalls && !this.los(this.px, this.pz, e.x, e.z)) continue;
      if (d < bestD) {
        bestD = d;
        best = e;
      }
    }
    if (best) {
      if (ti === 3) {
        // 斬撃波と二重に当たらないよう、近接の一撃として処理済みにする
        const w = this.projectiles[this.projectiles.length - 1];
        w?.hitSet.add(best);
      }
      this.damageEnemy(best, dmg, fx, fz);
      if (ti === 2) this.spawnBurst(best.x, 1.0, best.z, 8, 0x60f0ff, 0.05, 0.4, true);
      return;
    }
    // 目の前の壁・石像
    for (let t = 0.2; t <= tier.range; t += 0.1) {
      const x = this.px + fx * t, z = this.pz + fz * t;
      const tile = this.tileAt(x, z);
      if (tile === Tile.Statue) {
        // 石像はスプライトなので少し内側まで判定
        const tx = Math.floor(x / T), ty = Math.floor(z / T);
        if (Math.hypot(x - (tx * T + T / 2), z - (ty * T + T / 2)) > T * 0.45) continue;
      }
      if (isBlocking(tile)) {
        const tx = Math.floor(x / T), ty = Math.floor(z / T);
        if (isBreakable(tile)) {
          if (ti !== 3) this.damageBreakable(tx, ty, tier.wallHits, x - fx * 0.1, z - fz * 0.1);
        } else {
          this.audio.hit(true);
          this.spawnBurst(x - fx * 0.15, 1.1, z - fz * 0.15, 5, 0x9a978c, 0.05, 0.6);
        }
        return;
      }
    }
  }

  private launchWave(fx: number, fz: number, dmg: number, wallHits: number) {
    const W = BALANCE.weapon;
    const sprite = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: this.tex.wave, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }),
    );
    sprite.scale.set(1.9, 0.9, 1);
    const x = this.px + fx * 0.6, z = this.pz + fz * 0.6, y = BALANCE.player.eyeHeight - 0.2;
    sprite.position.set(x, y, z);
    this.scene.add(sprite);
    this.projectiles.push({
      kind: 'wave', sprite, x, y, z, dx: fx, dz: fz, speed: W.waveSpeed, life: W.waveRange / W.waveSpeed,
      dmg, wallHits, hitSet: new Set(), trailT: 0, color: 0xffe070,
    });
  }

  private castMagic() {
    const M = BALANCE.magic;
    const tier = this.magicTier;
    if (this.p.mp < tier.mpCost) {
      this.magicCd = 0.4;
      this.audio.noMana();
      this.hud.message(`MPが足りない…（${tier.name}：MP ${tier.mpCost}）`, '#8aa0ff');
      return;
    }
    this.p.mp -= tier.mpCost;
    this.magicCd = tier.cooldown;
    this.castT = 0.3;
    const [fx, fz] = this.fwd;
    const dmg = this.magicDamage();

    if (tier.kind === 'thunder') {
      this.castThunder(fx, fz, dmg, tier.wallHits);
      return;
    }
    if (tier.kind === 'explosion') {
      this.castExplosion(dmg);
      return;
    }
    const fire = tier.kind === 'fire';
    this.audio.magic(fire ? 1 : 0);
    const sprite = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: fire ? this.tex.fire : this.tex.magic, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }),
    );
    const sz = fire ? 0.85 : 0.55;
    sprite.scale.set(sz, sz, 1);
    const x = this.px + fx * 0.5, z = this.pz + fz * 0.5, y = BALANCE.player.eyeHeight - 0.25;
    sprite.position.set(x, y, z);
    this.scene.add(sprite);
    this.projectiles.push({
      kind: fire ? 'fire' : 'orb', sprite, x, y, z, dx: fx, dz: fz, speed: M.projectileSpeed, life: M.projectileLifetime,
      dmg, wallHits: tier.wallHits, hitSet: new Set(), trailT: 0, color: fire ? 0xff7020 : 0x80b0ff,
    });
  }

  /** 落雷：正面の敵（いなければ正面の壁・床）に頭上から雷を落とす */
  private castThunder(fx: number, fz: number, dmg: number, wallHits: number) {
    const M = BALANCE.magic;
    const cosArc = Math.cos((M.thunderArcDeg * Math.PI) / 180);
    let target: Enemy | null = null;
    let bestD = Infinity;
    for (const e of this.enemies) {
      if (!e.alive) continue;
      const dx = e.x - this.px, dz = e.z - this.pz;
      const d = Math.hypot(dx, dz);
      if (d > M.thunderRange) continue;
      if (d > 0.7 && (dx * fx + dz * fz) / d < cosArc) continue;
      if (!this.los(this.px, this.pz, e.x, e.z)) continue;
      if (d < bestD) {
        bestD = d;
        target = e;
      }
    }
    let x: number, z: number;
    if (target) {
      x = target.x;
      z = target.z;
    } else {
      // 正面に向かって最初の障害物 or 射程端
      x = this.px + fx * M.thunderRange;
      z = this.pz + fz * M.thunderRange;
      for (let t = 0.5; t <= M.thunderRange; t += 0.1) {
        const tx = this.px + fx * t, tz = this.pz + fz * t;
        const tile = this.tileAt(tx, tz);
        if (isBlocking(tile)) {
          if (isBreakable(tile)) this.damageBreakable(Math.floor(tx / T), Math.floor(tz / T), wallHits, tx - fx * 0.3, tz - fz * 0.3);
          x = tx - fx * 0.3;
          z = tz - fz * 0.3;
          break;
        }
      }
    }
    this.lightningBolt(x, z);
    this.audio.thunder();
    this.hud.whiteFlash(0.35);
    this.flash(x, 1.5, z, 0xcce6ff, 40, 0.25);
    this.spawnBurst(x, 0.2, z, 14, 0xd0e8ff, 0.06, 0.6, true, 0.3);
    if (target) this.damageEnemy(target, dmg, fx, fz);
  }

  private lightningBolt(x: number, z: number) {
    const geos: THREE.BufferGeometry[] = [];
    const mats: THREE.Material[] = [];
    const objs: THREE.Object3D[] = [];
    const core = new THREE.MeshBasicMaterial({ color: 0xf4fbff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
    const halo = new THREE.MeshBasicMaterial({ color: 0x6aa8ff, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
    mats.push(core, halo);
    const addPath = (pts: THREE.Vector3[], w: number) => {
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i], b = pts[i + 1];
        const len = a.distanceTo(b);
        for (const [m, ww] of [[core, w], [halo, w * 3.5]] as const) {
          const g = new THREE.BoxGeometry(ww, ww, len);
          geos.push(g);
          const mesh = new THREE.Mesh(g, m);
          mesh.position.copy(a).add(b).multiplyScalar(0.5);
          mesh.lookAt(b);
          this.scene.add(mesh);
          objs.push(mesh);
        }
      }
    };
    const main: THREE.Vector3[] = [];
    const n = 9;
    for (let i = 0; i <= n; i++) {
      const y = H - (H * i) / n;
      const j = i === 0 || i === n ? 0 : 0.35;
      main.push(new THREE.Vector3(x + rand(-j, j), Math.max(0.02, y), z + rand(-j, j)));
    }
    addPath(main, 0.05);
    // 枝分かれ
    for (let k = 0; k < 3; k++) {
      const start = main[1 + Math.floor(Math.random() * (n - 2))];
      const br = [start.clone()];
      for (let i = 0; i < 3; i++) {
        const p = br[br.length - 1];
        br.push(new THREE.Vector3(p.x + rand(-0.5, 0.5), Math.max(0.05, p.y - rand(0.2, 0.5)), p.z + rand(-0.5, 0.5)));
      }
      addPath(br, 0.025);
    }
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.tex.magic, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
    glow.scale.set(2.2, 2.2, 1);
    glow.position.set(x, 0.3, z);
    this.scene.add(glow);
    objs.push(glow);
    mats.push(glow.material);
    this.fx.push({
      objs, mats, geos, life: 0.32, max: 0.32,
      update: (k) => {
        // チカチカと明滅しながら消える
        const v = k * (Math.random() < 0.3 ? 0.3 : 1);
        core.opacity = v;
        halo.opacity = v * 0.5;
        glow.material.opacity = v;
      },
    });
  }

  /** 大爆発：自分の周囲の壁・石像・敵をまとめて吹き飛ばす */
  private castExplosion(dmg: number) {
    const M = BALANCE.magic;
    const r = M.explosionRadius;
    this.audio.explosion();
    this.hud.whiteFlash(0.55);
    this.shakeT = 0.5;
    this.flash(this.px, 1.3, this.pz, 0xff9040, 60, 0.6);

    // 火球が広がるエフェクト
    const geo = new THREE.SphereGeometry(1, 24, 16);
    const mat = new THREE.MeshBasicMaterial({ color: 0xff8030, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false });
    const ball = new THREE.Mesh(geo, mat);
    ball.position.set(this.px, 1.0, this.pz);
    this.scene.add(ball);
    const geo2 = new THREE.SphereGeometry(1, 16, 12);
    const mat2 = new THREE.MeshBasicMaterial({ color: 0xfff0b0, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false });
    const core = new THREE.Mesh(geo2, mat2);
    core.position.copy(ball.position);
    this.scene.add(core);
    this.fx.push({
      objs: [ball, core], mats: [mat, mat2], geos: [geo, geo2], life: 0.7, max: 0.7,
      update: (k) => {
        const t = 1 - k;
        const s = 0.3 + Math.pow(t, 0.5) * r;
        ball.scale.setScalar(s);
        core.scale.setScalar(s * 0.55);
        mat.opacity = k * 0.8;
        mat2.opacity = k * k;
      },
    });
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2;
      this.spawnBurst(this.px + Math.cos(a) * 1.5, 1.2, this.pz + Math.sin(a) * 1.5, 14, i % 2 ? 0xff6020 : 0xffc040, 0.1, 1.0, true, 1.2);
    }

    // 敵
    for (const e of this.enemies) {
      if (!e.alive) continue;
      const dx = e.x - this.px, dz = e.z - this.pz;
      const d = Math.hypot(dx, dz);
      if (d > r) continue;
      this.damageEnemy(e, dmg, d > 0.01 ? dx / d : 0, d > 0.01 ? dz / d : 0);
    }
    // 壁・石像
    const ptx = Math.floor(this.px / T), pty = Math.floor(this.pz / T);
    const R = Math.ceil(r / T);
    for (let ty = pty - R; ty <= pty + R; ty++) {
      for (let tx = ptx - R; tx <= ptx + R; tx++) {
        if (tx < 0 || ty < 0 || tx >= this.map.w || ty >= this.map.h) continue;
        if (!isBreakable(this.map.tiles[ty][tx])) continue;
        const cx = tx * T + T / 2, cz = ty * T + T / 2;
        if (Math.hypot(cx - this.px, cz - this.pz) > r) continue;
        this.damageBreakable(tx, ty, this.magicTier.wallHits, cx, cz, true);
      }
    }
  }

  private flash(x: number, y: number, z: number, color: number, intensity: number, dur: number) {
    this.flashLight.position.set(x, y, z);
    this.flashLight.color.setHex(color);
    this.flashLight.intensity = intensity;
    this.flashPeak = intensity;
    this.flashT = dur;
    this.flashMax = dur;
  }

  private updateFx(dt: number) {
    this.fx = this.fx.filter((f) => {
      f.life -= dt;
      if (f.life > 0) {
        f.update?.(f.life / f.max);
        return true;
      }
      for (const o of f.objs) this.scene.remove(o);
      for (const m of f.mats) m.dispose();
      for (const g of f.geos) g.dispose();
      return false;
    });
    if (this.flashT > 0) {
      this.flashT -= dt;
      this.flashLight.intensity = Math.max(0, this.flashT / this.flashMax) * this.flashPeak;
    } else this.flashLight.intensity = 0;
  }

  private updateProjectiles(dt: number) {
    for (const pr of this.projectiles) {
      pr.life -= dt;
      pr.x += pr.dx * pr.speed * dt;
      pr.z += pr.dz * pr.speed * dt;
      const wob = pr.kind === 'wave' ? 0 : Math.sin(pr.life * 30) * 0.02;
      pr.sprite.position.set(pr.x, pr.y + wob, pr.z);
      if (pr.kind === 'fire') {
        pr.sprite.material.rotation += dt * 8;
        pr.trailT -= dt;
        // 発射直後はカメラに近すぎるので火の粉を出さない
        if (pr.trailT <= 0 && pr.life < BALANCE.magic.projectileLifetime - 0.1) {
          pr.trailT = 0.04;
          this.spawnBurst(pr.x - pr.dx * 0.3, pr.y, pr.z - pr.dz * 0.3, 2, Math.random() < 0.5 ? 0xff5010 : 0xffb030, 0.07, 0.35, true, 0.1);
        }
      } else if (pr.kind === 'wave') {
        // 遠ざかるにつれて薄れる
        pr.sprite.material.opacity = Math.min(1, pr.life * 2.5);
      }
      const tile = this.tileAt(pr.x, pr.z);
      if (isBlocking(tile)) {
        if (isBreakable(tile)) this.damageBreakable(Math.floor(pr.x / T), Math.floor(pr.z / T), pr.wallHits, pr.x - pr.dx * 0.3, pr.z - pr.dz * 0.3);
        if (pr.kind !== 'wave') this.audio.magicHit(pr.kind === 'fire' ? 1 : 0);
        this.spawnBurst(pr.x - pr.dx * 0.3, pr.y, pr.z - pr.dz * 0.3, pr.kind === 'fire' ? 14 : 8, pr.color, 0.06, 0.5, true);
        pr.life = 0;
        continue;
      }
      for (const e of this.enemies) {
        if (!e.alive || pr.hitSet.has(e)) continue;
        if (Math.hypot(e.x - pr.x, e.z - pr.z) < (pr.kind === 'wave' ? 0.9 : 0.7)) {
          pr.hitSet.add(e);
          this.damageEnemy(e, pr.dmg, pr.dx, pr.dz);
          this.spawnBurst(pr.x, pr.y, pr.z, 10, pr.color, 0.06, 0.5, true);
          if (pr.kind === 'wave') continue; // 斬撃波は貫通
          this.audio.magicHit(pr.kind === 'fire' ? 1 : 0);
          pr.life = 0;
          break;
        }
      }
    }
    this.projectiles = this.projectiles.filter((pr) => {
      if (pr.life > 0) return true;
      this.scene.remove(pr.sprite);
      pr.sprite.material.dispose();
      return false;
    });
  }

  /** hits = 壁・石像を壊すのに必要な攻撃回数（武器・魔法の段階ごとに決まる） */
  private damageBreakable(tx: number, ty: number, hits: number, hx: number, hz: number, quiet = false) {
    const key = ty * this.map.w + tx;
    const b = this.breakables.get(key);
    if (!b) return;
    b.hp -= (b.maxHp / Math.max(1, hits)) * 1.02;
    const ratio = b.hp / b.maxHp;
    const [t1, t2] = BALANCE.walls.crackThresholds;
    const stage = ratio <= t2 ? 2 : ratio <= t1 ? 1 : 0;
    if (stage !== b.stage && b.hp > 0) {
      b.stage = stage;
      if (b.kind === 'wall') (b.obj as THREE.Mesh).material = this.wallMats[stage];
      else {
        const m = (b.obj as THREE.Sprite).material;
        m.map = this.tex.statues[b.variant][stage];
        m.needsUpdate = true;
      }
    }
    const color = b.kind === 'wall' ? 0xe8e5da : 0xa7a59c;
    if (b.hp > 0) {
      if (!quiet) this.audio.hit();
      this.spawnBurst(hx, rand(0.8, 1.6), hz, 5, color, 0.06, 0.5);
      return;
    }
    // 破壊
    this.scene.remove(b.obj);
    if (b.kind === 'statue') (b.obj as THREE.Sprite).material.dispose();
    this.breakables.delete(key);
    this.map.tiles[ty][tx] = Tile.Floor;
    this.broken.add(key);
    this.flowKey = -1;
    if (!quiet || this.crumbleCooldown <= 0) {
      this.audio.crumble();
      if (quiet) this.crumbleCooldown = 0.15;
    }
    const cx = tx * T + T / 2, cz = ty * T + T / 2;
    const W = BALANCE.walls;
    this.spawnBurst(cx, b.kind === 'wall' ? H / 2 : 0.8, cz, W.debrisCount, color, 0.12, W.debrisLife, false, b.kind === 'wall' ? T * 0.45 : T * 0.25);
    if (!quiet) this.hud.message(b.kind === 'wall' ? '白い壁を打ち壊した。' : '石像が崩れ落ちた。', '#cfcfc0');
    if (b.kind === 'wall') {
      if (Math.random() < W.innerWallDropChance) this.dropItem(tx, ty, Math.random() < W.wallWeaponPartChance ? 'weaponPart' : this.randomPotion());
    } else if (Math.random() < W.statueDropChance) {
      this.dropItem(tx, ty, Math.random() < W.statueWeaponPartChance ? 'weaponPart' : this.randomPotion());
    }
  }

  private randomPotion(): ItemKind {
    return Math.random() < 0.6 ? 'hpPotion' : 'mpPotion';
  }

  private damageEnemy(e: Enemy, dmg: number, kx: number, kz: number) {
    e.hp -= dmg;
    e.hitT = 0.15;
    e.state = 'chase';
    this.audio.enemyHit();
    this.spawnBurst(e.x, e.stats.yOffset + e.stats.scale[1] * 0.5, e.z, 6, ENEMY_COLORS[e.kind], 0.07, 0.5);
    // ノックバック
    const kb = 0.35;
    if (e.stats.passWalls || !this.blocked(e.x + kx * kb, e.z, 0.35)) e.x += kx * kb;
    if (e.stats.passWalls || !this.blocked(e.x, e.z + kz * kb, 0.35)) e.z += kz * kb;
    if (e.hp <= 0) this.killEnemy(e);
  }

  private killEnemy(e: Enemy) {
    e.alive = false;
    e.sound?.stop();
    if (e.kind === 'ghost') this.audio.stopSpeech(e);
    this.scene.remove(e.sprite);
    e.mat.dispose();
    this.audio.enemyDie();
    this.spawnBurst(e.x, e.stats.yOffset + e.stats.scale[1] * 0.5, e.z, 18, ENEMY_COLORS[e.kind], 0.12, 1.2);
    this.p.kills++;
    const xp = Math.round(e.stats.xp * (1 + (this.floor - 1) * BALANCE.enemies.xpScalePerFloor));
    this.hud.message(`${e.stats.name}を倒した（EXP +${xp}）`, '#ffd890');
    this.gainXp(xp);
    if (Math.random() < BALANCE.enemies.dropChance) {
      this.dropItem(Math.floor(e.x / T), Math.floor(e.z / T), Math.random() < BALANCE.enemies.weaponPartChance ? 'weaponPart' : this.randomPotion());
    }
  }

  private gainXp(n: number) {
    this.p.xp += n;
    const L = BALANCE.level;
    let up = false;
    while (this.p.xp >= this.xpNext()) {
      this.p.xp -= this.xpNext();
      this.p.level++;
      this.p.atk += L.statGain.atk;
      this.p.vit += L.statGain.vit;
      this.p.int += L.statGain.int;
      this.p.agi += L.statGain.agi;
      this.recalcMax();
      this.p.hp = Math.min(this.p.maxHp, this.p.hp + this.p.maxHp * L.healOnLevelUp);
      this.p.mp = Math.min(this.p.maxMp, this.p.mp + this.p.maxMp * L.healOnLevelUp);
      up = true;
    }
    if (up) {
      this.audio.levelUp();
      this.hud.message(`レベルアップ！ Lv${this.p.level}（ATK/VIT/INT/AGI 上昇）`, '#80ffa0');
    }
  }

  private damagePlayer(n: number, from: Enemy) {
    if (this.invuln > 0 || this.state !== 'playing') return;
    this.invuln = BALANCE.player.invulnAfterHit;
    this.p.hp -= n;
    this.hud.damageFlash(0.6);
    this.audio.hurt();
    this.hud.message(`${from.stats.name}の攻撃！ ${n}ダメージ`, '#ff7070');
    if (this.p.hp <= 0) {
      this.p.hp = 0;
      this.state = 'over';
      for (const e of this.enemies) e.sound?.stop();
      this.audio.stopSpeech();
      this.audio.gameOver();
      this.cb.onGameOver(this.summary());
    }
  }

  private reachStairs() {
    if (this.state !== 'playing') return;
    this.state = 'clear';
    for (const e of this.enemies) e.sound?.stop();
    this.audio.stopSpeech();
    this.audio.clear();
    this.cb.onClear(this.summary());
  }

  private summary(): RunSummary {
    return { level: this.p.level, kills: this.p.kills, floor: this.floor, weaponLevel: this.p.weaponLevel };
  }

  /* ================= 敵AI・空間サウンド ================= */

  private ensureFlow() {
    const tx = Math.floor(this.px / T), ty = Math.floor(this.pz / T);
    const key = ty * this.map.w + tx;
    if (key === this.flowKey) return;
    this.flowKey = key;
    this.flow = bfs(this.map, { x: tx, y: ty });
  }

  private passable(tx: number, ty: number) {
    if (tx < 0 || ty < 0 || tx >= this.map.w || ty >= this.map.h) return false;
    return !isBlocking(this.map.tiles[ty][tx]);
  }

  private updateEnemies(dt: number) {
    const E = BALANCE.enemies;
    const S = BALANCE.sound;
    this.ensureFlow();
    const [fx, fz] = this.fwd;
    const rx = Math.cos(this.yaw), rz = -Math.sin(this.yaw);
    const viewCos = Math.cos((S.silenceViewAngleDeg * Math.PI) / 180);
    const { w } = this.map;

    for (const e of this.enemies) {
      if (!e.alive) continue;
      const st = e.stats;
      const dx = this.px - e.x, dz = this.pz - e.z;
      const d = Math.hypot(dx, dz);

      // 状態遷移
      if (e.state === 'wander' && d < E.detectRange) {
        e.state = 'chase';
        e.target = null;
      } else if (e.state === 'chase' && d > E.loseRange) {
        e.state = 'wander';
        e.target = null;
      }

      // 移動目標の決定
      const speed = e.state === 'chase' ? st.chaseSpeed : st.wanderSpeed;
      const tx = Math.floor(e.x / T), ty = Math.floor(e.z / T);
      if (st.passWalls) {
        if (e.state === 'chase') e.target = { x: this.px, z: this.pz };
        else if (!e.target || Math.hypot(e.target.x - e.x, e.target.z - e.z) < 0.2) {
          e.target = {
            x: clamp(e.x + rand(-3, 3) * T, T * 1.5, (this.map.w - 1.5) * T),
            z: clamp(e.z + rand(-3, 3) * T, T * 1.5, (this.map.h - 1.5) * T),
          };
        }
      } else if (e.state === 'chase') {
        const directOk = e.kind !== 'robot' && d < T * 1.4 && this.los(e.x, e.z, this.px, this.pz);
        if (directOk) e.target = { x: this.px, z: this.pz };
        else {
          const here = this.flow[ty * w + tx];
          let best: [number, number] | null = null;
          let bestV = here < 0 ? Infinity : here;
          for (const [ox, oy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
            const nx = tx + ox, ny = ty + oy;
            if (!this.passable(nx, ny)) continue;
            const v = this.flow[ny * w + nx];
            if (v >= 0 && v < bestV) {
              bestV = v;
              best = [nx, ny];
            }
          }
          if (best) e.target = { x: best[0] * T + T / 2, z: best[1] * T + T / 2 };
          else e.target = { x: tx * T + T / 2, z: ty * T + T / 2 };
        }
      } else if (!e.target || Math.hypot(e.target.x - e.x, e.target.z - e.z) < 0.08) {
        // 通路をウロウロ：基本は直進、時々曲がる、行き止まりで引き返す
        const opts = ([[1, 0], [-1, 0], [0, 1], [0, -1]] as [number, number][]).filter(([ox, oy]) => this.passable(tx + ox, ty + oy));
        let choice: [number, number] | undefined;
        const forward = opts.find(([ox, oy]) => ox === e.dir[0] && oy === e.dir[1]);
        const nonBack = opts.filter(([ox, oy]) => !(ox === -e.dir[0] && oy === -e.dir[1]));
        if (forward && Math.random() < 0.65) choice = forward;
        else if (nonBack.length) choice = nonBack[Math.floor(Math.random() * nonBack.length)];
        else choice = opts[0];
        if (choice) {
          e.dir = choice;
          e.target = { x: (tx + choice[0]) * T + T / 2, z: (ty + choice[1]) * T + T / 2 };
        }
      }

      // 移動
      const keepDist = st.attackRange * 0.8;
      if (e.target && !(e.state === 'chase' && d < keepDist)) {
        let mx = e.target.x - e.x, mz = e.target.z - e.z;
        const ml = Math.hypot(mx, mz);
        if (ml > 0.001) {
          const step = Math.min(ml, speed * dt);
          mx = (mx / ml) * step;
          mz = (mz / ml) * step;
          if (e.kind === 'robot') {
            // ロボットは軸に沿った直線的な動き
            if (Math.abs(mx) > Math.abs(mz)) mz = 0;
            else mx = 0;
            if (mx === 0 && mz === 0) mx = (e.target.x - e.x) > 0 ? step : -step;
          }
          const ox = e.x, oz = e.z;
          if (st.passWalls) {
            e.x += mx;
            e.z += mz;
          } else {
            if (!this.blocked(e.x + mx, e.z, 0.4)) e.x += mx;
            if (!this.blocked(e.x, e.z + mz, 0.4)) e.z += mz;
          }
          const moved = Math.hypot(e.x - ox, e.z - oz);
          if (moved < step * 0.2) {
            e.stuckT += dt;
            if (e.stuckT > 0.8) {
              e.stuckT = 0;
              // 引っかかったらタイル中心へ戻す
              e.target = { x: tx * T + T / 2, z: ty * T + T / 2 };
              e.dir = [-e.dir[0], -e.dir[1]];
            }
          } else e.stuckT = 0;
        }
      }

      // 攻撃
      e.attackCd -= dt;
      if (d < st.attackRange && e.attackCd <= 0 && (st.passWalls || this.los(e.x, e.z, this.px, this.pz))) {
        e.attackCd = st.attackCooldown;
        this.damagePlayer(Math.round(st.damage * rand(0.85, 1.15)), e);
        if (this.state !== 'playing') return;
      }

      // ---- 空間サウンド ----
      const ex = e.x - this.px, ez = e.z - this.pz; // プレイヤー→敵
      const fdot = d > 0.001 ? (ex * fx + ez * fz) / d : 1;
      const inFrontClose = d < S.silenceDistance || (d < S.silenceViewDistance && fdot > viewCos);
      if (inFrontClose) {
        // 目の前に来た瞬間、ピタリと止む
        if (!e.silenced) {
          e.silenced = true;
          e.sound?.stop();
          e.sound = null;
          if (e.kind === 'ghost') this.audio.stopSpeech(e);
        }
      } else {
        e.silenced = false;
        e.soundT -= dt;
        if (e.soundT <= 0) {
          e.soundT = rand(st.soundInterval[0], st.soundInterval[1]);
          if (d < S.hearRange) {
            const vol = Math.pow(1 - d / S.hearRange, S.distanceRolloff);
            const pan = d > 0.001 ? (ex * rx + ez * rz) / d : 0;
            // 足音は動いている時だけ
            e.sound = this.audio.enemySound(e.kind, vol, pan * 0.85, e);
          }
        }
      }

      // ---- 見た目 ----
      e.frameT += dt * (e.state === 'chase' ? 1.6 : 1);
      if (e.frameT > 0.4) {
        e.frameT = 0;
        e.frame ^= 1;
        e.mat.map = this.tex.enemies[e.kind][e.frame];
      }
      e.bobT += dt;
      let y = st.yOffset + st.scale[1] / 2;
      if (e.kind === 'ghost') y += Math.sin(e.bobT * 1.8) * 0.18;
      else if (e.kind === 'cat') y += Math.sin(e.bobT * 2.6) * 0.1; // 溶けかけた猫は宙に浮いて進む（スマホでも見やすい高さ）
      e.sprite.position.set(e.x, y, e.z);
      const b = clamp(1.25 - d / BALANCE.render.spriteDarkenDistance, 0.12, 1);
      e.hitT = Math.max(0, e.hitT - dt);
      if (e.hitT > 0) e.mat.color.setRGB(1, 0.25, 0.25);
      else e.mat.color.setRGB(b, b, b);
    }
    if (this.enemies.some((e) => !e.alive)) this.enemies = this.enemies.filter((e) => e.alive);
  }

  /* ================= アイテム ================= */

  private dropItem(tx: number, ty: number, kind: ItemKind) {
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.tex.items[kind], transparent: true, alphaTest: 0.1 }));
    sprite.scale.set(0.6, 0.6, 1);
    const x = tx * T + T / 2, z = ty * T + T / 2;
    sprite.position.set(x, 0.4, z);
    this.scene.add(sprite);
    this.items.push({ kind, sprite, x, z, tx, ty, t: Math.random() * 6 });
  }

  private updateItems(dt: number) {
    const I = BALANCE.items;
    this.items = this.items.filter((it) => {
      it.t += dt;
      it.sprite.position.y = 0.4 + Math.sin(it.t * 3) * 0.08;
      const d = Math.hypot(it.x - this.px, it.z - this.pz);
      const b = clamp(1.3 - d / BALANCE.render.spriteDarkenDistance, 0.2, 1);
      it.sprite.material.color.setScalar(b);
      if (d > I.pickupRadius) return true;
      this.scene.remove(it.sprite);
      it.sprite.material.dispose();
      this.audio.pickup();
      if (it.kind === 'weaponPart') {
        this.p.weaponLevel++;
        this.hud.message(`武器強化パーツを拾った！ 武器Lv${this.p.weaponLevel}`, '#ffb050');
      } else if (it.kind === 'hpPotion') {
        this.p.hp = Math.min(this.p.maxHp, this.p.hp + I.hpPotionHeal);
        this.hud.message(`回復薬を飲んだ（HP +${I.hpPotionHeal}）`, '#ff9090');
      } else {
        this.p.mp = Math.min(this.p.maxMp, this.p.mp + I.mpPotionHeal);
        this.hud.message(`聖水を飲んだ（MP +${I.mpPotionHeal}）`, '#90b0ff');
      }
      return false;
    });
  }

  /* ================= パーティクル ================= */

  private spawnBurst(x: number, y: number, z: number, count: number, color: number, size: number, life: number, glow = false, spread = 0.1) {
    const mat = new THREE.MeshLambertMaterial({ color, transparent: true, emissive: glow ? color : 0x000000 });
    const parts: Burst['parts'] = [];
    for (let i = 0; i < count; i++) {
      const mesh = new THREE.Mesh(this.debrisGeo, mat);
      const s = size * rand(0.4, 1.3);
      // 板状の破片も混ぜる
      mesh.scale.set(s, Math.random() < 0.4 ? s * 0.25 : s, s);
      mesh.position.set(x + rand(-spread, spread), y + rand(-spread, spread), z + rand(-spread, spread));
      this.scene.add(mesh);
      const sp = rand(1, 3.5);
      const a = rand(0, Math.PI * 2);
      parts.push({ mesh, vx: Math.cos(a) * sp, vy: rand(0.5, 4), vz: Math.sin(a) * sp, rx: rand(-8, 8), ry: rand(-8, 8), size: s });
    }
    this.bursts.push({ mat, life, maxLife: life, parts });
  }

  private updateBursts(dt: number) {
    this.bursts = this.bursts.filter((b) => {
      b.life -= dt;
      b.mat.opacity = clamp(b.life / (b.maxLife * 0.4), 0, 1);
      for (const p of b.parts) {
        p.vy -= 9.8 * dt;
        const m = p.mesh;
        m.position.x += p.vx * dt;
        m.position.y += p.vy * dt;
        m.position.z += p.vz * dt;
        const floorY = p.size * 0.2;
        if (m.position.y < floorY) {
          m.position.y = floorY;
          p.vy *= -0.3;
          p.vx *= 0.6;
          p.vz *= 0.6;
          p.rx *= 0.5;
          p.ry *= 0.5;
        }
        m.rotation.x += p.rx * dt;
        m.rotation.y += p.ry * dt;
      }
      if (b.life > 0) return true;
      for (const p of b.parts) this.scene.remove(p.mesh);
      b.mat.dispose();
      return false;
    });
  }

  /* ================= 蛍光灯・ゴール ================= */

  private updateFixtures(dt: number) {
    const R = BALANCE.render;
    for (const f of this.fixtures) {
      if (!f.prone) continue;
      if (f.burst > 0) {
        f.burst -= dt;
        f.toggleT -= dt;
        if (f.toggleT <= 0) {
          f.toggleT = rand(0.025, 0.11);
          const r = Math.random();
          f.brightness = r < 0.45 ? 0 : r < 0.7 ? 0.35 : 1;
          const d = Math.hypot(f.x - this.px, f.z - this.pz);
          if (d < BALANCE.sound.flickerClickRange) this.audio.flickerClick(1 - d / BALANCE.sound.flickerClickRange);
        }
        if (f.burst <= 0) {
          f.brightness = Math.random() < 0.15 ? 0.4 : 1;
          f.timer = rand(R.flickerIdle[0], R.flickerIdle[1]);
        }
      } else {
        f.timer -= dt;
        if (f.timer <= 0) f.burst = rand(R.flickerBurst[0], R.flickerBurst[1]);
      }
      f.mat.color.setScalar(0.12 + 0.88 * f.brightness);
    }
    // プレイヤーに近い蛍光灯から光源を割り当てる
    const near = this.fixtures
      .filter((f) => !f.dead)
      .map((f) => ({ f, d: (f.x - this.px) ** 2 + (f.z - this.pz) ** 2 }))
      .sort((a, b) => a.d - b.d);
    this.lightPool.forEach((l, i) => {
      const n = near[i];
      if (!n) {
        l.intensity = 0;
        return;
      }
      l.position.set(n.f.x, H - 0.2, n.f.z);
      l.intensity = R.fluorescentIntensity * n.f.brightness;
    });
  }

  private updateStairs(_dt: number) {
    const t = performance.now() / 1000;
    this.stairsMat.opacity = 0.28 + Math.sin(t * 2.2) * 0.1;
    this.stairsInner.opacity = 0.5 + Math.sin(t * 3.7) * 0.15;
  }

  /* ================= オートマッピング ================= */

  private updateExplored(dt: number) {
    this.exploreT -= dt;
    if (this.exploreT > 0) return;
    this.exploreT = 0.12;
    const { w, h } = this.map;
    const ptx = Math.floor(this.px / T), pty = Math.floor(this.pz / T);
    const R = 5;
    for (let dy = -R; dy <= R; dy++) {
      for (let dx = -R; dx <= R; dx++) {
        if (dx * dx + dy * dy > R * R) continue;
        const x = ptx + dx, y = pty + dy;
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        const i = y * w + x;
        if (this.explored[i]) continue;
        if ((Math.abs(dx) <= 1 && Math.abs(dy) <= 1) || this.los(this.px, this.pz, x * T + T / 2, y * T + T / 2)) this.explored[i] = 1;
      }
    }
  }

  /* ================= 武器オーバーレイ ================= */

  private checkTierChange() {
    const wi = BALANCE.weapon.tiers.indexOf(this.weaponTier);
    const mi = BALANCE.magic.tiers.indexOf(this.magicTier);
    if (wi > this.lastWeaponTier) {
      this.hud.message(`武器が「${this.weaponTier.name}」に変貌した！`, '#ffe070');
      this.audio.levelUp();
    }
    if (mi > this.lastMagicTier) {
      this.hud.message(`魔法が「${this.magicTier.name}」に変貌した！`, '#ff9a50');
    }
    this.lastWeaponTier = wi;
    this.lastMagicTier = mi;
  }

  private updateWeaponOverlay(dt: number) {
    const casting = this.castT > 0;
    this.castT = Math.max(0, this.castT - dt);
    const wi = BALANCE.weapon.tiers.indexOf(this.weaponTier);
    const mi = BALANCE.magic.tiers.indexOf(this.magicTier);
    const key = `${wi}:${mi}:${casting}`;
    if (key !== this.weaponPaintKey) {
      this.weaponPaintKey = key;
      paintWeapon(this.weaponCanvas, wi, casting ? mi : -1);
    }
    const bx = Math.cos(this.bobT) * 10;
    const by = Math.abs(Math.sin(this.bobT)) * 10;
    let rot = 0, sx = 0, sy = 0;
    if (this.swingT > 0) {
      this.swingT += dt;
      const p = this.swingT / 0.28;
      if (p >= 1) this.swingT = 0;
      else {
        const s = Math.sin(p * Math.PI);
        rot = -55 * s;
        sx = -140 * s;
        sy = -70 * s + 40 * p;
      }
    }
    this.weaponCanvas.style.transform = `translate(${bx + sx}px, ${by + sy}px) rotate(${rot}deg)`;
  }
}
