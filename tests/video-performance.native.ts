// COUCH_PERF_MEDIA=/absolute/1080p60.mp4 bun tests/video-performance.native.ts .artifacts/video [--modes=playback,controls,live] [--fps=60] [--quality=1080p] [--seconds=10] [--rounds=3] [--assert-fps=55]
// Use a real display to qualify hardware. xvfb-run measures software playback and capture only.
// --screen requires a controlled 1920×1080 test display; otherwise require the generated-video window. Experimental --codec=h264, --hint=motion, --bitrate=8000000, --jitter=50 and --bare are benchmark-only.
// --diagnostics adds bounded frame/stage probes; compare without it. --bitrate-at-offer applies the diagnostic bitrate before initial negotiation.
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { cpus, release } from "node:os";
import { basename, extname, join, resolve, sep } from "node:path";
import { build, mergeConfig } from "vite";
import electron from "electron";
import config from "../vite.config";

const directory = resolve(process.argv[2] ?? ".artifacts/video"),
  outDir = join(directory, "dist");
if (existsSync(join(directory, "result.json")))
  throw new Error("Choose a fresh evidence directory; previous runs must be retained");
const argument = (name: string, fallback: number) =>
  Number(process.argv.find((value) => value.startsWith(`--${name}=`))?.split("=")[1] ?? fallback);
const seconds = argument("seconds", 10),
  warmup = argument("warmup", 3),
  rounds = argument("rounds", 3),
  assertFps = argument("assert-fps", 0);
const maxDropped = argument("max-dropped", assertFps ? 1 : 100);
const frameRate = argument("fps", 60);
if (![30, 60, 120].includes(frameRate)) throw new Error("Choose --fps=30, 60 or 120");
const quality = process.argv.find((value) => value.startsWith("--quality="))?.slice(10) ?? "1080p";
if (!["720p", "1080p", "original"].includes(quality)) throw new Error("Unknown capture quality");
const codec = process.argv.find((value) => value.startsWith("--codec="))?.slice(8);
const hint = process.argv.find((value) => value.startsWith("--hint="))?.slice(7);
const bitrate = argument("bitrate", 0);
const jitter = argument("jitter", 0);
const sound = process.argv.includes("--sound");
const encoderFps = argument("encoder-fps", 0),
  audioJitter = argument("audio-jitter", 0);
const receivers = argument("receivers", 1),
  bandwidth = argument("bandwidth", 0);
if (![1, 2].includes(receivers)) throw new Error("Choose --receivers=1 or 2");
const diagnostics = process.argv.includes("--diagnostics"),
  bitrateAtOffer = process.argv.includes("--bitrate-at-offer");
const modes = (
  process.argv.find((value) => value.startsWith("--modes="))?.slice(8) ?? "playback,controls,live"
).split(",");
if (modes.some((mode) => !["playback", "controls", "live"].includes(mode)))
  throw new Error("Unknown video mode");
const media = process.env.COUCH_PERF_MEDIA;
if (!media) throw new Error("Set COUCH_PERF_MEDIA to a local video fixture");
const mediaFile = `/benchmark${extname(media)}`;
mkdirSync(directory, { recursive: true });
const entry = resolve(`src/client/__video-performance-${process.pid}.html`);
const fixtureArguments = `${JSON.stringify(mediaFile)}, ${frameRate}, ${JSON.stringify(quality)}, ${JSON.stringify(codec)}, ${JSON.stringify(hint)}, ${bitrate}, ${jitter}, ${diagnostics}, ${bitrateAtOffer}, ${sound}, ${encoderFps}, ${audioJitter}`;
const sourceHashes = Object.fromEntries(
  [
    "src/client/session/live.ts",
    "src/client/session/live-video.ts",
    "src/client/session/live-video-pacer.ts",
    "src/client/session/live-video-pacer-worker.ts",
    "tests/video-performance.browser.ts",
    "tests/video-performance.native.ts",
  ].map((path) => [path, createHash("sha256").update(readFileSync(path)).digest("hex")]),
);
writeFileSync(
  entry,
  `<!doctype html><html lang="en" class="dark"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="fixture"></div><script type="module">import './index.css'; window.nativePresentation = ${process.argv.includes("--native-presentation")}; window.probeFrames = ${process.argv.includes("--frames")}; import { prepareVideo } from '../../tests/video-performance.browser'; window.prepareVideo = mode => prepareVideo(mode, ${fixtureArguments}, ${receivers}); window.prepareVideoReceiver = bridge => prepareVideo('live', ${fixtureArguments}, 1, bridge);</script></body></html>`,
);
try {
  await build(
    mergeConfig(config({ command: "build", mode: "production" }), {
      build: { outDir, rollupOptions: { input: entry } },
      logLevel: "error",
    }),
  );
} finally {
  rmSync(entry);
}
copyFileSync(media, join(outDir, mediaFile));
writeFileSync(
  join(outDir, "source.html"),
  `<!doctype html><title>Couch benchmark source</title><style>html,body{margin:0;background:black}video{width:100vw;height:100vh;object-fit:fill}</style><video src="${mediaFile}" muted autoplay loop></video>${sound ? `<script>const audio = new AudioContext(), oscillator = audio.createOscillator(), gain = audio.createGain(); oscillator.frequency.value = 997; gain.gain.value = .2; oscillator.connect(gain).connect(audio.destination); oscillator.start();</script>` : ""}${
    diagnostics
      ? `<script>
const video = document.querySelector('video'), timings = [], dimensions = new Set();
let sampling = false, before, preWarmup;
const health = () => { const q = video.getVideoPlaybackQuality(); return { time: performance.now(), width: video.videoWidth, height: video.videoHeight, totalFrames: q.totalVideoFrames, droppedFrames: q.droppedVideoFrames }; };
const frame = (now, m) => { dimensions.add(m.width + 'x' + m.height); if (sampling && timings.length < 4096) timings.push({ now, presentationTime: m.presentationTime, expectedDisplayTime: m.expectedDisplayTime, mediaTime: m.mediaTime, presentedFrames: m.presentedFrames, width: m.width, height: m.height }); video.requestVideoFrameCallback(frame); };
video.requestVideoFrameCallback(frame);
window.sourceProbe = { prepare() { preWarmup = health(); }, begin() { before = health(); sampling = true; }, finish() { sampling = false; return { preWarmup, before, after: health(), timings, dimensions: [...dimensions], timingTruncated: timings.length === 4096 }; } };
</script>`
      : ""
  }`,
);
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  async fetch(request) {
    const path = resolve(outDir, "." + decodeURIComponent(new URL(request.url).pathname));
    if (!path.startsWith(outDir + sep)) return new Response(null, { status: 404 });
    const file = Bun.file(path);
    return (await file.exists()) ? new Response(file) : new Response(null, { status: 404 });
  },
});
const origin = `http://127.0.0.1:${server.port}`;
const probe = join(directory, "probe.cjs");
writeFileSync(
  probe,
  `
const { app, BrowserWindow, contentTracing, desktopCapturer, screen } = require('electron');
const { writeFileSync } = require('node:fs');
app.setPath('userData', ${JSON.stringify(join(directory, "data"))});
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.whenReady().then(async () => {
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const window = new BrowserWindow({ width: 1280, height: 800, show: true, alwaysOnTop: ${process.argv.includes("--foreground")}, webPreferences: { backgroundThrottling: false } });
  window.webContents.on('console-message', event => { if (event.level === 'error') console.error(event.message); });
  window.webContents.session.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (request, done) => {
    done(new URL(request.url).origin === ${JSON.stringify(origin)} ? {} : request.resourceType === 'image' ? { redirectURL: ${JSON.stringify(origin)} + '/icons/pwa-512.png' } : { cancel: true });
  });
  const evaluate = script => window.webContents.executeJavaScript(script, true);
  const result = { revision: ${JSON.stringify(process.env.COUCH_PERF_REVISION ?? Bun.spawnSync(["git", "rev-parse", "HEAD"]).stdout.toString().trim())}, sourceHashes: ${JSON.stringify(sourceHashes)}, versions: process.versions,
    hardware: ${JSON.stringify({ cpu: cpus()[0]?.model, logicalCores: cpus().length, os: release(), platform: process.platform })},
    display: screen.getPrimaryDisplay(), media: ${JSON.stringify(media)}, requestedFps: ${frameRate}, quality: ${JSON.stringify(quality)}, codec: ${JSON.stringify(codec)}, hint: ${JSON.stringify(hint)}, bitrate: ${bitrate}, jitter: ${jitter}, encoderFps: ${encoderFps}, audioJitter: ${audioJitter}, receivers: ${receivers}, bandwidth: ${bandwidth}, diagnostics: ${diagnostics}, bitrateAtOffer: ${bitrateAtOffer}, sound: ${sound}, bare: ${process.argv.includes("--bare")}, seconds: ${seconds}, warmup: ${warmup}, rounds: ${rounds}, samples: [], mediaProperties: {} };
  writeFileSync(${JSON.stringify(join(directory, "owned-pids.json"))}, JSON.stringify({ main: process.pid }));
  let source, code = 0;
  try {
    await window.loadURL(${JSON.stringify(origin + "/" + basename(entry))});
    window.webContents.debugger.attach('1.3');
    window.webContents.debugger.on('message', (_event, method, params) => {
      if (method === 'Media.playerPropertiesChanged') {
        const properties = result.mediaProperties[params.playerId] ??= {};
        for (const property of params.properties) properties[property.name] = property.value;
      }
    });
    await window.webContents.debugger.sendCommand('Media.enable');
    if (${bandwidth}) result.networkRules = await window.webContents.debugger.sendCommand('Network.emulateNetworkConditionsByRule', { offline: false,
      matchedNetworkConditions: [
        { urlPattern: ${JSON.stringify(origin + "/*")}, latency: 0, downloadThroughput: -1, uploadThroughput: -1 },
        { urlPattern: '', latency: 0, downloadThroughput: ${bandwidth} / 8, uploadThroughput: ${bandwidth} / 8 },
      ] });
    for (let round = 0; round < ${rounds}; round++) {
      const modes = ${JSON.stringify(modes)};
      if (round % 2) modes.reverse();
      for (const mode of modes) {
        console.log('Preparing ' + mode);
        if (mode === 'live') {
          // Window bounds are DIPs; retain a 1920×1080 physical source on Retina displays.
          const display = screen.getPrimaryDisplay(), scale = display.scaleFactor;
          const bounds = { x: display.bounds.x, y: display.bounds.y, width: Math.round(1920 / scale), height: Math.round(1080 / scale) };
          if (${process.argv.includes("--screen")} && (Math.round(display.bounds.width * scale) !== 1920 || Math.round(display.bounds.height * scale) !== 1080)) throw new Error('--screen requires a controlled 1920×1080 primary display');
          source = new BrowserWindow({ ...bounds, frame: false, show: true, webPreferences: { backgroundThrottling: false } });
          // Windows clamps initial bounds to the work area; reapply the fixture size.
          if (process.platform === 'win32') source.setBounds(bounds);
          await source.loadURL(${JSON.stringify(origin + "/source.html")});
          const sources = await desktopCapturer.getSources({ types: ${JSON.stringify(process.argv.includes("--screen") ? ["screen"] : ["window", "screen"])}, thumbnailSize: { width: 0, height: 0 } });
          const selected = sources.find(item => ${process.argv.includes("--screen") ? "item.display_id === String(display.id)" : "item.id === source.getMediaSourceId()"});
          if (!selected) throw new Error('Requested benchmark capture source was not found');
          result.captureSource = { id: selected.id, name: selected.name, displayId: selected.display_id, displayBounds: display.bounds, scaleFactor: scale, window: selected.id === source.getMediaSourceId(), bounds: source.getBounds(), contentBounds: source.getContentBounds(), visible: source.isVisible(), minimized: source.isMinimized() };
          window.webContents.session.setDisplayMediaRequestHandler((_request, callback) => callback({ video: selected, ...${sound} ? { audio: "loopback" } : {} }));
        }
        await window.loadURL(${JSON.stringify(origin + "/" + basename(entry))});
        window.focus();
        await evaluate('window.prepareVideo(' + JSON.stringify(mode) + ').then(fixture => { window.fixture = fixture; })');
        if (${process.argv.includes("--trace")}) await contentTracing.startRecording({ included_categories: ['media', 'webrtc', 'disabled-by-default-webrtc', 'cc', 'viz'], recording_mode: 'record-until-full', trace_buffer_size_in_kb: 32768 });
        if (${diagnostics} && source) await source.webContents.executeJavaScript('window.sourceProbe.prepare()');
        if (${process.argv.includes("--bare")}) await evaluate("(() => { const parent = document.createElement('div'); parent.style.cssText = 'position:fixed;inset:0;background:black'; document.body.append(parent); parent.append(document.querySelector('.player-video video')); document.getElementById('fixture').style.display = 'none'; })()");
        await wait(${warmup} * 1000);
        const timeline = mode === 'controls' ? await evaluate("(() => { document.querySelector('[data-player-surface]').dispatchEvent(new MouseEvent('mousemove', { bubbles: true })); const box = document.querySelector('[data-player-band] [data-slot=seek-bar]').getBoundingClientRect(); return { x: box.x, y: box.y + box.height / 2, width: box.width }; })()") : null;
        if (${diagnostics} && source) await source.webContents.executeJavaScript('window.sourceProbe.begin()');
        await evaluate('window.fixture.begin()');
        let before = new Map(app.getAppMetrics().map(item => [item.pid, item.cpu.cumulativeCPUUsage])), at = performance.now();
        const cpu = [];
        for (let second = 0; second < ${seconds}; second++) {
          if (mode === 'controls') {
            // Native pointer events exercise the actual wake/hover/preview path while decoding.
            for (let step = 0; step < 60; step++) {
              window.webContents.sendInputEvent({ type: 'mouseMove', x: Math.round(timeline.x + timeline.width * (.05 + .9 * ((second * 60 + step) % 240) / 240)), y: Math.round(timeline.y) });
              await wait(1000 / 60);
            }
          } else await wait(1000);
          const now = performance.now(), metrics = app.getAppMetrics();
          cpu.push(metrics.map(item => ({ type: item.type, name: item.name, pid: item.pid, percent: before.has(item.pid) ? (item.cpu.cumulativeCPUUsage - before.get(item.pid)) * 100000 / (now - at) : null })));
          before = new Map(metrics.map(item => [item.pid, item.cpu.cumulativeCPUUsage])); at = now;
          if (${diagnostics}) await evaluate('window.fixture.sample()');
        }
        const sample = { round, receiverWindow: { visible: window.isVisible(), focused: window.isFocused(), alwaysOnTop: window.isAlwaysOnTop() }, receiverPid: window.webContents.getOSProcessId(), sourcePid: source?.webContents.getOSProcessId(), ...await evaluate('window.fixture.finish()'), cpu };
        if (${process.argv.includes("--trace")}) sample.trace = await contentTracing.stopRecording(${JSON.stringify(directory)} + '/trace-' + round + '-' + mode + '.pftrace');
        if (${diagnostics} && source) sample.sourceCadence = await source.webContents.executeJavaScript('window.sourceProbe.finish()');
        const expected = mode === 'live' && ${JSON.stringify(quality)} === '720p' ? [1280, 720] : [1920, 1080];
        sample.expectedDimensions = expected;
        const dimensionPairs = [[sample.before.width, sample.before.height], [sample.after.width, sample.after.height],
          ...[...sample.beforeStats, ...sample.afterStats, ...(sample.stages ?? []).flatMap(stage => stage.stats)].filter(stat => stat.kind === 'video' && ['inbound-rtp', 'outbound-rtp', 'media-source'].includes(stat.type)).map(stat => [stat.frameWidth ?? stat.width, stat.frameHeight ?? stat.height])];
        sample.invalidDimensions = dimensionPairs.some(pair => pair[0] !== expected[0] || pair[1] !== expected[1]) || (sample.dimensions ?? []).some(value => value !== expected.join('x'));
        if (sample.invalidDimensions) sample.dimensionError = 'Benchmark fixture mismatch: captured, encoded and decoded picture must remain ' + expected.join('x') + '. This sample cannot qualify playback at that size.';
        result.samples.push(sample);
        console.log(JSON.stringify({ round, mode, videoFps: sample.videoFps, uiFps: sample.uiFps, frameMs: sample.frameMs, droppedPercent: sample.droppedPercent,
          cpuPercent: cpu.reduce((sum, items) => sum + items.reduce((sum, item) => sum + (item.percent ?? 0), 0), 0) / cpu.length, capture: sample.after.capture, dimensionError: sample.dimensionError, errors: sample.errors }));
        const qualifyPacing = value => {
          if (!value.pacing?.length) return;
          const decoded = value.afterStats.filter(stat => stat.kind === 'video' && stat.type === 'inbound-rtp').reduce((sum, stat) => sum + stat.framesDecoded - (value.beforeStats.find(before => before.id === stat.id && before.peerIndex === stat.peerIndex)?.framesDecoded ?? 0), 0);
          const received = value.pacing.reduce((sum, pacer) => sum + pacer.received - pacer.before.received, 0);
          const dropped = value.pacing.reduce((sum, pacer) => sum + pacer.dropped - pacer.before.dropped, 0);
          value.processorMissingFrames = Math.max(0, decoded - received);
          value.combinedDroppedPercent = 100 * (value.droppedFrames + dropped + value.processorMissingFrames) / Math.max(1, decoded);
          if (value.combinedDroppedPercent > ${maxDropped}) code = 1;
        };
        qualifyPacing(sample);
        if (sample.invalidDimensions || sample.errors.length || sample.after.error || sample.after.paused || sample.totalFrames <= 0 || sample.droppedPercent > ${maxDropped} || (${assertFps} && sample.videoFps < ${assertFps})) code = 1;
        if (sample.secondary) {
          const other = sample.secondary;
          qualifyPacing(other);
          const pairs = [[other.before.width, other.before.height], [other.after.width, other.after.height],
            ...[...other.beforeStats, ...other.afterStats].filter(stat => stat.kind === 'video' && stat.type === 'inbound-rtp').map(stat => [stat.frameWidth, stat.frameHeight])];
          other.invalidDimensions = pairs.some(pair => pair[0] !== expected[0] || pair[1] !== expected[1]) || (other.dimensions ?? []).some(value => value !== expected.join('x'));
          if (other.invalidDimensions || other.errors.length || other.after.error || other.after.paused || other.totalFrames <= 0 || other.droppedPercent > ${maxDropped} || (${assertFps} && other.videoFps < ${assertFps})) code = 1;
          console.log(JSON.stringify({ round, receiver: 2, videoFps: other.videoFps, presentedFps: other.presentedFps, droppedPercent: other.droppedPercent, invalidDimensions: other.invalidDimensions, errors: other.errors }));
        }
        writeFileSync(${JSON.stringify(join(directory, "result.json"))}, JSON.stringify(result, null, 2));
        if (source) { source.destroy(); source = undefined; }
      }
    }
    result.gpu = app.getGPUFeatureStatus(); result.gpuInfo = await app.getGPUInfo('complete').catch(error => ({ unavailable: String(error) }));
  } catch (error) { result.error = String(error.stack || error); console.error(error); code = 1; }
  writeFileSync(${JSON.stringify(join(directory, "result.json"))}, JSON.stringify(result, null, 2));
  app.exit(code);
});
`,
);
const env = {
  ...process.env,
  COUCH_DATA_DIR: join(directory, "data"),
  COUCH_PORT: String(server.port),
};
delete env.ELECTRON_RUN_AS_NODE;
const child = Bun.spawn([electron, probe], { env, stdout: "inherit", stderr: "inherit" });
writeFileSync(join(directory, "launched-pid"), String(child.pid));
const timeout = setTimeout(
  () => {
    console.error("Video benchmark timed out");
    child.kill();
  },
  60_000 + rounds * modes.length * (warmup + seconds + 20) * 1000,
);
try {
  process.exitCode = await child.exited;
  console.log(`Evidence: ${join(directory, "result.json")}`);
} finally {
  clearTimeout(timeout);
  server.stop(true);
}
