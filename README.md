# JamTab – Ultimate Guitar backing tracks

Chrome extension (Manifest V3). On an Ultimate Guitar tab page it adds a floating panel that lists YouTube guitar backing tracks for the song, with Play/Pause and a count-in.

## Install
1. Open `chrome://extensions` and enable **Developer mode**.
2. **Load unpacked** and pick this folder.
3. Open a tab, e.g. https://tabs.ultimate-guitar.com/tab/oasis/wonderwall-chords-27596

## Use
- The panel searches `<artist> <song> guitar backing track` automatically; edit the box to search something else.
- Click a track, then **Play**. A big 3-2-1 count-in with a metronome click runs before the music starts (beats: off/2/4/8; set **BPM** manually or click **Tap** along with the track).
- **Automatic tempo scaling**: Enter the **original 1× track BPM** or tap along at the current playback speed (JamTab automatically recovers the 1× BPM). Count-in clicks, visual countdown numbers, and track start timing automatically scale to `BPM × playback speed` (so if you used to halve BPM manually at `0.5×`, leave BPM at full speed instead).
- Volume, playback speed, **Auto-scroll** (with `–`/`+` speed controls, 1–10), and **Loop** are in the panel. **Replay** rewinds to `0:00`, scrolls back to the top when auto-scroll is on, and restarts with the count-in. **Loop** repeats the track from `0:00` with the count-in when it ends and scrolls back to the top. **Space** toggles play/pause, **R** replays, and **L** toggles loop (when you're not typing).
- Drag the header to move the panel; `–` collapses it, and `⚙` opens **Settings** (also reachable from the extension toolbar icon or `chrome://extensions`).

## Settings
- **Appearance**: Switch between System, Light, and Dark themes (synced live across the settings page and floating panel).
- **Search**: Customize the default search formula (default `{artist} {song} guitar backing track`) with `{artist}` and `{song}` placeholders, custom prefixes/suffixes, and live preview, and toggle auto-search on tab load.
- **Playback & Auto-scroll defaults**: Set default volume, playback speed, auto-scroll on/off, and default auto-scroll speed (1–10).
- **Count-in**: Set default beats and original 1× track BPM (auto-scaled by playback speed), toggle the metronome click sound and adjust its volume, and toggle the full-screen countdown numbers.
- **Keyboard shortcuts**: Enable or disable **Space**, **R**, and **L**, with a quick cheatsheet.
- **Reset & About**: Reset the panel position or restore all defaults, and view the version, author, MIT license, and repository link.

## Notes
- Some videos block embedding; they are skipped automatically.
- Ad-aware syncing: if a YouTube ad plays before or during a track, JamTab holds the count-in, playback timer, and auto-scroll until the ad finishes, then syncs automatically once the track starts or resumes.
- Auto-scroll scrolls the page directly (default speed `2`), can be toggled mid-song, stops if you pause inside the YouTube player, keeps your speed across Pause/Replay, and resets to `2` when a song ends or you switch tabs.
- Loop keeps your auto-scroll speed, scrolls back to the top even when Auto-scroll is off, and resets to off when you reload or switch tabs.
- Panel positioning: the panel automatically stays inside the viewable screen across browser zoom, pinch-zoom, window resizes, and page reloads (scrolling internally if the viewport is shorter than the panel) without overwriting your saved position.
- Tests: `node --test`

---

*Disclaimer: This repository and its author are not associated with or affiliated with the Ultimate Guitar website.*
