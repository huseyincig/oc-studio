"use strict";

// Native file-panel viewers for audio and playable video, sharing the Studio
// playback state and players with Preview and Inspect.

var ui = require("@opencode/ui");
var helpers = require("../rpc-helpers.js");
var workspacePath = require("./workspace-path.js");
var previewersMedia = require("../modules/previewers-media.js");
var tr = require("./studio-chrome-helpers.js").safeT;

/** @param {any} host @param {string} kind @param {any} view @param {any} props @returns {any} */
function renderViewer(host, kind, view, props) {
  host.changed.Version();
  var state = host.state;
  var raw = String((props && props.path) || "");
  var directory = String((props && props.directory) || "");
  if (!raw || helpers.isUrlLike(raw) || workspacePath.pathError(raw, [directory, state.workspaceRoot, state.sessionDirectory])) {
    return ui.col({ key: "file-viewer", pad: 12, w: "full", minW: 0, clip: true }, [
      ui.text(tr(host, "fileViewer.invalidPath", "This file is outside the workspace and cannot be played."), { key: "file-viewer-error", size: 12, wrap: true, w: "full", minW: 0 })
    ]);
  }
  // Only Studio's own roots shorten the path; a file from another root keeps its absolute identity.
  var absolute = /^(?:[\\/]|[A-Za-z]:)/.test(raw) || !directory ? raw : directory.replace(/[\\/]+$/, "") + "/" + raw;
  var path = helpers.relativizeWorkspacePath(absolute, [state.workspaceRoot, state.sessionDirectory]);
  var sessionId = String((props && props.sessionId) || state.sessionId || "");
  var name = helpers.baseName(path);
  var asset = { path: path, kind: kind, surface: "fileViewer" };
  var render = kind === "audio" ? previewersMedia.renderAudioPreview : previewersMedia.renderVideoPreview;
  return ui.col({ key: "file-viewer", gap: 8, pad: 12, w: "full", minW: 0, clip: true, scrollY: true }, [
    ui.row({ key: "file-viewer-head", gap: 8, align: "center", w: "full", minW: 0 }, [
      ui.icon(kind === "audio" ? "outline-audio" : "outline-video", { key: "file-viewer-icon", size: 16 }),
      ui.box({ key: "file-viewer-title-box", grow: 1, shrink: true, minW: 0, clip: true }, [
        ui.text(name, { key: "file-viewer-title", size: 13, weight: "semibold", truncate: true, help: path })
      ])
    ]),
    render(asset, host, view, sessionId),
    ui.text(path, { key: "file-viewer-path", size: 12, mono: true, selectable: true, truncate: true, help: path }),
    ui.row({ key: "file-viewer-actions", gap: 6, wrap: true, w: "full", minW: 0 }, [
      ui.button({ key: "file-viewer-open", text: tr(host, "fileViewer.openPreview", "Open in OC-Studio Preview"), icon: "eye", size: "small", variant: "primary",
        onPress: async function () { await host.requestOpen({ sessionId: sessionId, directory: directory || undefined, path: path, mode: "studio" }); } }),
      ui.button({ key: "file-viewer-reveal", text: tr(host, "preview.reveal", "Reveal in Folder"), icon: "folder", size: "small", variant: "ghost",
        onPress: function () { host.revealInExplorer(path); } }),
      ui.button({ key: "file-viewer-local", text: tr(host, "preview.openLocal", "Open in local app"), icon: "monitor", size: "small", variant: "ghost",
        onPress: function () { host.openLocalApp(path); } })
    ])
  ]);
}

/** @param {any} ctx WindowContext @param {any} host studio host */
function registerFileViewers(ctx, host) {
  if (typeof ctx.AddFileViewer !== "function") return;
  [
    { id: "oc-studio-audio", kind: "audio", titleKey: "fileViewer.audioTitle", extensions: ["wav", "mp3", "ogg", "m4a", "flac", "aac", "opus"] },
    { id: "oc-studio-video", kind: "video", titleKey: "fileViewer.videoTitle", extensions: ["mp4", "webm", "mov", "m4v", "mkv", "ogv"] }
  ].forEach(function (viewer) {
    ctx.AddFileViewer({
      id: viewer.id,
      title: host.t(viewer.titleKey),
      extensions: viewer.extensions,
      render: function (/** @type {any} */ view, /** @type {any} */ props) { return renderViewer(host, viewer.kind, view, props); }
    });
  });
}

module.exports = { registerFileViewers: registerFileViewers };
