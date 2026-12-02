import { bootstrap, bootstrapBackground } from "./src/core/bootstrap.ts";
import { setAppAddress } from "./src/server/api-client/send.ts";
import { createMainWindow, forceProcessExit } from "./src/desktop/window.ts";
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

const server = Deno.serve(
  opts,
  async (req) => {
    // Frameless close workaround: never win.close() — HTTP /quit → Deno.exit(0).
    const { pathname } = new URL(req.url);
    if (pathname === "/quit" && (req.method === "GET" || req.method === "POST")) {
      forceProcessExit(20);
      return new Response("Closing...", { headers: { "content-type": "text/plain" } });
    }

    return (await handleChatReviewRequest(req)) ??
      (await handleDocStudioRequest(req)) ??
      (await handleTerminalRequest(req)) ??
      (await handleBackupRequest(req)) ??
      await handleCoreRequest(req);
  },
);

// Guard SSRF (LOCAL-7AD9D7): API aplikasi sendiri selalu diblok sebagai target.
if (server.addr.transport === "tcp") {
  setAppAddress({ hostname: server.addr.hostname, port: server.addr.port });
}
bootstrapBackground();
bootstrapBackground();

console.log(`Lullaby listening on 127.0.0.1:${opts.port ?? "(auto)"}`);
