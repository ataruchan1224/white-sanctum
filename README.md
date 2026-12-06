# 白い聖堂 — The White Sanctum

一人称視点のローグライク・ダンジョンクローラー（1階層プロトタイプ）。Vite + TypeScript + Three.js。外部アセットはなし。

## 起動
```
npm install
npm run dev      # 開発サーバー
npm run build    # 型チェック + 本番ビルド（dist/）
```

## 構成
- `src/config/balance.ts` … 敵の数、HP/MP、壁の硬さ、移動速度、音の聞こえる距離・消える距離など、すべての調整値
- `src/map/generator.ts` … 迷路と部屋の自動生成、石像の配置、スタートとゴール
- `src/render/textures.ts` … Canvas で作る壁・床・天井・ヒビ・スプライト・武器
- `src/audio/audio.ts` … Web Audio の効果音・環境音、Web Speech のお化けの声
- `src/game/game.ts` … ゲーム本体（移動、戦闘、敵AI、空間サウンド、蛍光灯、パーティクル、オートマップ）
- `src/ui/hud.ts` … HUD・ミニマップ・メッセージログ

開発モードでは `window.__game` でゲームの状態を確認できます。
