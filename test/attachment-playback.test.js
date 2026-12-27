import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

test("プレビューのフォーカスやシークの終了通知が残っても、自動非表示を続ける", async () => {
  const elements = new Map();
  const document = new EventTarget();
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
    matches(selector) { return selector === ":focus-visible"; }
    focus() { document.activeElement = this; }
  }

  function advance(ms) {
    now += ms;
    if (timer && timer.at <= now) timer.callback();
  }

  const source = await readFile(new URL("../src/web/attachment-playback.js", import.meta.url), "utf8");
  const setup = runInNewContext(source.replace("export function", "function") + "\nsetupAttachmentPlayback", {
    document,
    window: new EventTarget(),
    performance: { now: () => now },
    setTimeout(callback, delay) { timer = { callback, at: now + delay }; },
    clearTimeout() { timer = null; },
  });
  const dialog = new Element();
  const attach = setup(dialog);
  const stage = dialog.querySelector(".attachment-preview-stage");
  const seek = dialog.querySelector(".attachment-playback-seek");
  const media = Object.assign(new Element(), { paused: false, ended: false, duration: 60, currentTime: 0, volume: 1, playbackRate: 1 });
  const controller = new AbortController();
  document.activeElement = seek;
  attach(media, "video", controller.signal);
  advance(2999);
  assert.equal(dialog.dataset.playbackNavigationHidden, undefined);
  advance(1);
  assert.equal(dialog.dataset.playbackNavigationHidden, "true");
  assert.equal(document.activeElement, stage);

  const press = new Event("pointerdown");
  Object.defineProperties(press, { target: { value: seek }, pointerId: { value: 42 } });
  dialog.dispatchEvent(press);
  assert.equal(dialog.dataset.playbackNavigationHidden, undefined);
  advance(3000);
  assert.equal(dialog.dataset.playbackNavigationHidden, "true");

  dialog.dispatchEvent(new Event("keydown"));
  assert.equal(dialog.dataset.playbackNavigationHidden, undefined);
  media.paused = true;
  media.dispatchEvent(new Event("pause"));
  advance(3000);
  assert.equal(dialog.dataset.playbackNavigationHidden, undefined);

  media.paused = false;
  media.dispatchEvent(new Event("play"));
  advance(3000);
  assert.equal(dialog.dataset.playbackNavigationHidden, "true");
  controller.abort();
  assert.equal(dialog.dataset.playbackNavigationHidden, undefined);
});
