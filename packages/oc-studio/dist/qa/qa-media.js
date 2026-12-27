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
const inputArgs = (absPath) => ["-protocol_whitelist", "file,pipe", "-format_whitelist", FORMATS, "-i", `file:${absPath}`];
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
    return {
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
const formatSpan = ({ start, end, duration }) => `${start}${end ? `-${end}` : ""}${duration ? ` (${duration})` : ""}`;
/** ffmpeg logs a span over one line or several; each `start` opens the next one. */
function detectionSpans(lines) {
    const spans = [];
    for (const [, field, value] of lines.matchAll(SPAN_FIELD)) {
        if (field === "start")
            spans.push({});
        const span = spans.at(-1);
        if (span)
            span[field] = `${Math.max(0, Number(value)).toFixed(2)}s`;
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
        return [warning(asset, code, `${label} detected (${spans.length}x).`, `${spans.slice(0, 5).map(formatSpan).join(", ")}${omitted}`)];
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
    if (kind !== "audio") {
        for (const side of ["width", "height"]) {
            const wanted = expected[side];
            if (wanted !== undefined && file[side] !== wanted)
                block(side, `Expected ${side} ${wanted}, got ${file[side] ?? "unknown"}.`);
        }
    }
    if (kind === "image")
        return found;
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