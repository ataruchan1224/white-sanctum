/**
 * ゲームバランス・演出の調整値はすべてここに集約しています。
 * 距離の単位はワールド座標（1マス = map.tileSize）です。
 */

export type EnemyKind = 'cultist' | 'zombie' | 'robot' | 'cat' | 'ghost';

export interface EnemyStats {
  name: string;
  hp: number;
  /** 徘徊時の移動速度（ワールド単位/秒） */
  wanderSpeed: number;
  /** 追跡時の移動速度 */
  chaseSpeed: number;
  damage: number;
  attackCooldown: number;
  attackRange: number;
  xp: number;
  /** 出現の重み */
  spawnWeight: number;
  /** スプライトの大きさ（幅, 高さ） */
  scale: [number, number];
  /** 床からの高さ（スプライト下端） */
  yOffset: number;
  /** 鳴き声・足音を発する間隔（秒）[最小, 最大] */
  soundInterval: [number, number];
  /** 壁をすり抜けるか */
  passWalls: boolean;
}

export interface WeaponTier {
  minLevel: number;
  name: string;
  hitsToKillCultist: number;
  wallHits: number;
  range: number;
  cooldown: number;
}

export type MagicKind = 'orb' | 'fire' | 'thunder' | 'explosion';

export interface MagicTier {
  minLevel: number;
  name: string;
  kind: MagicKind;
  hitsToKillCultist: number;
  wallHits: number;
  mpCost: number;
  cooldown: number;
}

export const BALANCE = {
  map: {
    width: 21,
    height: 21,
    tileSize: 2,
    wallHeight: 2.6,
    roomAttempts: 10,
    roomMinSize: 3,
    roomMaxSize: 5,
    /** 迷路の壁をさらに抜いてループを作る確率 */
    extraLoopChance: 0.07,
    /** 石像・謎の家具の配置数 */
    statueCount: 11,
  },

  render: {
    fogColor: 0x000000,
    fogDensity: 0.115,
    ambientIntensity: 0.05,
    /** プレイヤー周囲のポイントライト（懐中電灯） */
    playerLightIntensity: 9,
    playerLightDistance: 11,
    playerLightDecay: 1.4,
    /** 蛍光灯を置く床タイルの割合 */
    fluorescentChance: 0.3,
    /** 不規則に点滅する蛍光灯の割合 */
    fluorescentFlickerChance: 0.4,
    /** 完全に切れている蛍光灯の割合 */
    fluorescentDeadChance: 0.08,
    /** 同時に有効化する蛍光灯の光源数（プレイヤーに近い順） */
    maxActiveFluorescentLights: 6,
    fluorescentIntensity: 7,
    fluorescentDistance: 7,
    fluorescentDecay: 1.5,
    /** 点滅エピソードの間隔（秒） */
    flickerIdle: [1.5, 8] as [number, number],
    /** 点滅エピソードの長さ（秒） */
    flickerBurst: [0.15, 1.1] as [number, number],
    /** スプライトの明るさを距離で落とす基準距離 */
    spriteDarkenDistance: 13,
  },

  player: {
    eyeHeight: 1.3,
    radius: 0.45,
    baseHP: 60,
    hpPerVit: 8,
    baseMP: 20,
    mpPerInt: 4,
    /** 基本移動速度（ワールド単位/秒） */
    baseMoveSpeed: 3.0,
    /** AGI 1 あたりの移動速度上昇 */
    moveSpeedPerAgi: 0.17,
    turnSpeed: 2.3,
    /** MP の自然回復（/秒） */
    mpRegen: 0.8,
    startStats: { atk: 5, vit: 5, int: 5, agi: 5 },
    invulnAfterHit: 0.35,
  },

  /**
   * 武器：武器Lv（強化パーツ）で4段階に変貌。
   * hitsToKillCultist = その階のカルト教団員を倒すのに必要な攻撃回数。
   * wallHits = 白い壁・石像を壊すのに必要な攻撃回数。
   */
  weapon: {
    arcDeg: 38,
    /** ATK 1ポイントあたりのダメージ上昇率（段階の回数を崩さない範囲で上限あり） */
    bonusPerAtk: 0.01,
    tiers: [
      { minLevel: 1, name: '鉄パイプ', hitsToKillCultist: 6, wallHits: 4, range: 2.5, cooldown: 0.42 },
      { minLevel: 5, name: '斧', hitsToKillCultist: 4, wallHits: 3, range: 2.6, cooldown: 0.5 },
      { minLevel: 8, name: 'ビームサーベル', hitsToKillCultist: 2, wallHits: 2, range: 2.9, cooldown: 0.34 },
      { minLevel: 15, name: '黄金の剣', hitsToKillCultist: 1, wallHits: 1, range: 2.9, cooldown: 0.45 },
    ] as WeaponTier[],
    /** 黄金の剣：剣の軌道（斬撃波）の射程と速度 */
    waveRange: 12,
    waveSpeed: 17,
  },

  /**
   * 魔法：キャラクターのレベルで4段階に変貌。
   */
  magic: {
    /** INT 1ポイントあたりのダメージ上昇率（段階の回数を崩さない範囲で上限あり） */
    bonusPerInt: 0.01,
    tiers: [
      { minLevel: 1, name: '魔法弾', kind: 'orb', hitsToKillCultist: 6, wallHits: 8, mpCost: 6, cooldown: 0.55 },
      { minLevel: 5, name: '火の玉', kind: 'fire', hitsToKillCultist: 4, wallHits: 5, mpCost: 9, cooldown: 0.6 },
      { minLevel: 8, name: '落雷', kind: 'thunder', hitsToKillCultist: 2, wallHits: 3, mpCost: 12, cooldown: 0.8 },
      { minLevel: 15, name: '大爆発', kind: 'explosion', hitsToKillCultist: 1, wallHits: 1, mpCost: 22, cooldown: 1.4 },
    ] as MagicTier[],
    projectileSpeed: 13,
    projectileLifetime: 1.8,
    /** 落雷の射程（正面のこの距離内の敵に落ちる） */
    thunderRange: 12,
    thunderArcDeg: 30,
    /** 大爆発の半径（ワールド単位） */
    explosionRadius: 5.5,
  },

  walls: {
    innerWallHP: 45,
    statueHP: 30,
    /** ヒビ割れテクスチャへ切り替える残りHP割合 */
    crackThresholds: [0.66, 0.33] as [number, number],
    innerWallDropChance: 0.2,
    statueDropChance: 0.8,
    /** 石像ドロップのうち武器強化パーツになる確率 */
    statueWeaponPartChance: 0.6,
    /** 壁ドロップのうち武器強化パーツになる確率 */
    wallWeaponPartChance: 0.3,
    debrisCount: 22,
    debrisLife: 1.6,
  },

  items: {
    hpPotionHeal: 35,
    mpPotionHeal: 20,
    pickupRadius: 0.9,
  },

  level: {
    /** 次のレベルまでの経験値 = xpBase × 現在レベル^xpGrowth（3〜5周回で Lv15 前後になる設定） */
    xpBase: 6,
    xpGrowth: 1.0,
    statGain: { atk: 2, vit: 2, int: 2, agi: 1 },
    /** レベルアップ時に最大値の何割を回復するか */
    healOnLevelUp: 0.3,
  },

  enemies: {
    count: 9,
    /** 周回ごとに増える敵の数 */
    countPerFloor: 2,
    /** 周回ごとの敵HP倍率の上昇 */
    hpScalePerFloor: 0.2,
    /** プレイヤー開始地点から何マス以上離して配置するか */
    minSpawnDistanceTiles: 6,
    /** 索敵範囲（この距離に入ると追跡開始） */
    detectRange: 9,
    /** この距離まで離れると徘徊に戻る */
    loseRange: 14,
    dropChance: 0.35,
    /** 敵のドロップのうち武器強化パーツになる確率 */
    weaponPartChance: 0.4,
    /** 周回ごとの獲得経験値の倍率の上昇 */
    xpScalePerFloor: 0.7,
    types: {
      cultist: {
        name: 'カルト教団員', hp: 26, wanderSpeed: 0.9, chaseSpeed: 2.4, damage: 7,
        attackCooldown: 1.1, attackRange: 1.4, xp: 8, spawnWeight: 3,
        scale: [1.25, 1.9], yOffset: 0, soundInterval: [0.55, 0.75], passWalls: false,
      },
      zombie: {
        name: 'ゾンビ', hp: 55, wanderSpeed: 0.55, chaseSpeed: 1.35, damage: 9,
        attackCooldown: 1.5, attackRange: 1.4, xp: 12, spawnWeight: 2,
        scale: [1.3, 1.85], yOffset: 0, soundInterval: [3, 5.5], passWalls: false,
      },
      robot: {
        name: 'ロボット', hp: 38, wanderSpeed: 1.0, chaseSpeed: 2.0, damage: 15,
        attackCooldown: 1.6, attackRange: 1.5, xp: 14, spawnWeight: 1.5,
        scale: [1.25, 1.45], yOffset: 0, soundInterval: [1.4, 2.4], passWalls: false,
      },
      cat: {
        name: '溶けかけた猫', hp: 16, wanderSpeed: 1.3, chaseSpeed: 3.1, damage: 5,
        attackCooldown: 0.8, attackRange: 1.2, xp: 7, spawnWeight: 2,
        scale: [0.95, 0.75], yOffset: 0.75, soundInterval: [2.5, 4.5], passWalls: false,
      },
      ghost: {
        name: '浮遊するお化け', hp: 30, wanderSpeed: 0.5, chaseSpeed: 1.05, damage: 8,
        attackCooldown: 1.4, attackRange: 1.3, xp: 15, spawnWeight: 1.2,
        scale: [1.2, 1.5], yOffset: 0.7, soundInterval: [4, 7], passWalls: true,
      },
    } as Record<EnemyKind, EnemyStats>,
  },

  /** スマホのタッチ操作 */
  touch: {
    /** 仮想スティックが最大入力になる距離（px） */
    stickRadius: 55,
    /** この割合以下のスティック入力は無視 */
    deadzone: 0.15,
    /** 右側ドラッグ 1px あたりの旋回量（ラジアン） */
    lookSensitivity: 0.0065,
    /** スマホでの描画解像度の上限（軽量化） */
    pixelRatio: 1.25,
    /** スマホで同時に点ける蛍光灯の光源数（軽量化） */
    maxActiveFluorescentLights: 4,
  },

  sound: {
    masterVolume: 0.85,
    ambientVolume: 0.05,
    /** この距離以内の敵が音を発する */
    hearRange: 16,
    /** これより近づいた敵は音が「ピタリと止まる」 */
    silenceDistance: 2.3,
    /** 視界の中央付近にいる場合は、この距離から無音になる */
    silenceViewDistance: 3.8,
    silenceViewAngleDeg: 20,
    /** 距離減衰のカーブ（大きいほど近距離で急に大きくなる） */
    distanceRolloff: 1.6,
    /** お化けの声（音声合成）の最大音量 0〜1 */
    ghostVoiceMaxVolume: 0.55,
    flickerClickRange: 7,
  },
};
