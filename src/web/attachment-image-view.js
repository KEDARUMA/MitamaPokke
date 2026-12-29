// 画像ごとに倍率・表示位置・操作中のポインターを管理する。
export function setupAttachmentImageView(stage, image, signal) {
  const pointers = new Map();
  // 初期の収まりを基準にした最小・最大倍率。
  const minScale = 0.25;
  const maxScale = 8;
  let scale = 1;
  let x = 0;
  let y = 0;

  image.draggable = false;
  stage.classList.add("attachment-image-view");

  // 画像が表示領域から外れきらないように移動範囲を制限する。
  function render({ width, height }) {
    const fit = Math.min(width / image.naturalWidth, height / image.naturalHeight);
    const limitX = Math.max(width, image.naturalWidth * fit * scale - width) / 2;
    const limitY = Math.max(height, image.naturalHeight * fit * scale - height) / 2;
    x = Math.max(-limitX, Math.min(limitX, x));
    y = Math.max(-limitY, Math.min(limitY, y));
    image.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
  }

  // 指の中点またはカーソル直下の画像位置を基準に拡大・縮小する。
  function zoom(factor, from, to, bounds) {
    const nextScale = Math.max(minScale, Math.min(maxScale, scale * factor));
    const ratio = nextScale / scale;
    const centerX = bounds.left + bounds.width / 2;
    const centerY = bounds.top + bounds.height / 2;
    x = to.clientX - centerX - (from.clientX - centerX - x) * ratio;
    y = to.clientY - centerY - (from.clientY - centerY - y) * ratio;
    scale = nextScale;
    render(bounds);
  }

  // 2本の指の中点と間隔をクライアント座標で求める。
  function pinch(first, second) {
    return {
      clientX: (first.clientX + second.clientX) / 2,
      clientY: (first.clientY + second.clientY) / 2,
      distance: Math.hypot(first.clientX - second.clientX, first.clientY - second.clientY),
    };
  }

  stage.addEventListener("wheel", (event) => {
    if (!image.naturalWidth || event.deltaY === 0) return;
    event.preventDefault();
    const bounds = stage.getBoundingClientRect();
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? bounds.height : 1;
    zoom(Math.exp(-event.deltaY * unit * 0.002), event, event, bounds);
  }, { passive: false, signal });

  stage.addEventListener("pointerdown", (event) => {
    if (!image.naturalWidth || event.button !== 0 || pointers.size === 2) return;
    const [first] = pointers.values();
    if (first && (first.pointerType !== "touch" || event.pointerType !== "touch")) return;
    stage.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, event);
    stage.classList.add("attachment-image-dragging");
  }, { signal });

  stage.addEventListener("pointermove", (event) => {
    const previous = pointers.get(event.pointerId);
    if (!previous) return;
    pointers.set(event.pointerId, event);
    const bounds = stage.getBoundingClientRect();
    if (pointers.size === 2) {
      const other = [...pointers.values()].find((pointer) => pointer.pointerId !== event.pointerId);
      const from = pinch(previous, other);
      const to = pinch(event, other);
      zoom(from.distance > 0 ? to.distance / from.distance : 1, from, to, bounds);
    } else {
      x += event.clientX - previous.clientX;
      y += event.clientY - previous.clientY;
      render(bounds);
    }
  }, { signal });

  for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
    stage.addEventListener(type, (event) => {
      pointers.delete(event.pointerId);
      if (!pointers.size) stage.classList.remove("attachment-image-dragging");
    }, { signal });
  }

  signal.addEventListener("abort", () => {
    for (const id of pointers.keys()) {
      if (stage.hasPointerCapture(id)) stage.releasePointerCapture(id);
    }
    stage.classList.remove("attachment-image-view", "attachment-image-dragging");
  }, { once: true });
}
