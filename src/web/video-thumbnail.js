// 表示範囲に入った動画だけを読み込み、再生せずに一コマを描く。
export function renderVideoThumbnail(target, canvas, loadSource, signal) {
  return new Promise((resolve, reject) => {
    const video = document.createElement("video");
    const controller = new AbortController();
    let timeout;
    let frameTime = 0;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      timeout = setTimeout(() => finish(new Error("動画サムネイルを取得できませんでした。")), 15_000);
      void Promise.resolve().then(() => loadSource(controller.signal)).then((source) => {
        if (!controller.signal.aborted) video.src = source;
      }).catch(finish);
    });

    // 描画後や表示の取り消し時は、動画の取得とデコードを止める。
    function finish(error) {
      if (controller.signal.aborted) return;
      controller.abort();
      clearTimeout(timeout);
      observer.disconnect();
      signal.removeEventListener("abort", abort);
      video.removeAttribute("src");
      video.load();
      if (error) reject(error);
      else resolve();
    }

    const abort = () => finish(signal.reason);
    if (signal.aborted) return abort();
    signal.addEventListener("abort", abort, { once: true });
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    const events = { signal: controller.signal };
    video.addEventListener("loadedmetadata", () => {
      if (Number.isFinite(video.duration) && video.duration > 0.2) {
        frameTime = Math.min(1, video.duration / 4);
        video.currentTime = frameTime;
      }
    }, events);
    const draw = () => {
      if (video.seeking || video.readyState < 2 || video.currentTime + .01 < frameTime) return;
      if (!video.videoWidth || !video.videoHeight) return finish(new Error("動画の画面がありません。"));
      const scale = Math.min(1, 640 / Math.max(video.videoWidth, video.videoHeight));
      canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
      canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
      try {
        canvas.getContext("2d").drawImage(video, 0, 0, canvas.width, canvas.height);
        finish();
      } catch (error) {
        finish(error);
      }
    };
    video.addEventListener("loadeddata", draw, events);
    video.addEventListener("seeked", draw, events);
    video.addEventListener("error", () => finish(new Error("この動画のサムネイルを表示できません。")), events);
    observer.observe(target);
  });
}
