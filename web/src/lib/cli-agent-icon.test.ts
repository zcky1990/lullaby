import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { cliAgentKindFromProvider } from "@/components/cli/CliAgentIcon";

const read = (path: string) =>
  readFileSync(new URL(path, import.meta.url), "utf8");

const ASSET_DIR = join(process.cwd(), "src/assets/cli");

describe("ikon agent CLI", () => {
  it("mengenali provider Cursor dan Antigravity", () => {
    expect(cliAgentKindFromProvider("cursor-cli")).toBe("cursor");
    expect(cliAgentKindFromProvider("cursor")).toBe("cursor");
    expect(cliAgentKindFromProvider("antigravity-cli")).toBe("antigravity");
    expect(cliAgentKindFromProvider("antigravity")).toBe("antigravity");
    expect(cliAgentKindFromProvider("openai")).toBeNull();
    expect(cliAgentKindFromProvider(null)).toBeNull();
  });

  it("menyimpan aset hitam/putih untuk tema terang dan gelap", () => {
    for (
      const name of [
        "cursor-black.png",
        "cursor-white.png",
        "antigravity-black.png",
        "antigravity-white.png",
      ]
    ) {
      expect(existsSync(join(ASSET_DIR, name)), name).toBe(true);
    }
    const icon = read("../components/cli/CliAgentIcon.tsx");
    expect(icon).toContain("cursor-black.png");
    expect(icon).toContain("cursor-white.png");
    expect(icon).toContain("antigravity-black.png");
    expect(icon).toContain("antigravity-white.png");
    expect(icon).toContain("dark:hidden");
    expect(icon).toContain("dark:block");
    expect(icon).toContain('alt=""');
  });

  it("muncul di settings LLM/Roles dan daftar sesi", () => {
    expect(read("../components/LlmProvidersSettings.tsx")).toContain(
      "CliProviderIcon",
    );
    expect(read("../components/llm/LlmCliProviderForm.tsx")).toContain(
      'CliAgentIcon kind="cursor"',
    );
    expect(read("../components/llm/LlmCliProviderForm.tsx")).toContain(
      'CliAgentIcon kind="antigravity"',
    );
    expect(read("../components/RolesSettings.tsx")).toContain(
      "CliProviderIcon",
    );
    expect(read("../components/chat/CliAgentSessionsList.tsx")).toContain(
      "CliAgentIcon",
    );
    expect(read("../components/chat/CliAgentSessionsList.tsx")).toContain(
      "ItemMedia",
    );
    expect(read("../components/chat/ChatSessionsMenu.tsx")).toContain(
      "CliAgentBadge",
    );
    expect(read("../components/ChatSidebar.tsx")).toContain("ChatSessionsMenu");
    expect(read("../components/ChatSidebar.tsx")).toContain("CliAgentBadge");
  });
});
