import type { FFmpeg } from '@ffmpeg/ffmpeg';
import type { Converter, Options, Progress } from '../types';
import { ConvertError } from '../types';
import { baseName, fmt } from '../formats';

const VIDEO_IN = ['mp4', 'webm', 'mov', 'mkv', 'avi', 'wmv', 'flv', 'mpeg', '3gp', 'ogv'];
const AUDIO_IN = ['mp3', 'wav', 'ogg', 'opus', 'flac', 'm4a', 'aac', 'wma', 'aiff', 'amr'];
const VIDEO_OUT = ['mp4', 'webm', 'mov', 'mkv', 'avi', 'gif'];
const AUDIO_OUT = ['mp3', 'wav', 'ogg', 'opus', 'flac', 'm4a', 'aac'];

let ffmpegPromise: Promise<FFmpeg> | null = null;
let logTail: string[] = [];
let currentProgress: ((p: number) => void) | null = null;

/** Called with (loadedBytes, totalBytes) while the engine downloads. */
export let onEngineDownload: ((loaded: number, total: number) => void) | null = null;
export const setEngineDownloadListener = (fn: typeof onEngineDownload) => (onEngineDownload = fn);

async function fetchToBlobUrl(url: string, mime: string, report?: (loaded: number, total: number) => void): Promise<string> {
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new ConvertError(`Failed to load ${url}`);
  const total = Number(res.headers.get('content-length')) || 0;
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    loaded += value.length;
    report?.(loaded, total);
  }
  return URL.createObjectURL(new Blob(parts as BlobPart[], { type: mime }));
}

export function loadFFmpeg(): Promise<FFmpeg> {
  if (!ffmpegPromise) {
    ffmpegPromise = (async () => {
      const [{ FFmpeg }, coreUrl, wasmUrl] = await Promise.all([
        import('@ffmpeg/ffmpeg'),
        import('@ffmpeg/core?url').then((m) => m.default),
        import('@ffmpeg/core/wasm?url').then((m) => m.default),
      ]);
      const ff = new FFmpeg();
      ff.on('log', ({ message }) => {
        logTail.push(message);
        if (logTail.length > 40) logTail.shift();
      });
      ff.on('progress', ({ progress }) => {
        if (currentProgress && progress >= 0 && progress <= 1) currentProgress(progress);
      });
      const coreURL = await fetchToBlobUrl(new URL(coreUrl, location.href).href, 'text/javascript');
      const wasmURL = await fetchToBlobUrl(new URL(wasmUrl, location.href).href, 'application/wasm', (l, t) => onEngineDownload?.(l, t));
      await ff.load({ coreURL, wasmURL });
      return ff;
    })().catch((e) => {
      ffmpegPromise = null;
      throw e;
    });
  }
  return ffmpegPromise;
}

/** Accepts seconds ("75", "75.5") or clock time ("1:15", "00:01:15.5"). */
export function parseTime(s: string): number | null {
  const t = s.trim();
  if (!t) return null;
  if (!/^\d+(:\d{1,2}){0,2}(\.\d+)?$/.test(t)) return NaN;
  return t.split(':').reduce((acc, part) => acc * 60 + Number(part), 0);
}

function scaleFilter(o: Options, evenDims: boolean): string | null {
  const even = (expr: string) => (evenDims ? `trunc(${expr}/2)*2` : `trunc(${expr})`);
  if (o.resizeMode === 'percent' && o.percent > 0 && o.percent !== 100) {
    const p = o.percent / 100;
    return `scale=${even(`iw*${p}`)}:${even(`ih*${p}`)}`;
  }
  if (o.resizeMode === 'dims' && (o.width || o.height)) {
    const auto = evenDims ? -2 : -1;
    const w = o.width ? (evenDims ? Math.round(o.width / 2) * 2 : o.width) : auto;
    const h = o.height ? (evenDims ? Math.round(o.height / 2) * 2 : o.height) : auto;
    return `scale=${w}:${h}`;
  }
  return evenDims ? 'scale=trunc(iw/2)*2:trunc(ih/2)*2' : null;
}

const CRF = {
  x264: { high: 20, medium: 25, low: 31 },
  vpx: { high: 12, medium: 24, low: 36 },
  mpeg4: { high: 3, medium: 6, low: 11 },
};

function buildArgs(input: string, output: string, to: string, o: Options, hasVideoInput: boolean): string[] {
  const args: string[] = [];
  const start = parseTime(o.trimStart);
  const end = parseTime(o.trimEnd);
  if (Number.isNaN(start) || Number.isNaN(end)) throw new ConvertError('Invalid trim time. Use seconds (e.g. 75) or mm:ss / hh:mm:ss.');
  if (start !== null && end !== null && end <= start) throw new ConvertError('Trim end must be after trim start.');
  if (start) args.push('-ss', String(start));
  if (end !== null) args.push('-to', String(end));
  args.push('-i', input);

  const ab = `${o.audioBitrate}k`;
  const isAudioOut = AUDIO_OUT.includes(to);

  if (isAudioOut) {
    args.push('-vn', '-map_metadata', '0');
    switch (to) {
      case 'mp3': args.push('-c:a', 'libmp3lame', '-b:a', ab); break;
      case 'wav': args.push('-c:a', 'pcm_s16le'); break;
      case 'ogg': args.push('-c:a', 'libvorbis', '-b:a', ab); break;
      case 'opus': args.push('-c:a', 'libopus', '-b:a', ab); break;
      case 'flac': args.push('-c:a', 'flac'); break;
      case 'm4a': args.push('-c:a', 'aac', '-b:a', ab); break;
      case 'aac': args.push('-c:a', 'aac', '-b:a', ab, '-f', 'adts'); break;
    }
  } else if (to === 'gif') {
    const fps = 12;
    let scale = scaleFilter(o, false);
    if (!scale) scale = "scale='min(480,iw)':-1";
    args.push(
      '-vf',
      `fps=${fps},${scale}:flags=lanczos,split[s0][s1];[s0]palettegen=stats_mode=diff[p];[s1][p]paletteuse=dither=bayer:bayer_scale=4`,
      '-loop', '0', '-an',
    );
  } else {
    if (!hasVideoInput) throw new ConvertError('Input has no video stream.');
    const q = o.videoQuality;
    switch (to) {
      case 'mp4':
      case 'mov':
      case 'mkv':
        args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', String(CRF.x264[q]), '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', ab);
        if (to !== 'mkv') args.push('-movflags', '+faststart');
        break;
      case 'webm':
        args.push('-c:v', 'libvpx', '-pix_fmt', 'yuv420p', '-deadline', 'realtime', '-cpu-used', '8', '-crf', String(CRF.vpx[q]), '-b:v', '8M', '-c:a', 'libopus', '-b:a', ab);
        break;
      case 'avi':
        args.push('-c:v', 'mpeg4', '-q:v', String(CRF.mpeg4[q]), '-c:a', 'libmp3lame', '-b:a', ab);
        break;
    }
    const scale = scaleFilter(o, to !== 'avi' && to !== 'webm');
    if (scale) args.push('-vf', scale);
  }
  args.push('-y', output);
  return args;
}

export const mediaConverter: Converter = {
  targets(from) {
    if (VIDEO_IN.includes(from)) return [...VIDEO_OUT, ...AUDIO_OUT];
    if (from === 'gif') return ['mp4', 'webm'];
    if (AUDIO_IN.includes(from)) return AUDIO_OUT;
    return [];
  },
  async convert(file, from, to, o, progress: Progress) {
    progress(0, 'engine');
    const ff = await loadFFmpeg();
    const ext = fmt(from).ext.includes(file.name.split('.').pop()!.toLowerCase()) ? file.name.split('.').pop()!.toLowerCase() : fmt(from).ext[0];
    const input = `in.${ext}`;
    const output = `out.${to}`;
    logTail = [];
    await ff.writeFile(input, new Uint8Array(await file.arrayBuffer()));
    currentProgress = (p) => progress(p);
    try {
      progress(0.01);
      const code = await ff.exec(buildArgs(input, output, to, o, from === 'gif' || VIDEO_IN.includes(from)));
      if (code !== 0) {
        const msg = logTail.filter((l) => /error|invalid|not|unsupported|failed/i.test(l)).slice(-3).join(' · ');
        throw new ConvertError(msg || `ffmpeg exited with code ${code}`);
      }
      const data = (await ff.readFile(output)) as Uint8Array;
      if (!data.length) throw new ConvertError('Conversion produced an empty file.');
      return [{ name: `${baseName(file.name)}.${to}`, blob: new Blob([data as BlobPart], { type: fmt(to).mime }) }];
    } finally {
      currentProgress = null;
      await ff.deleteFile(input).catch(() => {});
      await ff.deleteFile(output).catch(() => {});
    }
  },
};
