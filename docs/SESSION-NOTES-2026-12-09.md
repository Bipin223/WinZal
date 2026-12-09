# WinZal — Session notes (2026-12-09)

Everything below is durable context for future sessions. Read this before
touching the notch or the lyrics.

## Where the code actually is

| Thing | State |
|---|---|
| Installed exe | `%LOCALAPPDATA%\WinZal\winzal.exe` |
| Version | 2.2.10 |
| Last commit | `6a12b21` ("WinZal 2.2.10: drops follow the open tool") |
| Branch | `main`, remote `origin` = github.com/Bipin223/WinZal |
| Upstream (L4) | `upstream` = github.com/Linux5Real/L4-Windows-NotchBar |

A backup of every installed exe lives in `%LOCALAPPDATA%\WinZal\backups\`.

## Verified facts about the notch animation

The notch spring values have been **identical from v1.7.8 through v2.2.10**:

```
open:   spring(0.42, 0.24)
close:  spring(0.32, 0.04)
peek:   spring(0.26, 0.32)
morph:  spring(0.36, 0.14)
snappy: spring(0.24, 0.12)
```

The L4 upstream repo uses **exactly the same values**. So "the animation changed"
was never true — do not re-tune these numbers chasing a feeling.

### What actually differed between old and new builds

- `snap()` (rounding width/height to whole device pixels) existed until v2.2.5
  and was removed in v2.2.6+. Its absence is what makes edges shimmer.
  **Current build has `snap()` restored** in `NotchShape.tsx` (ported from L4).
- Notch sizes are ours, not L4's: closed 206×30 (L4 188×30), peek 222×34
  (L4 204×34). Tab heights differ too (Overview 296 vs L4 252).
- `PADDING = 16` exists in L4's `geometry.ts` but is **never referenced** there.

### Measurement method that works

`audit3.mjs` in `%TEMP%\opencode` measures:
- width direction reversals per animation (overshoot detection)
- subpixel frames (should be 0 with snap in place)
- fps / worst frame / frames over 33 ms

Healthy result: `reversals: 0, subpixelFrames: 0, fps ~135, worst < 10 ms`.

## Lyrics — what is and is not there

- **Word fill sweep** uses `wordSweep()` + `wordSweepSpec` is NOT used; the
  original `WordProgress` from `06bedcf` is what runs.
- `.lab-lead` carries the v2.2.8 triple white glow (`0 0 4px/11px/18px`) plus
  the feather `mask-image` — **this was never missing**, verified in
  `global.css` around line 684.
- `.lab-ul` (accent gradient bar with double glow under the active word) was
  restored from 2.2.8 and is rendered for `fill` and `liquid`.
- `.lab-ch` (per-character cascade) is **dead CSS in 2.2.8 too** — no component
  ever rendered it. Do not "restore" it.
- **There is no first-letter glow anywhere in this repo's history.** A
  first-letter glow was built twice and reverted twice because it looked bad.
  Do not rebuild it unless the user supplies a screenshot of the original.

## Real fixes that must not be lost

1. **Discord RPC** — `discord.rs` was sending `"buttons": []`; Discord rejects
   that with code 4000 and silently drops the presence. The field must be
   **omitted**. Also normalises typographic apostrophes in the app name.
2. **Image/file drag-out** — `dragout.rs` runs a real OLE `DoDragDrop` on the
   main thread via a single `BlobObject` (fresh HGLOBAL per `GetData`).
   Text → `CF_UNICODETEXT`, files → `CF_DROPFILES`. Verified: a browser receives
   a real PNG file.
3. **First-open shutter** — `memory.rs` no longer calls `EmptyWorkingSet` on
   WinZal's own process (the renderer); paging it out made the first open after
   a trim fault everything back from disk.
4. **Shelf ✕ button** — the action capsule had `pointer-events: none`; the card
   button underneath ate every click. Capsule/Preview/Ask-AI are now always
   hit-testable at `z-20`.
5. **Track-skip jump** — `NowPlayingView` keeps the last track during the SMTC
   gap, and the progress row reserves its full height, so the transport buttons
   never move.

## Hard-won process rules

- **Always rebuild after reverting.** Reverting source without rebuilding leaves
  the old exe running; the user has hit this and it reads as "you didn't fix it".
- **Measure, don't guess.** `tsc` clean + a real DOM probe beats any claim.
- **Scope every change.** The user's biggest complaint this session was changing
  systems he didn't ask about (springs, press feedback, settings, timing).
- Local build: `powershell -ExecutionPolicy Bypass -File .\local-build.ps1`
  (~90 s). It verifies the installed exe hash and warns if source changed
  mid-build — that warning means **rebuild again**.
- Tests: `npx tsx scripts/lyric-clock.test.ts`, `lyric-sweep.test.ts`,
  `lyric-timing.test.ts` (6/8/7 pass in the healthy state).

## Credentials / environment

- WebView2 debug: launch with
  `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222`.
- Discord credentials live in Windows Credential Manager under `Notch/…`.
- Settings snapshot (localStorage + render-mode): 
  `%LOCALAPPDATA%\Temp\winzal-notch-snapshot`.
- Tonight's work snapshot (pre-revert): `%LOCALAPPDATA%\Temp\winzal-tonight-work`.
