import './style.css';
import { AudioSystem } from './audio/audio';
import { Game } from './game/game';
import { Hud } from './ui/hud';
import { setupTouch, showTouchUI } from './ui/touch';

const $ = (id: string) => document.getElementById(id)!;

const audio = new AudioSystem();
const hud = new Hud();
let game: Game | null = null;

function showOverlay(id: string | null) {
  (document.activeElement as HTMLElement | null)?.blur();
  for (const o of ['title-screen', 'over-screen', 'clear-screen']) $(o).classList.toggle('hidden', o !== id);
  hud.show(id === null);
  showTouchUI(id === null);
}

function ensureGame(): Game {
  if (!game) {
    game = new Game($('viewport'), audio, hud, {
      onGameOver(s) {
        $('over-stats').innerHTML =
          `到達レベル：<b>Lv ${s.level}</b><br>倒した敵：<b>${s.kills}</b> 体<br>到達階層：<b>B${s.floor}F</b>　武器Lv：<b>${s.weaponLevel}</b>` +
          `<br><br><span class="dim">妹の声は、まだ壁の向こうから聞こえている…</span>`;
        setTimeout(() => showOverlay('over-screen'), 600);
      },
      onClear(s) {
        $('clear-stats').innerHTML =
          `B${s.floor}F を突破した。<br>レベル：<b>Lv ${s.level}</b>　倒した敵：<b>${s.kills}</b> 体<br><br>` +
          `<span class="dim">階段の下から「おにいちゃん…」と微かな声がした。</span>`;
        showOverlay('clear-screen');
      },
    });
  }
  if (import.meta.env.DEV) (window as unknown as { __game: Game }).__game = game;
  return game;
}

$('start-btn').addEventListener('click', async () => {
  await audio.init(); // 自動再生ポリシー対策：ユーザー操作内で AudioContext を開始
  ensureGame().newRun();
  showOverlay(null);
});

$('retry-btn').addEventListener('click', async () => {
  await audio.init();
  ensureGame().newRun();
  showOverlay(null);
});

$('next-btn').addEventListener('click', async () => {
  await audio.init();
  ensureGame().nextFloor();
  showOverlay(null);
});

const muteBtn = $('mute-btn');
function toggleMute() {
  audio.setMuted(!audio.muted);
  muteBtn.textContent = audio.muted ? '🔇 サウンド OFF' : '🔊 サウンド ON';
  $('btn-mute-touch').textContent = audio.muted ? '🔇' : '🔊';
  muteBtn.blur();
}
muteBtn.addEventListener('click', toggleMute);
window.addEventListener('keydown', (e) => {
  if (e.code === 'KeyM') toggleMute();
});

setupTouch(toggleMute);

showOverlay('title-screen');
