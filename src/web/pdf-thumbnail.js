// PDFを同じオリジンのWorkerで読み込み、1ページ目だけを描画する。
export async function renderPdfThumbnail(canvas, source, width, signal) {
  const data = await source();
  if (signal.aborted) return;
  const { AnnotationMode, getDocument, GlobalWorkerOptions } = await import("pdfjs-dist/build/pdf.mjs");
  if (signal.aborted) return;
  const assets = new URL("/ui.js?pdf=", location.origin).href;
  GlobalWorkerOptions.workerSrc = assets + "worker";
  const task = getDocument({
    data: new Uint8Array(data),
    cMapUrl: assets + "cmaps/",
    standardFontDataUrl: assets + "standard_fonts/",
    iccUrl: assets + "iccs/",
    wasmUrl: assets + "wasm/",
    disableFontFace: true,
    enableXfa: false,
  });
  let render;
  let destroyed;
  // 閉じた画面や取り外した添付の描画を中断してメモリを解放する。
  const dispose = () => {
    render?.cancel();
    destroyed ??= task.destroy();
    return destroyed;
  };
  const abort = () => { void dispose().catch(() => {}); };
  signal.addEventListener("abort", abort, { once: true });
  try {
    const pdf = await task.promise;
    const page = await pdf.getPage(1);
    if (signal.aborted) return;
    const { width: pageWidth, height: pageHeight } = page.getViewport({ scale: 1 });
    const scale = Math.min(width / pageWidth, 2 * width / pageHeight);
    const viewport = page.getViewport({ scale });
    canvas.width = Math.max(1, Math.ceil(viewport.width));
    canvas.height = Math.max(1, Math.ceil(viewport.height));
    render = page.render({ canvasContext: canvas.getContext("2d"), viewport, annotationMode: AnnotationMode.DISABLE });
    await render.promise;
    render = null;
  } finally {
    signal.removeEventListener("abort", abort);
    await dispose();
  }
}
