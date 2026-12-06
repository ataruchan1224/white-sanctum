import { BALANCE, type EnemyKind } from '../config/balance';

/** 再生中の音を途中で止めるためのハンドル */
export interface SoundHandle {
  stop(): void;
  readonly done: boolean;
}

const GHOST_LINES = ['おにいちゃん…', 'たすけて…', 'おにいちゃん…たすけて…', 'こっちだよ…', 'いたい…'];

/**
 * Web Audio API による効果音・環境音の合成と、
 * Web Speech API による不気味な声の合成をまとめたクラス。
 */
export class AudioSystem {
  ctx: AudioContext | null = null;
  private master!: GainNode;
  private sfx!: GainNode;
  private ambient!: GainNode;
  private noiseBuf!: AudioBuffer;
  muted = false;
  private jaVoice: SpeechSynthesisVoice | null = null;
  private speechOwner: object | null = null;

  /** スタートボタン押下時に呼ぶ（自動再生ポリシー対策） */
  async init() {
    if (!this.ctx) {
      const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new Ctor();
      this.master = this.ctx.createGain();
      this.master.gain.value = BALANCE.sound.masterVolume;
      this.master.connect(this.ctx.destination);
      this.sfx = this.ctx.createGain();
      this.sfx.connect(this.master);
      this.ambient = this.ctx.createGain();
      this.ambient.gain.value = BALANCE.sound.ambientVolume;
      this.ambient.connect(this.master);
      this.noiseBuf = this.ctx.createBuffer(1, this.ctx.sampleRate * 2, this.ctx.sampleRate);
      const d = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      this.startAmbient();
      this.loadVoices();
    }
    if (this.ctx.state !== 'running') await this.ctx.resume();
  }

  private loadVoices() {
    if (!('speechSynthesis' in window)) return;
    const pick = () => {
      const vs = window.speechSynthesis.getVoices();
      this.jaVoice = vs.find((v) => v.lang.toLowerCase().startsWith('ja')) ?? null;
    };
    pick();
    window.speechSynthesis.addEventListener?.('voiceschanged', pick);
  }

  setMuted(m: boolean) {
    this.muted = m;
    if (this.ctx) this.master.gain.setTargetAtTime(m ? 0 : BALANCE.sound.masterVolume, this.ctx.currentTime, 0.02);
    if (m && 'speechSynthesis' in window) window.speechSynthesis.cancel();
  }

  get now() {
    return this.ctx ? this.ctx.currentTime : 0;
  }

  /* ---------------- 基本部品 ---------------- */

  private noiseSrc(): AudioBufferSourceNode {
    const s = this.ctx!.createBufferSource();
    s.buffer = this.noiseBuf;
    s.loop = true;
    return s;
  }

  private env(g: GainNode, t: number, peak: number, attack: number, decay: number) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
  }

  private tone(type: OscillatorType, f0: number, f1: number, dur: number, vol: number, dest: AudioNode = this.sfx, t = this.now) {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(f1, 1), t + dur);
    this.env(g, t, vol, 0.005, dur);
    o.connect(g).connect(dest);
    o.start(t);
    o.stop(t + dur + 0.05);
    return o;
  }

  private burst(dur: number, vol: number, filter: BiquadFilterType, freq: number, q = 1, dest: AudioNode = this.sfx, t = this.now) {
    const ctx = this.ctx!;
    const s = this.noiseSrc();
    const f = ctx.createBiquadFilter();
    f.type = filter;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    this.env(g, t, vol, 0.004, dur);
    s.connect(f).connect(g).connect(dest);
    s.start(t, Math.random());
    s.stop(t + dur + 0.05);
    return s;
  }

  private startAmbient() {
    const ctx = this.ctx!;
    // 低い唸り（空調・蛍光灯の安定器のハム）
    for (const [f, v] of [
      [50, 0.5],
      [100, 0.35],
      [120, 0.18],
    ] as const) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = f + Math.random() * 0.6;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 220;
      const g = ctx.createGain();
      g.gain.value = v;
      o.connect(lp).connect(g).connect(this.ambient);
      o.start();
    }
    // 遠くの空気音
    const n = this.noiseSrc();
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 300;
    const g = ctx.createGain();
    g.gain.value = 0.6;
    // ゆっくりうねらせる
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.07;
    const lg = ctx.createGain();
    lg.gain.value = 0.35;
    lfo.connect(lg).connect(g.gain);
    lfo.start();
    n.connect(lp).connect(g).connect(this.ambient);
    n.start();
  }

  /* ---------------- 効果音 ---------------- */

  /** tier: 0=鉄パイプ 1=斧 2=ビームサーベル 3=黄金の剣 */
  swing(tier = 0) {
    if (!this.ctx) return;
    const t = this.now;
    if (tier === 0) this.burst(0.16, 0.25, 'bandpass', 900, 0.8);
    else if (tier === 1) {
      this.burst(0.22, 0.35, 'bandpass', 500, 0.7);
      this.tone('sine', 120, 60, 0.15, 0.15, this.sfx, t);
    } else if (tier === 2) {
      // ブォン：のこぎり波のうなり
      const o = this.ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(110, t);
      o.frequency.exponentialRampToValueAtTime(240, t + 0.12);
      o.frequency.exponentialRampToValueAtTime(90, t + 0.3);
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 900;
      const g = this.ctx.createGain();
      this.env(g, t, 0.35, 0.03, 0.3);
      o.connect(lp).connect(g).connect(this.sfx);
      o.start(t);
      o.stop(t + 0.4);
      this.tone('sine', 60, 50, 0.3, 0.2, this.sfx, t);
    } else {
      // シャキーン
      this.burst(0.2, 0.3, 'highpass', 3000, 1, this.sfx, t);
      [2600, 3900, 5200].forEach((f, i) => this.tone('sine', f, f * 0.98, 0.5, 0.07, this.sfx, t + i * 0.02));
      this.tone('triangle', 900, 1800, 0.2, 0.1, this.sfx, t);
    }
  }

  /** 壁・石像への打撃音「ゴンッ」 */
  hit(hard = false) {
    if (!this.ctx) return;
    const t = this.now;
    this.tone('sine', hard ? 140 : 110, 45, 0.25, 0.9, this.sfx, t);
    this.tone('triangle', 320, 120, 0.08, 0.3, this.sfx, t);
    this.burst(0.07, 0.5, 'lowpass', 1800, 1, this.sfx, t);
  }

  /** 崩壊音「ガラガラ・パリン」 */
  crumble() {
    if (!this.ctx) return;
    const t = this.now;
    this.tone('sine', 80, 30, 0.7, 1.0, this.sfx, t);
    this.burst(0.9, 0.6, 'lowpass', 900, 0.7, this.sfx, t);
    for (let i = 0; i < 9; i++) {
      const tt = t + 0.03 + Math.random() * 0.6;
      this.burst(0.05 + Math.random() * 0.06, 0.35, 'bandpass', 1200 + Math.random() * 2500, 4, this.sfx, tt);
    }
    // ガラスっぽい「パリン」
    for (let i = 0; i < 3; i++) {
      const tt = t + 0.02 + i * 0.05;
      this.tone('sine', 3200 + Math.random() * 1500, 2400, 0.25, 0.08, this.sfx, tt);
    }
  }

  enemyHit() {
    if (!this.ctx) return;
    this.burst(0.1, 0.5, 'bandpass', 500, 1.2);
    this.tone('square', 220, 90, 0.1, 0.12);
  }

  enemyDie() {
    if (!this.ctx) return;
    const t = this.now;
    this.tone('sawtooth', 300, 40, 0.6, 0.25, this.sfx, t);
    this.burst(0.5, 0.4, 'lowpass', 700, 1, this.sfx, t);
  }

  hurt() {
    if (!this.ctx) return;
    const t = this.now;
    this.tone('square', 180, 70, 0.22, 0.25, this.sfx, t);
    this.burst(0.15, 0.45, 'lowpass', 600, 1, this.sfx, t);
  }

  /** kind: 0=魔法弾 1=火の玉 */
  magic(kind = 0) {
    if (!this.ctx) return;
    const t = this.now;
    if (kind === 1) {
      // ボウッ：低いノイズのうねり＋パチパチ
      this.burst(0.45, 0.5, 'lowpass', 700, 0.8, this.sfx, t);
      this.tone('sine', 90, 180, 0.3, 0.3, this.sfx, t);
      for (let i = 0; i < 6; i++) this.burst(0.02, 0.2, 'highpass', 3000, 1, this.sfx, t + Math.random() * 0.4);
      return;
    }
    this.tone('sine', 400, 1400, 0.25, 0.25, this.sfx, t);
    this.tone('triangle', 800, 2400, 0.18, 0.12, this.sfx, t + 0.03);
    this.burst(0.3, 0.15, 'highpass', 3000, 1, this.sfx, t);
  }

  magicHit(kind = 0) {
    if (!this.ctx) return;
    if (kind === 1) {
      const t = this.now;
      this.tone('sine', 140, 40, 0.4, 0.6, this.sfx, t);
      this.burst(0.5, 0.5, 'lowpass', 1200, 0.8, this.sfx, t);
      return;
    }
    this.tone('sine', 1200, 200, 0.2, 0.2);
    this.burst(0.15, 0.25, 'bandpass', 2000, 2);
  }

  /** 落雷：鋭い破裂音＋遠雷の轟き */
  thunder() {
    if (!this.ctx) return;
    const t = this.now;
    this.burst(0.12, 1.0, 'highpass', 1500, 0.7, this.sfx, t);
    this.burst(0.08, 0.8, 'bandpass', 4000, 1, this.sfx, t + 0.02);
    this.burst(1.6, 0.8, 'lowpass', 250, 0.7, this.sfx, t + 0.05);
    this.tone('sine', 70, 30, 1.2, 0.6, this.sfx, t + 0.05);
  }

  /** 大爆発 */
  explosion() {
    if (!this.ctx) return;
    const t = this.now;
    this.tone('sine', 110, 25, 1.4, 1.2, this.sfx, t);
    this.tone('sawtooth', 60, 20, 0.8, 0.3, this.sfx, t);
    this.burst(1.8, 1.0, 'lowpass', 600, 0.7, this.sfx, t);
    this.burst(0.3, 0.7, 'bandpass', 2000, 0.8, this.sfx, t);
    for (let i = 0; i < 14; i++) {
      const tt = t + 0.1 + Math.random() * 1.0;
      this.burst(0.05 + Math.random() * 0.08, 0.3, 'bandpass', 900 + Math.random() * 2500, 3, this.sfx, tt);
    }
  }

  noMana() {
    if (!this.ctx) return;
    this.tone('square', 160, 150, 0.12, 0.1);
  }

  pickup() {
    if (!this.ctx) return;
    const t = this.now;
    [660, 880, 1320].forEach((f, i) => this.tone('triangle', f, f, 0.12, 0.2, this.sfx, t + i * 0.06));
  }

  levelUp() {
    if (!this.ctx) return;
    const t = this.now;
    [392, 523, 659, 784, 1046].forEach((f, i) => this.tone('square', f, f, 0.18, 0.12, this.sfx, t + i * 0.08));
  }

  playerStep() {
    if (!this.ctx) return;
    this.burst(0.06, 0.08, 'lowpass', 400, 1);
  }

  clear() {
    if (!this.ctx) return;
    const t = this.now;
    [523, 659, 784, 1046, 1318].forEach((f, i) => this.tone('sine', f, f, 0.6, 0.15, this.sfx, t + i * 0.12));
  }

  gameOver() {
    if (!this.ctx) return;
    const t = this.now;
    this.tone('sawtooth', 220, 30, 2.2, 0.3, this.sfx, t);
    this.burst(1.5, 0.3, 'lowpass', 300, 1, this.sfx, t);
  }

  /** 蛍光灯の「チッ・ジジッ」 */
  flickerClick(volume: number) {
    if (!this.ctx || volume <= 0.01) return;
    const t = this.now;
    this.burst(0.03, 0.25 * volume, 'highpass', 4000, 1, this.sfx, t);
    this.tone('sawtooth', 120, 120, 0.08, 0.06 * volume, this.sfx, t);
  }

  /* ---------------- 敵の空間サウンド ---------------- */

  /**
   * 敵の音を再生する。volume は 0〜1（距離減衰後）、pan は -1〜1。
   * 返り値の stop() で即座に無音化できる（遭遇時の無音演出用）。
   */
  enemySound(kind: EnemyKind, volume: number, pan: number, owner: object): SoundHandle | null {
    if (!this.ctx || this.muted || volume <= 0.01) return null;
    const ctx = this.ctx;
    const out = ctx.createGain();
    out.gain.value = volume;
    const panner = ctx.createStereoPanner();
    panner.pan.value = Math.max(-1, Math.min(1, pan));
    out.connect(panner).connect(this.sfx);
    const t = this.now;
    const sources: AudioScheduledSourceNode[] = [];
    let length = 0.5;

    switch (kind) {
      case 'cultist': {
        // コツ…ザッ（低い靴音を2歩）
        for (let i = 0; i < 2; i++) {
          const tt = t + i * 0.28;
          sources.push(this.tone('sine', 95, 50, 0.12, 0.9, out, tt));
          sources.push(this.burst(0.05, 0.7, 'bandpass', 1400, 2.5, out, tt));
          sources.push(this.burst(0.12, 0.35, 'lowpass', 500, 1, out, tt + 0.02));
        }
        length = 0.7;
        break;
      }
      case 'zombie': {
        // 「うああー」：鋸歯状波を母音フォルマントで濾過し、ピッチを揺らす
        const dur = 1.4 + Math.random() * 0.6;
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        const f0 = 85 + Math.random() * 20;
        o.frequency.setValueAtTime(f0 * 0.9, t);
        o.frequency.linearRampToValueAtTime(f0 * 1.15, t + dur * 0.3);
        o.frequency.linearRampToValueAtTime(f0 * 0.75, t + dur);
        const vib = ctx.createOscillator();
        vib.frequency.value = 5.5;
        const vg = ctx.createGain();
        vg.gain.value = 4;
        vib.connect(vg).connect(o.frequency);
        const mix = ctx.createGain();
        mix.gain.value = 1;
        // 「う」→「あ」へ第1フォルマントを移動
        const formants: [number, number, number, number][] = [
          [320, 750, 6, 1],
          [800, 1200, 8, 0.5],
          [2400, 2500, 10, 0.2],
        ];
        const g = ctx.createGain();
        this.env(g, t, 0.9, 0.25, dur);
        for (const [fa, fb, q, amp] of formants) {
          const bp = ctx.createBiquadFilter();
          bp.type = 'bandpass';
          bp.Q.value = q;
          bp.frequency.setValueAtTime(fa, t);
          bp.frequency.linearRampToValueAtTime(fb, t + dur * 0.4);
          const ag = ctx.createGain();
          ag.gain.value = amp * 3;
          o.connect(bp).connect(ag).connect(mix);
        }
        mix.connect(g).connect(out);
        // 息っぽいノイズ
        sources.push(this.burst(dur, 0.12, 'bandpass', 700, 1, out, t));
        o.start(t);
        vib.start(t);
        o.stop(t + dur + 0.3);
        vib.stop(t + dur + 0.3);
        sources.push(o, vib);
        length = dur + 0.3;
        break;
      }
      case 'robot': {
        // ピポパポ + モーター駆動音
        const notes = 3 + Math.floor(Math.random() * 3);
        for (let i = 0; i < notes; i++) {
          const f = [440, 660, 880, 990, 1320][Math.floor(Math.random() * 5)];
          sources.push(this.tone('square', f, f, 0.07, 0.25, out, t + i * 0.09));
        }
        const m = ctx.createOscillator();
        m.type = 'sawtooth';
        m.frequency.setValueAtTime(55, t);
        m.frequency.linearRampToValueAtTime(90, t + 0.5);
        m.frequency.linearRampToValueAtTime(60, t + 0.9);
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = 400;
        const mg = ctx.createGain();
        this.env(mg, t, 0.4, 0.05, 0.9);
        m.connect(lp).connect(mg).connect(out);
        m.start(t);
        m.stop(t + 1.0);
        sources.push(m);
        length = 1.0;
        break;
      }
      case 'cat': {
        // 「ニャー」：ピッチベンド＋フォルマント
        const dur = 0.55 + Math.random() * 0.3;
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        const base = 480 + Math.random() * 150;
        o.frequency.setValueAtTime(base * 0.8, t);
        o.frequency.linearRampToValueAtTime(base * 1.35, t + dur * 0.35);
        o.frequency.linearRampToValueAtTime(base * 0.7, t + dur);
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.Q.value = 3;
        bp.frequency.setValueAtTime(900, t);
        bp.frequency.linearRampToValueAtTime(1800, t + dur * 0.3);
        bp.frequency.linearRampToValueAtTime(1000, t + dur);
        const g = ctx.createGain();
        this.env(g, t, 0.8, 0.05, dur);
        // 溶けているので少し濁らせる
        const ws = ctx.createWaveShaper();
        const curve = new Float32Array(256);
        for (let i = 0; i < 256; i++) {
          const x = (i / 128) - 1;
          curve[i] = Math.tanh(x * 2.5);
        }
        ws.curve = curve;
        o.connect(bp).connect(ws).connect(g).connect(out);
        o.start(t);
        o.stop(t + dur + 0.1);
        sources.push(o);
        length = dur + 0.1;
        break;
      }
      case 'ghost': {
        // かすかな息のノイズ（音声合成と重ねる）
        const dur = 2.2;
        const n = this.noiseSrc();
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = 2200;
        bp.Q.value = 1.5;
        const g = ctx.createGain();
        this.env(g, t, 0.25, 0.4, dur);
        n.connect(bp).connect(g).connect(out);
        n.start(t);
        n.stop(t + dur + 0.2);
        sources.push(n);
        length = dur;
        this.speakGhost(volume, owner);
        break;
      }
    }

    let done = false;
    const endAt = t + length;
    const audio = this;
    const handle: SoundHandle = {
      stop() {
        if (done) return;
        done = true;
        const n = audio.now;
        out.gain.cancelScheduledValues(n);
        out.gain.setValueAtTime(out.gain.value, n);
        out.gain.linearRampToValueAtTime(0, n + 0.03);
        for (const s of sources) {
          try {
            s.stop(n + 0.05);
          } catch {
            /* already stopped */
          }
        }
        if (kind === 'ghost') audio.stopSpeech(owner);
      },
      get done() {
        return done || audio.now > endAt;
      },
    };
    return handle;
  }

  /** お化けの囁き声（Web Speech API） */
  private speakGhost(volume: number, owner: object) {
    if (!('speechSynthesis' in window) || this.muted) return;
    const synth = window.speechSynthesis;
    if (synth.speaking) return; // 一度に1つだけ
    const u = new SpeechSynthesisUtterance(GHOST_LINES[Math.floor(Math.random() * GHOST_LINES.length)]);
    u.lang = 'ja-JP';
    if (this.jaVoice) u.voice = this.jaVoice;
    u.pitch = 0.1 + Math.random() * 0.4;
    u.rate = 0.5 + Math.random() * 0.15;
    u.volume = Math.min(1, volume * BALANCE.sound.ghostVoiceMaxVolume);
    this.speechOwner = owner;
    u.onend = () => {
      if (this.speechOwner === owner) this.speechOwner = null;
    };
    synth.speak(u);
  }

  stopSpeech(owner?: object) {
    if (!('speechSynthesis' in window)) return;
    if (owner && this.speechOwner !== owner) return;
    window.speechSynthesis.cancel();
    this.speechOwner = null;
  }
}
