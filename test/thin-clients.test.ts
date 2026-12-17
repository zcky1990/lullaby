import { equal, ok } from "node:assert/strict";
import {
  focusRegisteredThinClients,
  liveThinClientPids,
  registerThinClient,
  requestThinClientShow,
  resetThinClientsForTest,
  thinClientShowSeq,
  unregisterThinClient,
} from "../src/core/thin-clients.ts";

Deno.test("thin clients: register, prune mati, dan show seq", () => {
  resetThinClientsForTest();
  equal(registerThinClient(0), false);
  equal(registerThinClient(-1), false);
  ok(registerThinClient(11));
  ok(registerThinClient(22));
  const alive = (pid: number) => pid === 11;
  equal(liveThinClientPids(alive).join(","), "11");
  equal(focusRegisteredThinClients(alive), true);
  equal(thinClientShowSeq(), 1);
  unregisterThinClient(11);
  equal(focusRegisteredThinClients(alive), false);
  equal(requestThinClientShow(), 2);
  resetThinClientsForTest();
});
