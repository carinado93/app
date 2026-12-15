#!/usr/bin/env node
/*
 * Board recorder
 *
 * Records two videos at the same time (1920x1080, 30 fps, H.264, yuv420p, faststart):
 *   1. board_<date>.mp4   - only the board page (Playwright / Chromium)
 *   2. screen_<date>.mp4  - the whole screen (ffmpeg gdigrab)
 *
 * Start:  node record.js
 * Flow:   "Ready, press Enter to start" -> Enter -> recording -> Enter -> stop
 *
 * The tool never types in any login details. On the first run you log in
 * yourself in the browser window; the session stays in ./browser-profile
 * (that folder is git-ignored and never committed).
 */
'use strict';

const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const readline = require('readline');

// ---------------------------------------------------------------- Settings

// BOARD_TEST_URL is only for testing against a mock page.
const BOARD_URL = process.env.BOARD_TEST_URL || 'https://trello.com/b/7qkQQqqI/selbstst%C3%A4ndigkeit';
const LIST_NAME = 'Sprint diese Woche';
const WIDTH = 1920;
const HEIGHT = 1080;
const FPS = 30;

const TOOL_DIR = __dirname;
const PROFILE_DIR = path.join(TOOL_DIR, 'browser-profile');
const OUTPUT_DIR = path.join(TOOL_DIR, 'recordings');

const HELP = `
Board recorder

  node record.js [options]

Options:
  --position center|left   Where the list "${LIST_NAME}" should sit (default: center)
  --list "<name>"          Focus a different list (start of the name is enough)
  --headless               Run the board browser without a visible window (only after the first login)
  --region x,y,w,h         Record only this part of the screen (e.g. 0,0,1920,1080 for
                           the main monitor if you have several)
  --no-mouse               Don't show the mouse pointer in screen.mp4
  --duration <seconds>     Test run: starts right away and stops after this many seconds
  --ffmpeg <path>          Path to ffmpeg.exe if it is not on your PATH
  -h, --help               Show this help
`;

function parseArgs(argv) {
  const opt = {
    position: 'center',
    list: LIST_NAME,
    headless: false,
    region: null,
    mouse: true,
    duration: null,
    ffmpeg: process.env.FFMPEG_PATH || 'ffmpeg',
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = () => {
      if (i + 1 >= argv.length) fail(`${a} needs a value.`);
      return argv[++i];
    };
    if (a === '-h' || a === '--help') {
      console.log(HELP);
      process.exit(0);
    } else if (a === '--position') opt.position = value() === 'left' ? 'left' : 'center';
    else if (a === '--list') opt.list = value();
    else if (a === '--headless') opt.headless = true;
    else if (a === '--no-mouse') opt.mouse = false;
    else if (a === '--ffmpeg') opt.ffmpeg = value();
    else if (a === '--duration') {
      opt.duration = Number(value());
      if (!(opt.duration > 0)) fail('--duration needs a number > 0.');
    } else if (a === '--region') {
      const t = value().split(',').map(Number);
      if (t.length !== 4 || t.some((n) => !Number.isFinite(n))) fail('--region expects x,y,width,height');
      opt.region = { x: t[0], y: t[1], w: t[2], h: t[3] };
    } else fail(`Unknown option: ${a}\n${HELP}`);
  }
  return opt;
}

// ---------------------------------------------------------------- Helpers

function fail(text) {
  console.error(`\nError: ${text}\n`);
  process.exit(1);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pad2 = (n) => String(n).padStart(2, '0');

function timestamp() {
  const d = new Date();
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}_${pad2(d.getHours())}-${pad2(d.getMinutes())}-${pad2(d.getSeconds())}`;
}

// Read one line (Enter) from the terminal.
const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const lineWaiters = [];
rl.on('line', () => {
  const w = lineWaiters.shift();
  if (w) w();
});
function waitForEnter(text) {
  if (text) process.stdout.write(text);
  return new Promise((r) => lineWaiters.push(r));
}

function checkFfmpeg(ffmpeg) {
  const r = spawnSync(ffmpeg, ['-hide_banner', '-version'], { encoding: 'utf8' });
  if (r.error || r.status !== 0) {
    console.error(`
ffmpeg was not found.

Install it on Windows (official build from gyan.dev, linked from ffmpeg.org)
in PowerShell or Command Prompt:

    winget install --id Gyan.FFmpeg -e

Then close and reopen the terminal so "ffmpeg" is found.
Check with:  ffmpeg -version

Or pass the path to ffmpeg.exe:  --ffmpeg "C:\\path\\to\\ffmpeg.exe"
`);
    process.exit(1);
  }
  return r.stdout.split('\n')[0];
}

function ffprobePath(ffmpeg) {
  if (ffmpeg === 'ffmpeg') return 'ffprobe';
  return path.join(path.dirname(ffmpeg), `ffprobe${path.extname(ffmpeg)}`);
}

// Shared output settings: H.264, yuv420p, constant 30 fps, faststart.
function h264Output(preset, crf, file) {
  return [
    '-c:v', 'libx264', '-preset', preset, '-crf', String(crf),
    '-pix_fmt', 'yuv420p', '-r', String(FPS), '-fps_mode', 'cfr',
    '-movflags', '+faststart', '-an', '-y', file,
  ];
}

// Fit to 1920x1080; other aspect ratios get black bars.
const SCALE =
  `scale=${WIDTH}:${HEIGHT}:force_original_aspect_ratio=decrease:flags=lanczos,` +
  `pad=${WIDTH}:${HEIGHT}:(ow-iw)/2:(oh-ih)/2,setsar=1,format=yuv420p`;

function waitForExit(proc, name, timeoutMs) {
  return new Promise((resolve) => {
    if (proc.exitCode !== null) return resolve(proc.exitCode);
    const t = setTimeout(() => {
      console.warn(`  ${name}: not responding, killing it.`);
      proc.kill('SIGKILL');
    }, timeoutMs);
    proc.on('exit', (code) => {
      clearTimeout(t);
      resolve(code);
    });
  });
}

// Keep the last lines of ffmpeg's output to show them on errors.
function logBuffer(proc) {
  const lines = [];
  proc.stderr.setEncoding('utf8');
  proc.stderr.on('data', (d) => {
    lines.push(...d.split(/\r?\n|\r/).filter(Boolean));
    if (lines.length > 30) lines.splice(0, lines.length - 30);
  });
  return () => lines.slice(-12).join('\n    ');
}

// ---------------------------------------------------------------- Screen recording

function screenInput(opt) {
  const mouse = opt.mouse ? '1' : '0';
  if (process.platform === 'win32') {
    const a = ['-f', 'gdigrab', '-framerate', String(FPS), '-draw_mouse', mouse];
    if (opt.region) {
      a.push('-offset_x', String(opt.region.x), '-offset_y', String(opt.region.y),
        '-video_size', `${opt.region.w}x${opt.region.h}`);
    }
    return [...a, '-i', 'desktop'];
  }
  if (process.platform === 'linux') {
    // Only for testing on Linux (X11). Windows uses gdigrab.
    const a = ['-f', 'x11grab', '-framerate', String(FPS), '-draw_mouse', mouse];
    let input = process.env.DISPLAY || ':0';
    if (opt.region) {
      a.push('-video_size', `${opt.region.w}x${opt.region.h}`);
      input += `+${opt.region.x},${opt.region.y}`;
    }
    return [...a, '-i', input];
  }
  fail('Screen recording is built for Windows (gdigrab).');
}

function startScreen(opt, file) {
  const args = [
    '-hide_banner', '-loglevel', 'error', '-thread_queue_size', '512',
    ...screenInput(opt),
    '-vf', SCALE,
    // Live capture: fast preset so no frames get dropped.
    ...h264Output('veryfast', 20, file),
  ];
  const proc = spawn(opt.ffmpeg, args, { stdio: ['pipe', 'ignore', 'pipe'] });
  const log = logBuffer(proc);
  return {
    proc,
    log,
    async stop() {
      // Send "q" = clean shutdown, so the MP4 is valid.
      try {
        proc.stdin.write('q');
        proc.stdin.end();
      } catch {
        /* already gone */
      }
      const code = await waitForExit(proc, 'Screen recording', 30000);
      if (code !== 0 && code !== 255) console.warn(`  Screen ffmpeg exited with code ${code}:\n    ${log()}`);
    },
  };
}

// ---------------------------------------------------------------- Board page

async function openBoard(opt) {
  let chromium;
  try {
    ({ chromium } = require('playwright'));
  } catch {
    fail('Playwright is missing. Run this once in the tools/board-recorder folder:\n' +
      '    npm install\n    npx playwright install chromium');
  }

  fs.mkdirSync(PROFILE_DIR, { recursive: true });
  const context = await chromium.launchPersistentContext(PROFILE_DIR, {
    headless: opt.headless,
    viewport: { width: WIDTH, height: HEIGHT },
    deviceScaleFactor: 1,
    args: [
      `--window-size=${WIDTH},${HEIGHT}`,
      // Keep painting even when the window is covered
      // (you'll be typing in the chat window meanwhile).
      '--disable-features=CalculateNativeWinOcclusion',
      '--disable-backgrounding-occluded-windows',
      '--disable-renderer-backgrounding',
      '--disable-background-timer-throttling',
    ],
  });

  // Page always counts as visible -> new cards keep loading live.
  await context.addInitScript(() => {
    try {
      Object.defineProperty(document, 'visibilityState', { get: () => 'visible' });
      Object.defineProperty(document, 'hidden', { get: () => false });
      document.addEventListener('visibilitychange', (e) => e.stopImmediatePropagation(), true);
    } catch {
      /* ignore */
    }
  });

  const page = context.pages()[0] || (await context.newPage());
  await page.goto(BOARD_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  return { context, page };
}

const BOARD_SELECTOR = '[data-testid="list"], #board';

async function waitForBoard(page, opt) {
  try {
    await page.locator(BOARD_SELECTOR).first().waitFor({ state: 'visible', timeout: 20000 });
    return true;
  } catch {
    /* probably not logged in */
  }
  if (opt.duration) {
    console.warn('  Board not visible (not logged in?). Test run records anyway.');
    return false;
  }
  if (opt.headless) {
    fail('The board is not visible - you are probably not logged in yet.\n' +
      'Run once without --headless and log in yourself in the browser window.');
  }
  console.log(`
  You are not logged in yet, or the board did not load.
  -> Log in YOURSELF now in the browser window that just opened.
     (The tool never types login details and stores no passwords.
      The session is kept in the browser-profile folder, so next time you skip this.)
`);
  for (;;) {
    await waitForEnter('  Once you are logged in and can see the board, press Enter ... ');
    if (page.url() !== BOARD_URL) {
      await page.goto(BOARD_URL, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
    }
    try {
      await page.locator(BOARD_SELECTOR).first().waitFor({ state: 'visible', timeout: 20000 });
      return true;
    } catch {
      console.log('  Board still not visible. Please check and press Enter again.');
    }
  }
}

// Close tips, banners and popups without changing anything on the board.
// Only close/later buttons inside dialogs, banners and popovers get clicked,
// never anything inside a list or a card.
async function closePopups(page) {
  for (let round = 0; round < 3; round++) {
    await page.keyboard.press('Escape').catch(() => {});
    await sleep(300);
    const clicked = await page
      .evaluate(() => {
        // Button labels in English and German (the site may be in either).
        const labels = [
          'close', 'dismiss', 'not now', 'maybe later', 'later', 'got it', 'ok', 'okay',
          'no thanks', 'skip', 'close banner', 'close popover', 'close dialog',
          'only necessary cookies', 'reject all',
          'schließen', 'schliessen', 'ausblenden', 'verwerfen', 'nicht jetzt', 'später',
          'vielleicht später', 'verstanden', 'alles klar', 'nein danke', 'überspringen',
          'hinweis schließen', 'banner schließen', 'popover schließen', 'dialog schließen',
          'nur erforderliche cookies', 'nur notwendige cookies', 'alle ablehnen',
        ];
        const containers = [
          '[role="dialog"]', '[role="alertdialog"]', '[role="alert"]', '[role="status"]',
          '[role="banner"]', '[data-testid*="banner" i]', '[data-testid*="popover" i]',
          '[data-testid*="modal" i]', '[data-testid*="onboarding" i]', '[data-testid*="spotlight" i]',
          '[class*="banner" i]', '[class*="spotlight" i]', '[id*="cookie" i]', '[class*="cookie" i]',
        ].join(',');
        const forbidden = '[data-testid="list"], [data-testid="trello-card"], #board, header, nav';
        const names = (el) =>
          [el.getAttribute('aria-label'), el.getAttribute('title'), el.textContent]
            .filter(Boolean)
            .map((s) => s.replace(/\s+/g, ' ').trim().toLowerCase());
        let n = 0;
        for (const el of document.querySelectorAll('button, [role="button"]')) {
          if (!el.closest(containers) || el.closest(forbidden)) continue;
          const r = el.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) continue;
          if (names(el).some((s) => labels.includes(s))) {
            el.click();
            n++;
          }
        }
        return n;
      })
      .catch(() => 0);
    if (!clicked) break;
    await sleep(600);
  }
  // Move the mouse to the corner to clear hover effects. No click.
  await page.mouse.move(WIDTH - 5, HEIGHT - 5).catch(() => {});
}

// Scroll horizontally until the wanted list is clearly visible.
async function scrollToList(page, opt) {
  return page
    .evaluate(
      ({ name, position }) => {
        const norm = (s) => (s || '').replace(/\s+/g, ' ').trim().toLowerCase();
        const target = norm(name);
        const candidates = [
          ...document.querySelectorAll('[data-testid="list-name"], [data-testid="list-header"] h2, [data-testid="list"] h2, h2'),
        ];
        const heading = candidates.find((el) => norm(el.textContent).startsWith(target));
        if (!heading) return { found: false };
        const list = heading.closest('[data-testid="list-wrapper"], [data-testid="list"], li') || heading;

        // Find the nearest horizontally scrollable ancestor.
        let scroller = list.parentElement;
        while (scroller && scroller !== document.body) {
          const st = getComputedStyle(scroller);
          if (scroller.scrollWidth > scroller.clientWidth + 2 && /(auto|scroll)/.test(st.overflowX)) break;
          scroller = scroller.parentElement;
        }
        const isPage = !scroller || scroller === document.body;
        if (isPage) scroller = document.scrollingElement;

        const sr = scroller.getBoundingClientRect();
        const lr = list.getBoundingClientRect();
        const viewLeft = isPage ? 0 : sr.left;
        const viewWidth = isPage ? window.innerWidth : sr.width;
        const wanted = position === 'left' ? 24 : Math.max(24, (viewWidth - lr.width) / 2);
        scroller.scrollLeft = Math.max(0, scroller.scrollLeft + (lr.left - viewLeft) - wanted);
        return { found: true, text: heading.textContent.trim() };
      },
      { name: opt.list, position: opt.position },
    )
    .catch(() => ({ found: false }));
}

// Board video: CDP screencast (JPEG frames straight from Chromium at 1920x1080)
// -> fed to ffmpeg on a fixed 30 fps clock -> H.264 MP4. When nothing moves
// on the page the last frame is repeated, so the video stays in real time
// and in sync with the screen recording.
async function boardScreencast(page, opt) {
  const cdp = await page.context().newCDPSession(page);
  let lastFrame = null;
  let framesFromBrowser = 0;
  cdp.on('Page.screencastFrame', (ev) => {
    lastFrame = Buffer.from(ev.data, 'base64');
    framesFromBrowser++;
    cdp.send('Page.screencastFrameAck', { sessionId: ev.sessionId }).catch(() => {});
  });
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {});
  await cdp.send('Page.startScreencast', {
    format: 'jpeg', quality: 95, maxWidth: WIDTH, maxHeight: HEIGHT, everyNthFrame: 1,
  });

  for (let i = 0; i < 100 && !lastFrame; i++) await sleep(50);
  if (!lastFrame) lastFrame = await page.screenshot({ type: 'jpeg', quality: 95 });

  let ffmpeg = null;
  let timer = null;
  let log = () => '';
  let written = 0;

  return {
    start(file) {
      const args = [
        '-hide_banner', '-loglevel', 'error',
        '-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', String(FPS), '-i', 'pipe:0',
        '-vf', SCALE,
        ...h264Output('medium', 18, file),
      ];
      ffmpeg = spawn(opt.ffmpeg, args, { stdio: ['pipe', 'ignore', 'pipe'] });
      log = logBuffer(ffmpeg);
      ffmpeg.stdin.on('error', () => {});
      const t0 = process.hrtime.bigint();
      written = 0;
      const tick = () => {
        const secs = Number(process.hrtime.bigint() - t0) / 1e9;
        const due = Math.floor(secs * FPS) + 1;
        // Catch up if the timer fired late -> length stays real-time accurate.
        while (written < due) {
          ffmpeg.stdin.write(lastFrame);
          written++;
        }
      };
      tick();
      timer = setInterval(tick, 1000 / FPS / 2);
    },
    async stop() {
      if (timer) clearInterval(timer);
      await cdp.send('Page.stopScreencast').catch(() => {});
      if (!ffmpeg) return;
      ffmpeg.stdin.end();
      const code = await waitForExit(ffmpeg, 'Board video', 120000);
      if (code !== 0) console.warn(`  Board ffmpeg exited with code ${code}:\n    ${log()}`);
    },
    stats: () => ({ framesFromBrowser, framesInVideo: written }),
  };
}

// ---------------------------------------------------------------- Verification

function checkVideo(ffmpeg, file) {
  if (!fs.existsSync(file)) return { ok: false, text: 'MISSING' };
  const size = fs.statSync(file).size;
  const r = spawnSync(ffprobePath(ffmpeg), [
    '-v', 'error', '-select_streams', 'v:0',
    '-show_entries', 'stream=codec_name,width,height,pix_fmt,r_frame_rate:format=duration',
    '-of', 'json', file,
  ], { encoding: 'utf8' });
  if (r.error || r.status !== 0) {
    return { ok: size > 0, text: `present (${(size / 1e6).toFixed(1)} MB), ffprobe not available` };
  }
  const j = JSON.parse(r.stdout);
  const s = (j.streams || [])[0] || {};
  const duration = Number(j.format && j.format.duration);
  const [a, b] = String(s.r_frame_rate || '0/1').split('/').map(Number);
  const fps = b ? a / b : 0;
  const ok = s.width === WIDTH && s.height === HEIGHT && s.codec_name === 'h264' && s.pix_fmt === 'yuv420p' && duration > 0;
  return {
    ok,
    text: `${duration.toFixed(2)} s, ${s.width}x${s.height}, ${fps.toFixed(2)} fps, ${s.codec_name}/${s.pix_fmt}, ${(size / 1e6).toFixed(1)} MB`,
  };
}

// ---------------------------------------------------------------- Main flow

async function main() {
  const opt = parseArgs(process.argv.slice(2));
  console.log('\n=== Board recorder ===\n');

  console.log(`  ${checkFfmpeg(opt.ffmpeg)}`);
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });

  console.log('  Opening the board ...');
  const { context, page } = await openBoard(opt);
  let closed = false;
  const cleanup = async () => {
    if (closed) return;
    closed = true;
    await context.close().catch(() => {});
  };

  try {
    const board = await waitForBoard(page, opt);
    await sleep(1500); // let cards and images finish loading
    await closePopups(page);
    const scroll = await scrollToList(page, opt);
    if (scroll.found) console.log(`  Scrolled list "${scroll.text}" into view.`);
    else if (board) console.warn(`  List "${opt.list}" not found - please scroll to it yourself in the window.`);
    await sleep(500);
    await closePopups(page);

    const boardRec = await boardScreencast(page, opt);

    const stamp = timestamp();
    const boardFile = path.join(OUTPUT_DIR, `board_${stamp}.mp4`);
    const screenFile = path.join(OUTPUT_DIR, `screen_${stamp}.mp4`);

    if (opt.duration) {
      console.log(`\n  Test run: recording starts now and runs for ${opt.duration} s.`);
    } else {
      console.log('\n  Tip: If a popup is still showing in the board window, close it yourself.');
      console.log('       Do not minimize the board window (covering it is fine).');
      await waitForEnter('\n  >>> Ready, press Enter to start <<< ');
    }

    // Start both recordings as close together as possible.
    const screen = startScreen(opt, screenFile);
    boardRec.start(boardFile);
    const startedAt = Date.now();
    console.log('\n  ● RECORDING (board + whole screen)');

    let screenDied = false;
    const screenExit = new Promise((r) => screen.proc.on('exit', () => { screenDied = true; r(); }));
    const stopSignal = opt.duration ? sleep(opt.duration * 1000) : waitForEnter('    Press Enter to stop ... ');
    await Promise.race([stopSignal, screenExit]);
    if (screenDied) console.warn(`\n  The screen recording stopped unexpectedly:\n    ${screen.log()}`);

    const length = ((Date.now() - startedAt) / 1000).toFixed(1);
    console.log(`\n  ■ Stopped after ${length} s. Saving videos ...`);
    await Promise.all([screen.stop(), boardRec.stop()]);
    const st = boardRec.stats();
    await cleanup();

    console.log('\n=== Check ===');
    let allOk = true;
    for (const [name, file] of [['Board ', boardFile], ['Screen', screenFile]]) {
      const c = checkVideo(opt.ffmpeg, file);
      allOk = allOk && c.ok;
      console.log(`  ${c.ok ? 'OK   ' : 'ERROR'} ${name}: ${path.relative(process.cwd(), file)}`);
      console.log(`        ${c.text}`);
    }
    console.log(`  (Board: ${st.framesFromBrowser} new frames from the browser, ${st.framesInVideo} frames in the video)`);
    console.log(allOk ? '\n  Done. Both videos are in the "recordings" folder.\n' : '\n  Warning: something is not right (see above).\n');
    process.exitCode = allOk ? 0 : 1;
  } finally {
    await cleanup();
    rl.close();
  }
}

process.on('SIGINT', () => {
  console.log('\n  Cancelled (Ctrl+C).');
  process.exit(130);
});

main().catch((e) => {
  console.error('\nUnexpected error:', e && e.stack ? e.stack : e);
  process.exit(1);
});
