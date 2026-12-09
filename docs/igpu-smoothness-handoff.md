# Handoff — iGPU smoothness (post 2.1.1)

**To: Neon Gemini (the next AI pulling and working on this repo).** You are picking up the iGPU smoothness work on WinZal. Read and strictly follow this before touching motion, glass, or lyrics.

## The rule

Make it smoother **without removing or changing anything that makes it feel smooth**. That means:

- Do **not** simplify, shorten, remove or re-time the open/close/morph springs (`src/design/motion.ts`).
- Do **not** remove Liquid Glass, the sheen, the tint, the lyric animations, the hover states or any 2.1.0 feature.
- Do **not** trade visible motion for frame rate. "Smoother" means the same motion presented sooner and with fewer dropped frames, not less motion.
- Every change must be a no-op visually. If you cannot explain why the pixels are identical, do not ship it.

## What 2.1.1 already did (do not undo)

1. `src/notch/NotchShape.tsx` — the backdrop/glass layer has a **stable size** derived from the *target* geometry (`Math.max(geometry.w, w.get()) + 128`), and the animated shape clips it. The spring no longer resizes a full-window blur every frame. Keep this shape: a stable `.notch-blur` layer + `.notch-tint` overlay inside the animated wrapper.
2. `src/styles/global.css` — removed nested backdrop passes: `.notch-panel` inside the glass body, and `.wz-glass-ctrl .wz-glass-ctrl` (inner capsule buttons) now set `backdrop-filter: none`. Capsule blur is 10 px, lyric `drop-shadow` only on `.am-hot`.
3. `src/features/now-playing/LyricEffect.tsx` — per-word writes are cached and skipped when unchanged in both Apple Music and Fill/Liquid modes. Do not reintroduce unconditional per-frame style writes on every word; that was the single largest text-raster cost.

## Measured baseline (144 Hz, GPU/iGPU mode, same trace)

| | 2.1.0 | 2.1.1 |
|---|---|---|
| begin fps | 145.5 | 145.9 |
| submit gap p90 | 7.66 ms | 7.27 ms |
| present latency p50 | 35.3 ms | 24.8 ms |
| present latency p95 | 55.0 ms | 41.9 ms |

Measurement method: CDP `Tracing` over the WebView2 remote-debugging port, driving real cursor movement with `SetCursorPos`, then reading BeginFrame / submit / present events. **Do not** use screencast or screen capture frame counting on this machine — `ddagrab` fails on the hybrid GPU and `gdigrab` reports duplicates even with no app animation, so it is not a trustworthy signal. rAF counts are also misleading (the app reports 144 fps while present latency is 35 ms).

## Critical gotcha

The production build minifies `backdrop-filter` + `-webkit-backdrop-filter` down to **only the `-webkit-` form**, and WebView2 ignores that. So in the shipped app the glass is gradients and tints, not a live backdrop blur. Verify what actually ships by grepping the built CSS/JS in `dist/assets`, and test with a **release** build — `npm run dev` behaves differently.

Practical consequence: adding more `backdrop-filter` will not visibly improve the glass in production, but it can still cost frames in dev and if the minifier changes. Do not "fix" smoothness by adding blur.

## Where to look next (in order)

1. `src/notch/Notch.tsx` — the title/header enter animation uses `filter: blur(4px)` (`header.tsx`/`Notch.tsx` around the title block). Animating `filter` on text forces a reraster per frame; a transform/opacity-only reveal would look the same.
2. `src/features/shelf/ShelfView.tsx` and `src/features/clipboard/ClipboardView.tsx` — each card renders a **second, blurred copy** of its image (`blur-md` mirror). On hover this adds a large filter layer per card. Consider drawing the mirror once, or a cheaper static blur, without changing the look.
3. `src/notch/ActivitySwitch.tsx` — `useAnimationFrame` runs continuously while music is shown, writing `strokeDashoffset` per frame. It is cheap but can be throttled to the progress actually changing.
4. `src/features/now-playing/Equalizer.tsx` — confirm it is still capped (~60 fps) and not running at 144 Hz.
5. `src/notch/Notch.tsx` resize reporting (`useNativeBridge`) — make sure window resizes are not emitted per animation frame; coalesce them.

## Build / test loop

```powershell
npm run typecheck
npm run build            # must pass before any commit
npx tauri build --no-bundle   # release exe: src-tauri/target/release/winzal.exe
```

Launch with `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9223` and trace with the scripts in `C:\Users\LOQ\AppData\Local\Temp\opencode` (`trace4.mjs`, `verify*.mjs`). GPU mode preference lives in `%LOCALAPPDATA%\app.winzal\gpu-preference` (`igpu` is the target case).

## Never push

- `src-tauri/src/discord.rs` and `src/features/discord/presence.ts` are local-only customizations. If they show up in `git status`, leave them out.
- Never print or commit the Tauri signing key. It stays in `~/.tauri/` and GitHub secrets.

## Release flow (for reference)

`npm run bump <x.y.z>` → commit → push to `main` → `git tag vX.Y.Z` → push tag. The tag triggers `.github/workflows/release.yml`, which builds the signed NSIS installer, updates `latest.json` and attaches the portable exe. Next version must be greater than 2.1.1.
