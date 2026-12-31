import { t } from "./messages.js";
// 音声と動画で、再生・シーク・音量・速度の操作を共有する。
export function setupAttachmentPlayback(dialog) {
  const controls = dialog.querySelector(".attachment-playback");
  const bar = dialog.querySelector(".attachment-playback-bar");
  const speedControl = dialog.querySelector(".attachment-playback-speed-control");
  const frame = dialog.querySelector(".attachment-preview-frame");
  const stage = dialog.querySelector(".attachment-preview-stage");
  const view = dialog.querySelector(".attachment-preview-content");
  const play = controls.querySelector(".attachment-playback-toggle");
  const elapsed = bar.querySelector(".attachment-playback-time");
  const remaining = bar.querySelector(".attachment-playback-remaining");
  const seek = bar.querySelector(".attachment-playback-seek");
  const skipButtons = controls.querySelectorAll("[data-skip-seconds]");
  const mute = bar.querySelector(".attachment-playback-mute");
  const volume = bar.querySelector(".attachment-playback-volume");
  const speed = speedControl.querySelector("select");
  const fullscreen = bar.querySelector(".attachment-playback-fullscreen");
  // プレビューの操作とファイル名を隠すまでの時間。
  const idleDelay = 3000;
  let media;
  let hideTimer;
  let pointerType;

  // 文書本文のフォーカスは残し、消えるボタンからは表示面へ移す。
  function hideNavigationWhenIdle() {
    if (!dialog.open) return;
    const active = document.activeElement;
    if (dialog.contains(active) && !active.closest(".attachment-preview-document")) {
      stage.focus({ preventScroll: true });
    }
    dialog.dataset.playbackNavigationHidden = "true";
  }

  // 形式と再生状態にかかわらず、同じ間隔で表示を切り替える。
  function showNavigation() {
    clearTimeout(hideTimer);
    delete dialog.dataset.playbackNavigationHidden;
    hideTimer = setTimeout(hideNavigationWhenIdle, idleDelay);
  }

  // タップが生成する互換マウスイベントや、指の移動では表示を戻さない。
  window.addEventListener("pointermove", (event) => {
    if (dialog.open && event.pointerType === "mouse") showNavigation();
  }, { capture: true, passive: true });
  dialog.addEventListener("pointerdown", (event) => {
    pointerType = event.pointerType;
  });
  dialog.addEventListener("pointercancel", () => {
    pointerType = undefined;
  });
  dialog.addEventListener("click", (event) => {
    const input = event.pointerType || pointerType;
    pointerType = undefined;
    if (!event.detail) return;
    const hidden = dialog.dataset.playbackNavigationHidden === "true";
    showNavigation();
    if (input === "touch" && hidden) return;
    if (frame.contains(event.target) && !event.target.closest("button, a, select, input")) togglePlayback();
  });
  dialog.addEventListener("close", () => {
    if (dialog.open) return;
    clearTimeout(hideTimer);
    delete dialog.dataset.playbackNavigationHidden;
    pointerType = undefined;
  });

  // 時間は動画と音声で同じ形式にする。
  function timeLabel(seconds) {
    if (!Number.isFinite(seconds)) return "–:––";
    const minutes = Math.floor(seconds / 60);
    return minutes + ":" + String(Math.floor(seconds % 60)).padStart(2, "0");
  }

  function updateTime() {
    const { duration, currentTime } = media;
    const seekable = Number.isFinite(duration) && duration > 0;
    elapsed.textContent = timeLabel(currentTime);
    remaining.textContent = seekable ? "−" + timeLabel(Math.max(0, duration - currentTime)) : "–:––";
    seek.disabled = !seekable;
    for (const button of skipButtons) button.disabled = !seekable;
    seek.max = seekable ? String(duration) : "1";
    seek.value = seekable ? String(currentTime) : "0";
    seek.setAttribute("aria-valuetext", timeLabel(currentTime));
  }

  function updatePlayback() {
    const paused = media.paused || media.ended;
    const name = paused ? t("再生") : t("一時停止");
    play.dataset.paused = String(paused);
    play.setAttribute("aria-label", name);
    play.title = name;
  }

  function updateVolume() {
    const muted = media.muted || media.volume === 0;
    const name = muted ? t("ミュート解除") : t("ミュート");
    mute.dataset.muted = String(muted);
    mute.setAttribute("aria-label", name);
    mute.title = name;
    volume.value = media.muted ? "0" : String(media.volume);
  }

  // 自動再生がブロックされた場合は、再生ボタンから操作できる状態を保つ。
  function start(element) {
    void element.play().catch(() => {
      if (element === media) updatePlayback();
    });
  }
  // 再生ボタンとコンテンツ面で再生・一時停止を切り替える。
  function togglePlayback() {
    if (!media) return;
    if (media.paused || media.ended) start(media);
    else media.pause();
  }
  play.addEventListener("click", togglePlayback);
  seek.addEventListener("input", () => {
    if (media && !seek.disabled) media.currentTime = Number(seek.value);
  });
  // 前後に移動するときはファイルの先頭と末尾を越えないようにする。
  for (const button of skipButtons) {
    button.addEventListener("click", () => {
      if (!media || button.disabled) return;
      media.currentTime = Math.max(0, Math.min(media.duration, media.currentTime + Number(button.dataset.skipSeconds)));
    });
  }
  mute.addEventListener("click", () => {
    if (!media) return;
    media.muted = !media.muted && media.volume !== 0;
    if (media.volume === 0) media.volume = 1;
  });
  volume.addEventListener("input", () => {
    if (!media) return;
    media.volume = Number(volume.value);
    media.muted = false;
  });
  speed.addEventListener("change", () => {
    if (media) media.playbackRate = Number(speed.value);
  });
  fullscreen.addEventListener("click", () => {
    if (!media) return;
    if (document.fullscreenElement === view) void document.exitFullscreen().catch(() => {});
    else if (document.fullscreenEnabled) void view.requestFullscreen().catch(() => {});
    else media.webkitEnterFullscreen?.();
  });

  // 音声・動画の操作だけをファイルの読み替え時に付け外しする。
  function attachMedia(element, kind, signal) {
    signal.addEventListener("abort", () => {
      controls.hidden = bar.hidden = speedControl.hidden = true;
      media = null;
    }, { once: true });
    media = element;
    controls.hidden = bar.hidden = speedControl.hidden = false;
    fullscreen.hidden = kind !== "video" || (!document.fullscreenEnabled && !media.webkitEnterFullscreen);
    speed.value = String(media.playbackRate);
    for (const event of ["loadedmetadata", "durationchange", "timeupdate", "emptied"]) {
      media.addEventListener(event, updateTime, { signal });
    }
    for (const event of ["play", "pause", "ended"]) media.addEventListener(event, updatePlayback, { signal });
    media.addEventListener("volumechange", updateVolume, { signal });
    updateTime();
    updatePlayback();
    updateVolume();
    start(element);
  }

  return { showNavigation, attachMedia };
}
