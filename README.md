# JamTab – Ultimate Guitar backing tracks

Chrome extension (Manifest V3). On an Ultimate Guitar tab page it adds a floating panel that lists YouTube guitar backing tracks for the song, with Play/Pause and a count-in.

## Install
1. Open `chrome://extensions` and enable **Developer mode**.
2. **Load unpacked** and pick this folder.
3. Open a tab, e.g. https://tabs.ultimate-guitar.com/tab/oasis/wonderwall-chords-27596

## Use
- The panel searches `<artist> <song> guitar backing track` automatically; edit the box to search something else.
- Click a track, then **Play**. A big 3-2-1 count-in with a metronome click runs before the music starts (beats: off/2/4/8, BPM set by hand).
- Volume, playback speed, and **Auto-scroll** (with `–`/`+` speed controls, 1–10) are in the panel. **Replay** rewinds to `0:00`, scrolls back to the top when auto-scroll is on, and restarts with the count-in. **Space** toggles play/pause and **R** replays (when you're not typing).
- Drag the header to move the panel; `–` collapses it.

## Notes
- Some videos block embedding; they are skipped automatically.
- Auto-scroll scrolls the page directly (default speed `2`), can be toggled mid-song, stops if you pause inside the YouTube player, keeps your speed across Pause/Replay, and resets to `2` when a song ends or you switch tabs.
- Tests: `node --test`

---

*Disclaimer: This repository and its author are not associated with or affiliated with the Ultimate Guitar website.*
