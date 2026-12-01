import { bootstrap, bootstrapBackground } from "./src/core/bootstrap.ts";
import { createMainWindow } from "./src/desktop/window.ts";
import { handleBackupRequest } from "./src/server/routes/backup.ts";
import { handleChatReviewRequest } from "./src/server/routes/chat-review.ts";
import { handleDocStudioRequest } from "./src/server/routes/doc-studio.ts";
import { handleTerminalRequest } from "./src/server/routes/terminal.ts";
import { handleRequest as handleCoreRequest } from "./src/server/router.ts";

await bootstrap();

function listenOptions(): Deno.ServeTcpOptions {
  const raw = Deno.env.get("DENO_SERVE_ADDRESS");
  if (raw) {
    const idx = raw.lastIndexOf(":");
    const port = Number(raw.slice(idx + 1));
    if (Number.isFinite(port) && port > 0) {
      return { hostname: "127.0.0.1", port };
    }
  }
  return { hostname: "127.0.0.1" };
}

const opts = listenOptions();
createMainWindow({ title: "Lullaby" });

Deno.serve(
  opts,
  async (req) =>
    (await handleChatReviewRequest(req)) ??
    (await handleDocStudioRequest(req)) ??
    (await handleTerminalRequest(req)) ??
    (await handleBackupRequest(req)) ??
    await handleCoreRequest(req),
);
bootstrapBackground();

console.log(`Lullaby listening on 127.0.0.1:${opts.port ?? "(auto)"}`);
