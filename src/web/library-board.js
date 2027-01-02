// 並べ替え後のDOM順で、空き位置が最も高い列からカードを詰める。
function packBoard(board) {
  const cards = [...board.children];
  const width = board.clientWidth;
  if (board.dataset.layout !== "cards" || !width || !cards.length) {
    delete board.dataset.packed;
    return;
  }
  const styles = getComputedStyle(board);
  const gap = Number.parseFloat(styles.columnGap);
  const minimum = Number.parseFloat(styles.getPropertyValue("--card-min-width"));
  const columns = Math.max(1, Math.floor((width + gap) / (minimum + gap)));
  const cardWidth = (width - (columns - 1) * gap) / columns;
  board.dataset.packed = "";
  board.style.setProperty("--board-card-width", cardWidth + "px");
  const heights = cards.map((card) => card.getBoundingClientRect().height);
  const bottoms = Array(columns).fill(0);
  cards.forEach((card, index) => {
    const top = Math.min(...bottoms);
    const column = bottoms.indexOf(top);
    card.style.setProperty("--card-top", top + "px");
    card.style.setProperty("--card-left", column * (cardWidth + gap) + "px");
    bottoms[column] += heights[index] + gap;
  });
  board.style.setProperty("--board-height", Math.max(...bottoms) - gap + "px");
}


// 幅とカードの寸法が変わったら、描画フレームごとに一度配置する。
export function observeLibraryBoard(board) {
  let frame;
  const schedule = () => {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = undefined;
      packBoard(board);
    });
  };
  const observer = new ResizeObserver(schedule);
  return {
    update(immediate = false) {
      observer.disconnect();
      observer.observe(board);
      for (const card of board.children) observer.observe(card);
      if (immediate) {
        cancelAnimationFrame(frame);
        frame = undefined;
        packBoard(board);
      } else {
        schedule();
      }
    },
    release() {
      observer.disconnect();
      cancelAnimationFrame(frame);
      frame = undefined;
    },
  };
}
