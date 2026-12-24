---
name: web-speech-audio-controls
description: Implement zero-dependency, offline-capable browser voice narration (Web Speech API / speechSynthesis) and procedural sound effects (Web Audio API / AudioContext) in any web page, audiobook, blog, slide deck, or learning app. Covers sentence-by-sentence highlighting, zh-TW voice auto-selection, playback rate switching, auto-advance playback, synthesized paper page-flip/UI sound effects without MP3 files, and mobile compatibility (Android-safe pause/resume, iOS autoplay unlock, LINE/FB/IG in-app WebView detection, and touch swipe). Use whenever adding read-aloud TTS controls, narration bars, or lightweight offline sound effects to a frontend web project.
---

# Web Speech Narration & Procedural Web Audio SFX

Implement zero-dependency, offline-capable voice narration and synthesized sound effects using native browser APIs only—no external audio libraries (Howler.js/Tone.js) and no external `.mp3`/`.wav` assets required.

## When to Use This Skill

- Adding a "Read Aloud" / audiobook narration toolbar (Play, Pause, Resume, Stop, Rate `0.85x`/`1.0x`/`1.2x`, Voice selector, Auto-advance) to any webpage, blog, documentation site, presentation, or storybook.
- Adding sentence-by-sentence synchronized text highlighting during TTS playback.
- Adding lightweight, offline procedural sound effects (paper page-flip, UI feedback) using Web Audio API synthesis.
- Hardening web TTS & audio controls for mobile browsers (iOS Safari, Android Chrome, and LINE/Facebook/Instagram in-app WebViews).

---

## Core Architecture & Native APIs

| Capability | Native Browser API | Why This Pattern |
| :--- | :--- | :--- |
| **Voice Narration (TTS)** | `window.speechSynthesis` + `SpeechSynthesisUtterance` | Zero external packages, works offline, leverages OS voices (e.g. Windows/Edge Microsoft voices, macOS/iOS Meijia). |
| **Sentence Highlighting** | Regex sentence splitting + recursive queue (`onend`) | Avoids unreliable Chinese `onboundary` support and prevents Chrome's ~15s long-utterance cutoff bug. |
| **Sound Effects (SFX)** | `window.AudioContext` (`AudioBufferSourceNode` → `BiquadFilterNode` → `GainNode`) | Zero network/audio file dependencies; realistic paper flip synthesized in ~30 lines of JS. |

---

## Mandatory Implementation Rules

Follow these rules whenever implementing this feature to avoid known browser bugs:

### 1. Web Speech API Rules
1. **Feature Detection**: Always guard with `'speechSynthesis' in window` and show graceful fallback feedback if unsupported.
2. **Async Voice Loading**: Call `getVoices()` on init **and** bind `window.speechSynthesis.onvoiceschanged`. Filter Chinese voices with `/zh|cmn|yue|chinese|taiwan|hong kong/i` (falling back to all voices if none match), and auto-select `/zh[-_]TW/i` as default for Traditional Chinese content.
3. **Sentence-by-Sentence Queue**:
   - Split text with `rawText.match(/[^。！？.!?\n]+[。！？.!?]?/g) || [rawText]`.
   - Wrap each sentence in `<span class="sentence-span" data-sidx="${i}">...</span>`.
   - Highlight `.sentence-active` before calling `speechSynthesis.speak(utter)`, then advance in `utter.onend`.
4. **Prevent Chrome GC Bug**: Store the active `SpeechSynthesisUtterance` in an outer/instance reference (`this.currentUtterance = utter`) so Chrome does not garbage-collect it before `onend` fires.
5. **Ignore Expected Cancel Errors**: In `utter.onerror`, ignore `e.error === 'interrupted' || e.error === 'canceled'` (triggered normally by `cancel()` during stop, page turn, or rate change).
6. **Live Rate & Voice Switching**: Track `currentIndex`. When the user changes speech rate or voice while speaking, restart from `currentIndex` (not sentence `0`) for a seamless transition.
7. **Cleanup on Unload**: Register `window.addEventListener('beforeunload', () => narrator.stop())` so speech does not continue after closing/reloading the tab.

### 2. Web Audio API (Procedural Page-Flip SFX) Rules
1. **Lazy Init & Unlock**: Create `AudioContext` (`window.AudioContext || window.webkitAudioContext`) only inside a user gesture handler (`click`, `touchend`), and call `ctx.resume()` if `ctx.state === 'suspended'`. Wrap in `try/catch`.
2. **Paper Page-Flip Synthesis Recipe**:
   - **Buffer**: Mono `0.18s` white noise shaped by a half-sine envelope: `(Math.random() * 2 - 1) * Math.sin((i / bufferSize) * Math.PI)` to prevent clicks.
   - **Filter**: `BiquadFilterNode` with `type = 'bandpass'`, `Q = 1.6`, sweeping exponentially from `900 Hz` → `2400 Hz` over `0.18s`.
   - **Gain Envelope**: `0.01` at `t=0` → linear ramp to `0.18` at `t=0.04s` → exponential ramp to `0.001` at `t=0.18s`.
   - **Graph**: `noise.connect(filter); filter.connect(gain); gain.connect(ctx.destination); noise.start();`.
3. **User Mute Toggle**: Expose a boolean `sfxEnabled` toggle button with clear visual on/off state.

### 3. Mobile Device Compatibility Rules (iOS / Android / WebView)
1. **Android-Safe Pause/Resume**: Android Chrome frequently fails or drops state on `speechSynthesis.pause()` / `resume()`. Detect Android with `/Android/i.test(navigator.userAgent)`:
   - On Android pause: call `speechSynthesis.cancel()` while keeping `isPaused = true` and preserving `currentIndex`.
   - On Android resume: call `start(currentIndex)` to replay cleanly from the paused sentence.
   - On Desktop & iOS: use native `speechSynthesis.pause()` / `resume()`.
2. **In-App Browser (WebView) Detection**: LINE, Facebook, Instagram, and WeChat WebViews often break `speechSynthesis`. Detect via `/(Line|FBAN|FBAV|Instagram|MicroMessenger)/i.test(navigator.userAgent)` and display a non-blocking banner/toast advising users to open in Safari or Chrome.
3. **User Gesture Requirement**: Never auto-speak or auto-play SFX on page load; require a user tap/click first.
4. **Touch Swipe Support (for Multi-Page Views)**: Bind passive `touchstart` / `touchend` listeners on the reading container; trigger page flip + SFX when `Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy)`.
5. **Known Platform Limits to Communicate if Asked**:
   - Screen lock or backgrounding a tab pauses/interrupts Web Speech playback on mobile OSes.
   - On iOS, the hardware silent switch mutes Web Audio API SFX.

---

## Step-by-Step Integration Workflow

When asked to add narration & SFX to a web page:

1. **Inspect the target page** to locate the readable content container (e.g., `<article>`, `.post-content`, `#page-content`) and determine if it is single-page or multi-page.
2. **Inject minimal UI controls**:
   - Play/Pause button, Stop button, Rate buttons (`0.85x`, `1.0x`, `1.2x`), Voice `<select>`, SFX mute toggle button, and (for multi-page) Prev/Next buttons + Auto-advance checkbox.
   - Optional in-app WebView warning banner hidden by default.
3. **Add minimal CSS**:
   - `.sentence-span` and `.sentence-active` highlight transition.
   - Optional 4-bar `.wave-bar` `@keyframes wavePulse` speaking indicator.
4. **Integrate the reusable module**:
   - Load or inline `references/web-audio-narrator.js` (`WebAudioSFX` and `WebSpeechNarrator` classes).
   - Call `narrator.prepareText(text)` on render, bind UI events, and wire keyboard shortcuts (`Space` for play/pause, `ArrowLeft`/`ArrowRight` for prev/next while ignoring `INPUT`/`SELECT`/`TEXTAREA` focus).
5. **Verify**:
   - Confirm voices populate asynchronously (`onvoiceschanged`).
   - Confirm sentence highlighting advances cleanly and resets on Stop.
   - Confirm rate/voice change mid-speech continues from the current sentence.
   - Confirm SFX plays on page flip and respects the mute toggle.
   - Confirm mobile layout wraps cleanly and Android pause fallback is wired.

---

## Bundled Reference Resources

Read these files with `get_skill_resources` when needed:
- `references/web-audio-narrator.js` — Production-ready, zero-dependency `WebAudioSFX` and `WebSpeechNarrator` classes with Android-safe pause/resume and WebView detection.
- `references/demo.html` — Complete offline interactive demo with live Web Audio parameter sliders and control bar reference UI.
