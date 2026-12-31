const KINDS = {
    mp4: "video", webm: "video", mov: "video", mkv: "video", avi: "video", m4v: "video", mpg: "video", mpeg: "video",
    mp3: "audio", wav: "audio", ogg: "audio", m4a: "audio", flac: "audio", aac: "audio", opus: "audio", aif: "audio", aiff: "audio",
    png: "image", jpg: "image", jpeg: "image", webp: "image", gif: "image", bmp: "image", tif: "image", tiff: "image", avif: "image", apng: "image",
};
export const PLAYLIST_PATTERN = /\.(?:m3u8?|concat|ffconcat|mpd|pls)$/i;
/** Demuxers that read only the named file; playlist demuxers (concat, hls, dash) stay excluded. */
const FORMATS = [
    "mov", "matroska", "avi", "mpeg", "mp3", "wav", "ogg", "flac", "aac", "aiff", "gif", "apng",
    "image2", "png_pipe", "jpeg_pipe", "webp_pipe", "webp_anim", "bmp_pipe", "tiff_pipe",
].join(",");
export const mediaKindOf = (path) => KINDS[path.slice(path.lastIndexOf(".") + 1).toLowerCase()] ?? "other";
export const inputArgs = (absPath) => ["-protocol_whitelist", "file,pipe", "-format_whitelist", FORMATS, "-i", `file:${absPath}`];
export const probeArgs = (absPath) => [
    "-v", "error", "-print_format", "json", "-show_format", "-show_streams", ...inputArgs(absPath),
];
export function decodeArgs(absPath, hasVideo, hasAudio) {
    return [
        // -xerror: without it a corrupted packet is only logged and ffmpeg still exits 0.
        "-hide_banner", "-nostdin", "-nostats", "-xerror", "-v", "info", ...inputArgs(absPath),
        ...(hasVideo ? ["-map", "0:V:0", "-vf", "blackdetect=d=0.5,freezedetect=d=2"] : ["-vn"]),
        ...(hasAudio ? ["-map", "0:a:0", "-af", "silencedetect=d=2"] : ["-an"]),
        "-sn", "-dn", "-f", "null", "-",
    ];
}
/**
 * Decodes without detection filters: one frame is enough for a still, an animation needs all of them.
 * Warning level, because FFmpeg reports unsupported features only as warnings.
 */
export const imageDecodeArgs = (absPath, animated = false) => [
    "-hide_banner", "-nostdin", "-nostats", "-xerror", "-v", "warning", "-err_detect", "explode",
    ...inputArgs(absPath), ...(animated ? [] : ["-frames:v", "1"]), "-sn", "-dn", "-f", "null", "-",
];
/** Formats that can carry transparency; a palette can too, so pal8 is verified by decoding. */
export const ALPHA_PIX_FMT = /^(?:rgba|bgra|argb|abgr|ya(?:8|16)|yuva|gbra|ayuv|vuya|pal8)/i;
/**
 * Logs a bounding box only for frames holding a non-opaque pixel. The mask is binarized so the
 * threshold holds whether or not the gray range is scaled.
 */
export const alphaArgs = (absPath, animated) => [
    "-hide_banner", "-nostdin", "-nostats", "-xerror", "-v", "info", ...inputArgs(absPath),
    ...(animated ? [] : ["-frames:v", "1"]),
    "-map", "0:V:0", "-vf", "format=rgba,alphaextract,lut=c0='if(lt(val,255),255,0)',bbox=min_val=128",
    "-f", "null", "-",
];
export const hasTransparency = (stderr) => /^\[[^\]]*bbox[^\]]*\] .*\bx1:\d+/m.test(stderr.replace(/\r/g, "\n"));
const positive = (value) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
};
const MAX_FPS = 1000;
/** ffprobe gives stills a nominal frame rate, which is not a property of the file. */
const STILL_FORMAT = /(?:^|,)(?:image2|(?:png|jpeg|webp|bmp|tiff)_pipe)(?:,|$)/;
/** `num/den` or a plain decimal; undefined for `0/0` and implausible rates. */
const frameRate = (value) => {
    const parts = /^(\d+(?:\.\d+)?)(?:\/(\d+(?:\.\d+)?))?$/.exec(String(value ?? ""));
    if (!parts)
        return undefined;
    const rate = positive(Number(parts[1]) / Number(parts[2] ?? 1));
    return rate && rate <= MAX_FPS ? positive(Math.round(rate * 100) / 100) : undefined;
};
const CODEC_LABELS = new Map(Object.entries({
    h264: "H.264", hevc: "H.265", h265: "H.265", vp9: "VP9", av1: "AV1", mpeg4: "MPEG-4", prores: "ProRes",
    aac: "AAC", mp3: "MP3", opus: "Opus", flac: "FLAC", vorbis: "Vorbis",
}));
const codecLabel = (value) => {
    const name = typeof value === "string" ? value.toLowerCase() : "";
    if (!name)
        return undefined;
    return CODEC_LABELS.get(name) ?? (name.startsWith("pcm_") ? "PCM" : name.toUpperCase());
};
const CODEC_ALIASES = new Map(Object.entries({
    avc: "h264", avc1: "h264", x264: "h264", libx264: "h264", hevc: "h265", hvc1: "h265", hev1: "h265", x265: "h265",
    libx265: "h265", mp4a: "aac", vp09: "vp9", av01: "av1", jpg: "mjpeg", jpeg: "mjpeg",
}));
const codecKey = (value) => {
    const name = value.toLowerCase().replace(/[^a-z0-9]/g, "");
    return CODEC_ALIASES.get(name) ?? (name.startsWith("pcm") ? "pcm" : name);
};
const probeData = (stdout) => {
    let data;
    try {
        data = JSON.parse(stdout);
    }
    catch {
        data = undefined;
    }
    const streams = Array.isArray(data?.streams) ? data.streams : [];
    const video = streams.find((stream) => stream?.codec_type === "video" && !stream.disposition?.attached_pic);
    return { data, streams, video };
};
const ANIMATED_FORMATS = ["gif", "apng", "webp_anim"];
export function isAnimatedImage(stdout) {
    const { data, video } = probeData(stdout);
    const names = String(data?.format?.format_name ?? "").split(",");
    return names.some((name) => ANIMATED_FORMATS.includes(name)) || Number(video?.nb_frames) > 1;
}
/** Returns undefined when the probe output describes no streams. */
export function parseProbe(stdout) {
    const { data, streams, video } = probeData(stdout);
    if (streams.length === 0)
        return undefined;
    const rotation = video?.side_data_list?.find((entry) => entry?.rotation !== undefined)?.rotation ?? video?.tags?.rotate;
    const turned = Math.abs(Number(rotation) || 0) % 180 === 90;
    const width = positive(turned ? video?.height : video?.width);
    const height = positive(turned ? video?.width : video?.height);
    const durationSec = positive(data.format?.duration);
    const audio = streams.find((stream) => stream?.codec_type === "audio");
    const still = STILL_FORMAT.test(String(data.format?.format_name ?? ""));
    const fps = still ? undefined : frameRate(video?.avg_frame_rate) ?? frameRate(video?.r_frame_rate);
    const codec = codecLabel(video?.codec_name ?? audio?.codec_name);
    const pixFmt = typeof video?.pix_fmt === "string" ? video.pix_fmt : "";
    return {
        ...(pixFmt ? { pixFmt } : {}),
        hasVideo: Boolean(video),
        hasAudio: Boolean(audio),
        ...(width ? { width } : {}),
        ...(height ? { height } : {}),
        ...(durationSec ? { durationSec } : {}),
        ...(fps ? { fps } : {}),
        ...(codec ? { codec } : {}),
    };
}
const finding = (asset, severity, code, message, location) => ({ source: "oc_qa_check", severity, code, message, asset, ...(location ? { location } : {}) });
export const blocker = (asset, code, message) => finding(asset, "blocker", code, message);
export const warning = (asset, code, message, location) => finding(asset, "warning", code, message, location);
// Anchored to the filter's own log prefix so file metadata echoed by ffmpeg cannot match.
const DETECTIONS = [
    { code: "black", label: "Black frames", line: /^\[[^\]]*blackdetect[^\]]*\] black_.*$/gm },
    { code: "freeze", label: "Frozen picture", line: /^\[[^\]]*freezedetect[^\]]*\] lavfi\.freezedetect\.freeze_.*$/gm },
    { code: "silence", label: "Silence", line: /^\[[^\]]*silencedetect[^\]]*\] silence_.*$/gm },
];
const SPAN_FIELD = /(?:black|freeze|silence)_(start|end|duration):\s*(-?[\d.]+)/g;
const seconds = (value) => `${value.toFixed(2)}s`;
const formatSpan = ({ startSec, endSec, durationSec }) => `${seconds(startSec)}${endSec !== undefined ? `-${seconds(endSec)}` : ""}`
    + `${durationSec !== undefined ? ` (${seconds(durationSec)})` : ""}`;
/** ffmpeg logs a span over one line or several; each `start` opens the next one. */
function detectionSpans(lines) {
    const spans = [];
    for (const [, field, value] of lines.matchAll(SPAN_FIELD)) {
        const at = Math.round(Math.max(0, Number(value)) * 1000) / 1000;
        if (field === "start")
            spans.push({ startSec: at });
        else {
            const span = spans.at(-1);
            if (span)
                span[field === "end" ? "endSec" : "durationSec"] = at;
        }
    }
    return spans;
}
export function detectionFindings(asset, stderr) {
    const log = stderr.replace(/\r/g, "\n");
    return DETECTIONS.flatMap(({ code, label, line }) => {
        const spans = detectionSpans((log.match(line) ?? []).join("\n"));
        if (spans.length === 0)
            return [];
        const omitted = spans.length > 5 ? `, +${spans.length - 5} more` : "";
        const location = `${spans.slice(0, 5).map(formatSpan).join(", ")}${omitted}`;
        return [{ ...warning(asset, code, `${label} detected (${spans.length}x).`, location), spans }];
    });
}
/** Missing expected streams and `expect` mismatches. */
export function expectationFindings(file, expected = {}) {
    const { path, kind } = file;
    const found = [];
    const block = (code, message) => void found.push(blocker(path, code, message));
    if (kind === "audio" ? !file.hasAudio : !file.hasVideo) {
        block("missing-stream", `No ${kind === "audio" ? "audio" : "picture"} stream found.`);
    }
    const mismatch = (code, wanted, got) => block(code, `Expected ${code} ${wanted}, got ${got ?? "unknown"}.`);
    const { codec, pixFmt, fps } = expected;
    if (codec !== undefined && codecKey(file.codec ?? "") !== codecKey(codec))
        mismatch("codec", codec, file.codec);
    if (kind !== "audio") {
        for (const side of ["width", "height"]) {
            const wanted = expected[side];
            if (wanted !== undefined && file[side] !== wanted)
                mismatch(side, wanted, file[side]);
        }
        if (pixFmt !== undefined && file.pixFmt?.toLowerCase() !== pixFmt.toLowerCase())
            mismatch("pixFmt", pixFmt, file.pixFmt);
    }
    if (kind === "image")
        return found;
    // The tolerance lets NTSC rates (29.97, 23.976) meet their nominal values.
    if (kind !== "audio" && fps !== undefined
        && !(file.fps !== undefined && Math.abs(file.fps - fps) <= Math.max(0.15, fps * 0.01)))
        mismatch("fps", fps, file.fps);
    const { minDurationSec: min, maxDurationSec: max, audio } = expected;
    const duration = file.durationSec;
    const got = duration === undefined ? "unknown" : `${duration.toFixed(2)} s`;
    if (min !== undefined && !(duration !== undefined && duration >= min))
        block("min-duration", `Expected at least ${min} s, got ${got}.`);
    if (max !== undefined && !(duration !== undefined && duration <= max))
        block("max-duration", `Expected at most ${max} s, got ${got}.`);
    if (audio !== undefined && audio !== Boolean(file.hasAudio)) {
        block("audio", audio ? "Expected an audio stream." : "Expected no audio stream.");
    }
    return found;
}
//# sourceMappingURL=qa-media.js.map