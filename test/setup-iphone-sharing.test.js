import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setupIphoneSharing, verifyIphoneShareOrigin } from "../scripts/setup-iphone-sharing.mjs";

// 同名のWorkerが別アカウントに存在しても、公開URLはアカウントごとの値を使う。
const workerName = "mitamapokke-test";
const alice = { name: workerName, host: workerName + ".alice.workers.dev" };
const bob = { name: workerName, host: workerName + ".bob.workers.dev" };

test("同名のWorkerでも本人のCloudflareアカウントの公開URLを使う", () => {
  for (const state of [alice, bob]) {
    const origin = "https://" + state.host;
    const cfCommand = (args) => {
      assert.deepEqual(args, ["workers", "get", workerName]);
      return { subdomain: { url: origin } };
    };
    assert.equal(verifyIphoneShareOrigin(state, cfCommand), origin);
  }
});

test("別アカウントの保存済みURLでは共有認証の設定と署名に進まない", (t) => {
  const directory = mkdtempSync(join(tmpdir(), "mitamapokke-share-origin-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const commands = [];
  const cfCommand = (args) => {
    commands.push(args);
    return { subdomain: { url: "https://" + bob.host } };
  };

  assert.throws(() => setupIphoneSharing({
    directory, state: alice, ingestToken: "a".repeat(64), cfCommand,
  }), /保存済みの接続先が一致しません/);
  assert.deepEqual(commands, [["workers", "get", workerName]]);
  assert.equal(existsSync(join(directory, "iphone-sharing")), false);
});
