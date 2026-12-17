import { equal, ok } from "node:assert/strict";
import { buildTrayChatGroups } from "../src/server/tray-chats.ts";
import {
  onTrayChatSnapshotChange,
  refreshTrayChatSnapshot,
  setTrayChatLoader,
  setTrayChatSnapshotForTest,
  trayChatSnapshot,
  type TrayProjectGroup,
} from "../src/server/chat/tray-snapshot.ts";

Deno.test("tray chats: project + sesi dikelompokkan dengan status aktif", () => {
  const groups = buildTrayChatGroups(
    [{ id: "p1", name: "Alpha" }, { id: "p2", name: "Beta" }],
    new Map([
      ["p1", [{ id: "s1", title: "Fix bug" }, { id: "s2", title: "Riset" }]],
      ["p2", [{ id: "s3", title: "Deploy" }]],
    ]),
    new Set(["s2"]),
  );
  equal(groups.length, 2);
  equal(groups[0].name, "Alpha");
  equal(groups[0].chats[0].active, false);
  equal(groups[0].chats[1].active, true);
  equal(groups[1].chats[0].sessionId, "s3");
});

Deno.test("tray chats: project tanpa sesi tetap muncul dengan daftar kosong", () => {
  const groups = buildTrayChatGroups([{ id: "p1", name: "Alpha" }], new Map(), new Set());
  equal(groups[0].chats.length, 0);
});

Deno.test("tray chats: snapshot memberi tahu listener hanya saat isi berubah", async () => {
  setTrayChatLoader(null);
  let calls = 0;
  const off = onTrayChatSnapshotChange(() => {
    calls += 1;
  });
  setTrayChatSnapshotForTest([{ projectId: "p1", name: "Alpha", chats: [] }]);
  equal(calls, 1);
  equal(trayChatSnapshot().length, 1);

  let current: TrayProjectGroup[] = [{ projectId: "p1", name: "Alpha", chats: [] }];
  setTrayChatLoader(() => Promise.resolve(current));
  await refreshTrayChatSnapshot();
  equal(calls, 1, "snapshot sama tidak memicu listener");

  current = [{
    projectId: "p1",
    name: "Alpha",
    chats: [{ sessionId: "s1", title: "A", active: true }],
  }];
  await refreshTrayChatSnapshot();
  equal(calls, 2, "status aktif berubah memicu listener");
  ok(trayChatSnapshot()[0].chats[0].active);
  off();
  setTrayChatLoader(null);
});
