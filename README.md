# boomchi

Browser-based Ableton-style **Session View** for assembling and recording audio loops in sync.

## Features (v1)

- 8 tracks × 8 scenes clip grid (audio only)
- Transport with BPM, play/stop, bar-quantized clip & scene launch
- Metronome (tempo-locked)
- Record modes: fixed length (bars) and toggle (bar-quantized start/stop)
- Selectable USB input; output via `setSinkId` when supported
- Mixer: volume / mute / solo + sends to reverb & delay returns
- IndexedDB autosave + ZIP export/import (`project.json` + `clips/*.wav`)
- Empty slots: import WAV/MP3 or record

## Stack

Vite · React · TypeScript · Tone.js · Web Audio API · idb · JSZip

## Develop

```bash
npm install
npm run dev
```

Open in **Desktop Chrome**. Click **Enable Audio**, allow microphone access for your USB interface.

### Shortcuts

| Key | Action |
|-----|--------|
| Space | Play / Stop |
| R | Record toggle (arm a track first) |
| 1–8 | Launch scene |

### Tips

- Prefer **hardware direct-monitor** on your interface for headphones; software input monitor is off by default (adds round-trip latency).
- Shift-click a clip to clear it; right-click to re-import audio.
- Arm ● a track, then Rec / `R` to capture into the first empty scene (or Alt-click a slot).

## Build

```bash
npm run build
npm run preview
```
