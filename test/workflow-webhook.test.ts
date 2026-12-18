import { equal, ok, throws } from "node:assert/strict";
import { parseWorkflow } from "../src/server/workflow/parse.ts";
import {
  authenticateWebhookRequest,
  checkWebhookRateLimit,
  generateWebhookSecret,
  resetWebhookNonces,
  resetWebhookRateLimits,
  webhookPayloadParams,
  webhookSignature,
} from "../src/server/workflow/webhook.ts";
import {
  renameTemplateYaml,
  slugifyWorkflowName,
  uniqueWorkflowName,
  WORKFLOW_TEMPLATES,
} from "../web/src/lib/workflow-templates.ts";

Deno.test("parseWorkflow accepts trigger: webhook, defaults to manual, rejects others", () => {
  const manual = parseWorkflow("name: plain\nsteps:\n  - id: a\n    run: echo a\n", "plain");
  equal(manual.trigger, "manual");

  const hook = parseWorkflow(
    `name: hook
trigger: webhook
params:
  - name: PR_NUMBER
steps:
  - id: a
    run: echo "\${params.PR_NUMBER}"
`,
    "hook",
  );
  equal(hook.trigger, "webhook");

  throws(() =>
    parseWorkflow(
      "name: bad\ntrigger: cron\nsteps:\n  - id: a\n    run: echo a\n",
      "bad",
    )
  );
});

Deno.test("webhook token auth: valid token accepted, missing/invalid rejected", async () => {
  const secret = generateWebhookSecret();
  equal(secret.startsWith("lw_"), true);
  ok(secret.length > 20);

  const accepted = await authenticateWebhookRequest({
    secret,
    body: "{}",
    credentials: { token: secret, signature: null, timestamp: null, nonce: null },
    namespace: "proj:slug",
  });
  equal(accepted.ok, true);
  if (accepted.ok) equal(accepted.mode, "token");

  const missing = await authenticateWebhookRequest({
    secret,
    body: "{}",
    credentials: { token: null, signature: null, timestamp: null, nonce: null },
    namespace: "proj:slug",
  });
  equal(missing.ok, false);
  if (!missing.ok) equal(missing.error, "missing_token");

  const invalid = await authenticateWebhookRequest({
    secret,
    body: "{}",
    credentials: { token: "lw_bukan-token-ini", signature: null, timestamp: null, nonce: null },
    namespace: "proj:slug",
  });
  equal(invalid.ok, false);
  if (!invalid.ok) equal(invalid.error, "invalid_token");
});

Deno.test("webhook signature: HMAC valid, stale timestamp & replayed nonce rejected", async () => {
  resetWebhookNonces();
  const secret = generateWebhookSecret();
  const body = JSON.stringify({ PR_NUMBER: 7 });
  const now = Date.now();
  const timestamp = String(Math.floor(now / 1000));
  const nonce = "nonce-1";
  const signature = `sha256=${await webhookSignature(secret, timestamp, nonce, body)}`;

  const accepted = await authenticateWebhookRequest({
    secret,
    body,
    namespace: "proj:slug",
    now,
    credentials: { token: secret, signature, timestamp, nonce },
  });
  equal(accepted.ok, true);
  if (accepted.ok) equal(accepted.mode, "token+signature");

  // Replay persis (body + timestamp + nonce sama) harus ditolak.
  const replayed = await authenticateWebhookRequest({
    secret,
    body,
    namespace: "proj:slug",
    now,
    credentials: { token: secret, signature, timestamp, nonce },
  });
  equal(replayed.ok, false);
  if (!replayed.ok) equal(replayed.error, "replayed");

  // Timestamp di luar toleransi 5 menit ditolak walau HMAC cocok.
  const staleTimestamp = String(Math.floor((now - 30 * 60_000) / 1000));
  const staleNonce = "nonce-2";
  const staleHex = await webhookSignature(secret, staleTimestamp, staleNonce, body);
  const staleSignature = `sha256=${staleHex}`;
  const stale = await authenticateWebhookRequest({
    secret,
    body,
    namespace: "proj:slug",
    now,
    credentials: {
      token: secret,
      signature: staleSignature,
      timestamp: staleTimestamp,
      nonce: staleNonce,
    },
  });
  equal(stale.ok, false);
  if (!stale.ok) equal(stale.error, "stale_timestamp");

  // Body diubah → HMAC tidak cocok.
  const tampered = await authenticateWebhookRequest({
    secret,
    body: JSON.stringify({ PR_NUMBER: 8 }),
    namespace: "proj:slug",
    now,
    credentials: { token: secret, signature, timestamp, nonce: "nonce-3" },
  });
  equal(tampered.ok, false);
  if (!tampered.ok) equal(tampered.error, "invalid_signature");

  // Signature tanpa timestamp/nonce ditolak.
  const incomplete = await authenticateWebhookRequest({
    secret,
    body,
    namespace: "proj:slug",
    now,
    credentials: { token: secret, signature, timestamp: null, nonce: null },
  });
  equal(incomplete.ok, false);
  if (!incomplete.ok) equal(incomplete.error, "missing_signature_headers");
});

Deno.test("webhook rate limit blocks bursts and recovers after the window", () => {
  resetWebhookRateLimits();
  const now = 1_000_000;
  let allowed = 0;
  for (let index = 0; index < 5; index++) {
    if (checkWebhookRateLimit("proj:slug", now, 3, 60_000).allowed) allowed++;
  }
  equal(allowed, 3);

  const blocked = checkWebhookRateLimit("proj:slug", now, 3, 60_000);
  equal(blocked.allowed, false);
  equal(blocked.retryAfterSec, 60);

  equal(checkWebhookRateLimit("proj:other", now, 3, 60_000).allowed, true);
  equal(checkWebhookRateLimit("proj:slug", now + 61_000, 3, 60_000).allowed, true);
});

Deno.test("webhookPayloadParams forwards declared params only", () => {
  const definition = parseWorkflow(
    `name: hook
params:
  - name: PR_NUMBER
  - name: PAYLOAD
steps:
  - id: a
    run: echo "\${params.PR_NUMBER}"
`,
    "hook",
  );
  const payload = { PR_NUMBER: 12, SECRET_TOKEN: "jangan-diteruskan" };
  const body = JSON.stringify(payload);
  const params = webhookPayloadParams(definition, payload, body);
  equal(params.PR_NUMBER, "12");
  equal(params.SECRET_TOKEN, undefined);
  equal(params.PAYLOAD, body);
});

Deno.test("workflow template gallery templates are valid YAML definitions", () => {
  equal(WORKFLOW_TEMPLATES.length, 5);
  equal(new Set(WORKFLOW_TEMPLATES.map((template) => template.id)).size, 5);
  for (const template of WORKFLOW_TEMPLATES) {
    const definition = parseWorkflow(template.yaml, template.id);
    equal(definition.name, slugifyWorkflowName(template.name));
    ok(definition.steps.length > 0, `template ${template.id} harus punya minimal satu step`);
  }
  const prGate = WORKFLOW_TEMPLATES.find((template) => template.id === "pr-quality-gate")!;
  const definition = parseWorkflow(prGate.yaml, prGate.id);
  equal(definition.trigger, "webhook");
  equal(definition.params.some((param) => param.name === "PR_NUMBER"), true);

  const renamed = renameTemplateYaml(prGate.yaml, "PR Quality Gate 2");
  equal(parseWorkflow(renamed, "pr-quality-gate-2").name, "pr-quality-gate-2");
});

Deno.test("uniqueWorkflowName avoids slug collisions in the gallery", () => {
  equal(slugifyWorkflowName("PR Quality Gate"), "pr-quality-gate");
  equal(uniqueWorkflowName("PR Quality Gate", []), "PR Quality Gate");
  equal(uniqueWorkflowName("PR Quality Gate", ["pr-quality-gate"]), "PR Quality Gate 2");
  equal(
    uniqueWorkflowName("PR Quality Gate", ["pr-quality-gate", "pr-quality-gate-2"]),
    "PR Quality Gate 3",
  );
});
