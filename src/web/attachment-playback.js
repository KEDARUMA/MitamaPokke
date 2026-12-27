// 音声と動画で、再生・シーク・音量・速度の操作を共有する。
export function setupAttachmentPlayback(dialog) {
  const controls = dialog.querySelector(".attachment-playback");
  const bar = dialog.querySelector(".attachment-playback-bar");
  const speedControl = dialog.querySelector(".attachment-playback-speed-control");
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
  // 再生中、操作が途切れてからナビゲーションを隠すまでの時間。
  const idleDelay = 3000;
  let media;
  let hideTimer;
  let hideAt = 0;

  // フォーカスやドラッグの終了通知に依存せず、最後の操作時刻で判定する。
  function hideNavigationWhenIdle() {
    clearTimeout(hideTimer);
    if (!hideAt || !media || media.paused || media.ended) return;
    const remaining = hideAt - performance.now();
    if (remaining > 0) {
      hideTimer = setTimeout(hideNavigationWhenIdle, remaining);
      return;
    }
    if (dialog.contains(document.activeElement)) stage.focus({ preventScroll: true });
    dialog.dataset.playbackNavigationHidden = "true";
  }

  function showNavigation() {
    clearTimeout(hideTimer);
    hideAt = 0;
    delete dialog.dataset.playbackNavigationHidden;
    if (!media || media.paused || media.ended) return;
    hideAt = performance.now() + idleDelay;
    hideTimer = setTimeout(hideNavigationWhenIdle, idleDelay);
  }

  dialog.addEventListener("pointermove", (event) => {
    if (event.pointerType !== "touch") showNavigation();
  });
  for (const event of ["pointerdown", "pointerup", "keydown", "input", "change"]) {
    dialog.addEventListener(event, showNavigation);
  }
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) hideNavigationWhenIdle();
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
    const name = paused ? "再生" : "一時停止";
    play.dataset.paused = String(paused);
    play.setAttribute("aria-label", name);
    play.title = name;
    showNavigation();
  }

  function updateVolume() {
    const muted = media.muted || media.volume === 0;
    const name = muted ? "ミュート解除" : "ミュート";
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
  function togglePlayback() {
    if (!media) return;
    if (media.paused || media.ended) start(media);
    else media.pause();
  }
  play.addEventListener("click", togglePlayback);
  // 操作が隠れていても、コンテンツの中央を押せばその場で再生を切り替える。
  stage.addEventListener("click", (event) => {
    if (!media) return;
    const { left, top, width, height } = stage.getBoundingClientRect();
    if (Math.abs(event.clientX - left - width / 2) <= width / 4
        && Math.abs(event.clientY - top - height / 2) <= height / 4) togglePlayback();
  });
  seek.addEventListener("input", () => {
    if (media && !seek.disabled) media.currentTime = Number(seek.value);
  });
  // 前後に移動するときはファイルの先頭と末尾を越えないようにする。
  for (const button of skipButtons) {
    button.addEventListener("click", () => {
      if (!media || button.disabled) return;
      media.currentTime = Math.max(0, Math.min(media.duration, media.currentTime + Number(button.dataset.skipSeconds)));
      showNavigation();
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

  return (element, kind, signal) => {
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
    signal.addEventListener("abort", () => {
      controls.hidden = bar.hidden = speedControl.hidden = true;
      media = null;
      showNavigation();
    }, { once: true });
    if (kind === "audio") start(element);
  };
}
