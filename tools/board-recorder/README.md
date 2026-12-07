# Board recorder

Records two clean videos at the same time for editing in CapCut
(1920x1080, 30 fps, H.264, yuv420p, faststart):

- `recordings/board_<date>.mp4` – only the board page, where new cards appear live
- `recordings/screen_<date>.mp4` – your whole screen (you typing in the chat)

## One-time setup (Windows)

1. Install Node.js LTS: `winget install OpenJS.NodeJS.LTS`
2. Install ffmpeg: `winget install --id Gyan.FFmpeg -e`
3. Close and reopen the terminal, then in this folder:

   ```
   npm install
   npx playwright install chromium
   ```

## Run

```
node record.js
```

(or double-click `start-recording.bat`)

1. A browser window opens the board. **First run only:** log in yourself in
   that window and press Enter in the terminal. The tool never types login
   details; the session is kept in `browser-profile/` (git-ignored, don't share it).
2. The tool closes popups/banners and scrolls the list "Sprint diese Woche (max. 7)"
   into view. It never clicks cards or changes the board.
3. `Ready, press Enter to start` → Enter starts both recordings, Enter again stops them.
4. At the end it prints length and resolution of both files.

Keep the board window open and don't minimize it (covering it with the chat window is fine).
The page is never reloaded during the recording; new cards show up by themselves.

## Options

| Option | Meaning |
| --- | --- |
| `--position left` | Put the list on the left instead of the center |
| `--list "Name"` | Focus a different list |
| `--headless` | Board browser without visible window (after first login) |
| `--region 0,0,1920,1080` | Record only this screen area (e.g. main monitor) |
| `--no-mouse` | Hide the mouse pointer in the screen video |
| `--duration 5` | Test run: auto start, stop after 5 s |
| `--ffmpeg "C:\path\ffmpeg.exe"` | ffmpeg not on PATH |
