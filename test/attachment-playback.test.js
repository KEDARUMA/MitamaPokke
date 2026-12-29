import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

test("プレビューの操作を入力と再生状態に応じて表示・非表示にする", async () => {
  const elements = new Map();
  const document = new EventTarget();
  const window = new EventTarget();
  let now = 0;
  let timer;

  class Element extends EventTarget {
    dataset = {};
    querySelector(selector) {
      if (!elements.has(selector)) elements.set(selector, new Element());
      return elements.get(selector);
    }
    querySelectorAll() { return []; }
    contains(element) { return [...elements.values()].includes(element); }
    setAttribute(name, value) { this[name] = value; }
    closest() { return null; }
    focus() { document.activeElement = this; }
  }

  function advance(ms) {
    now += ms;
    if (timer && timer.at <= now) timer.callback();
  }

  const source = await readFile(new URL("../src/web/attachment-playback.js", import.meta.url), "utf8");
  const setup = runInNewContext(source.replace("export function", "function") + "\nsetupAttachmentPlayback", {
    document,
    window,
    setTimeout(callback, delay) { timer = { callback, at: now + delay }; },
    clearTimeout() { timer = null; },
  });
  const dialog = new Element();
  const { showNavigation, attachMedia } = setup(dialog);
  dialog.open = true;
  const stage = dialog.querySelector(".attachment-preview-stage");
  const seek = dialog.querySelector(".attachment-playback-seek");
  const media = Object.assign(new Element(), {
    paused: true, ended: false, duration: 60, currentTime: 0, volume: 1, playbackRate: 1,
    async play() {
      this.paused = false;
      this.dispatchEvent(new Event("play"));
    },
    pause() {
      this.paused = true;
      this.dispatchEvent(new Event("pause"));
    },
  });
  // コンテンツ面の各入力を、ダイアログで受けたイベントとして再現する。
  function click(pointerType) {
    const event = new Event("click");
    Object.defineProperties(event, {
      target: { value: stage }, detail: { value: 1 }, pointerType: { value: pointerType },
    });
    dialog.dispatchEvent(event);
  }

  const controller = new AbortController();
  document.activeElement = seek;
  showNavigation();
  attachMedia(media, "video", controller.signal);
  assert.equal(media.paused, false);
  advance(2999);
  assert.equal(dialog.dataset.playbackNavigationHidden, undefined);
  advance(1);
  assert.equal(dialog.dataset.playbackNavigationHidden, "true");
  assert.equal(document.activeElement, stage);

  dialog.dispatchEvent(new Event("pointerdown"));
  dialog.dispatchEvent(new Event("keydown"));
  assert.equal(dialog.dataset.playbackNavigationHidden, "true");

  click("touch");
  assert.equal(dialog.dataset.playbackNavigationHidden, undefined);
  assert.equal(media.paused, false);
  click("touch");
  assert.equal(media.paused, true);
  advance(3000);
  assert.equal(dialog.dataset.playbackNavigationHidden, "true");

  click("touch");
  assert.equal(dialog.dataset.playbackNavigationHidden, undefined);
  assert.equal(media.paused, true);
  click("touch");
  assert.equal(media.paused, false);
  advance(3000);
  assert.equal(dialog.dataset.playbackNavigationHidden, "true");

  click("mouse");
  assert.equal(media.paused, true);
  assert.equal(dialog.dataset.playbackNavigationHidden, undefined);
  advance(3000);
  assert.equal(dialog.dataset.playbackNavigationHidden, "true");
  click("mouse");
  assert.equal(media.paused, false);

  controller.abort();
  showNavigation();
  assert.equal(dialog.querySelector(".attachment-playback-bar").hidden, true);
  advance(2999);
  assert.equal(dialog.dataset.playbackNavigationHidden, undefined);
  advance(1);
  assert.equal(dialog.dataset.playbackNavigationHidden, "true");

  const movement = new Event("pointermove");
  Object.defineProperty(movement, "pointerType", { value: "mouse" });
  window.dispatchEvent(movement);
  assert.equal(dialog.dataset.playbackNavigationHidden, undefined);
  dialog.open = false;
  dialog.dispatchEvent(new Event("close"));
  advance(3000);
  assert.equal(dialog.dataset.playbackNavigationHidden, undefined);
});
