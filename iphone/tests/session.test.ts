import assert from "node:assert/strict";
import test from "node:test";
import {
  isDownload,
  makeSession,
  privateOrigin,
  uploadURL,
} from "../session.ts";
import type { PhoneEvent } from "../../web/src/media/bridge.ts";

const origin = "http://100.115.2.3:8787";
const other = "http://100.115.1.1:8787";
const pick = {
  type: "pick",
  id: "photo-1",
  share: "z6zA1VX59l",
  path: "本地/夏天 #1",
};
const upload = JSON.stringify({ type: "upload", id: pick.id, index: 0 });
const close = JSON.stringify({ type: "close", id: pick.id });
test("restrict the picker to the active personal Tailscale IPv4 site and relative destinations", () => {
  assert.equal(privateOrigin(origin + "/#/files/album"), origin);
  for (const bad of [
    "http://100.63.1.1:8989/",
    "http://100.128.2.3:8787/",
    origin + "@www.example.org",
    origin + "/api/file",
    "http://127.0.0.1:8787/",
    origin + ".test",
    origin + "?x",
    origin + "0",
    "http://100.064.1.2:8787",
  ]) {
    assert.equal(privateOrigin(bad), undefined);
  }
  for (const path of [
    "photos/../../bad",
    "C:\\Documents",
    "/root",
    "x//y",
    "..",
    "/.",
  ]) {
    assert.throws(() => uploadURL(origin, pick.share, path, "cover.jpg"));
  }
  const actual = new URL(uploadURL(origin, pick.share, pick.path, "#3&4.livp"));
  assert.equal(actual.origin, origin);
  assert.equal(actual.pathname, "/api/upload");
  assert.equal(actual.searchParams.get("path"), pick.path);
  assert.equal(actual.searchParams.get("name"), "#3&4.livp");
});

test("download handoff stays on the selected device and requires an explicit file or archive", () => {
  for (const route of [
    "file?path=a&download=1",
    "clip-file?id=ab&download=1",
    "archive?share=ab",
    "bundle?items=a",
  ]) {
    assert.equal(isDownload(origin, origin + "/api/" + route), true);
    assert.equal(isDownload(origin, other + "/api/" + route), false);
  }
  for (const route of [
    "file?path=a",
    "clip-file?download=0",
    "manage/state",
    "iphone.bundle",
    "upload",
    "device?download=1",
  ]) {
    assert.equal(isDownload(origin, origin + "/api/" + route), false);
  }
});

test("one picker selection, no file URLs on the bridge, no replay or cross-device upload", async () => {
  let calls = 0,
    cleanup = 0;
  const events: PhoneEvent[] = [];
  const session = makeSession(
    async () => ({
      items: [
        {
          name: "IMG_5364.livp",
          upload: async (url, _, progress) => {
            ++calls;
            assert.equal(
              url,
              uploadURL(origin, pick.share, pick.path, "IMG_5364.livp"),
            );
            progress(0.4);
            return { size: 437, status: 201, changed: 100 };
          },
        },
      ],
      close: () => cleanup++,
    }),
    (to, event) => {
      assert.equal(to, origin);
      events.push(event);
    },
  );
  await session.receive(origin, JSON.stringify(pick));
  await session.receive(other, upload);
  await session.receive(
    origin,
    JSON.stringify({ type: "upload", id: pick.id, index: 1 }),
  );
  assert.equal(calls, 0);
  await Promise.all([
    session.receive(origin, upload),
    session.receive(origin, upload),
  ]);
  await session.receive(origin, upload);
  await session.receive(other, close);
  assert.equal(cleanup, 0);
  await session.receive(origin, close);
  assert.equal(calls, 1);
  assert.equal(cleanup, 1);
  assert.deepEqual(
    events.map((e) => e.type),
    ["selection", "progress", "result"],
  );
  assert.deepEqual(events[0], {
    type: "selection",
    id: pick.id,
    names: ["IMG_5364.livp"],
  });
});
test("leaving a device aborts a pending upload and drops late replies", async () => {
  let ended = false;
  const events: PhoneEvent[] = [];
  const session = makeSession(
    async () => ({
      items: [
        {
          name: "IMG_5375.jpg",
          upload: (_, signal) =>
            new Promise((_, reject) => {
              signal.addEventListener("abort", () => {
                ended = true;
                reject(new Error("cancelled"));
              });
            }),
        },
      ],
      close: () => {},
    }),
    (_, e) => events.push(e),
  );
  await session.receive(origin, JSON.stringify(pick));
  const writing = session.receive(origin, upload);
  session.stop();
  await writing;
  assert.ok(ended);
  assert.deepEqual(
    events.map((e) => e.type),
    ["selection"],
  );
});
