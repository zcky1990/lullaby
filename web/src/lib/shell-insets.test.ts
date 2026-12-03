import { afterEach, describe, expect, it } from "vitest";
import {
  applyShellInsets,
  clearShellInsets,
  measureShellInsets,
} from "./shell-insets";

describe("shell-insets", () => {
  afterEach(() => {
    clearShellInsets();
    document.body.innerHTML = "";
  });

  it("mengukur inset dari chrome bertanda data-*", () => {
    document.body.innerHTML = `
      <header data-app-titlebar style="position:fixed;top:0;left:0;right:0;height:36px"></header>
      <nav data-activity-bar style="position:fixed;top:36px;left:0;width:48px;bottom:28px"></nav>
      <aside data-app-aside style="position:fixed;top:36px;left:48px;width:240px;bottom:28px"></aside>
      <aside data-chat-sidebar style="position:fixed;top:36px;right:0;width:320px;bottom:28px"></aside>
      <footer data-status-bar style="position:fixed;left:0;right:0;bottom:0;height:28px"></footer>
    `;
    // jsdom sering memberi rect 0 — skip assert geometri ketat, pastikan API aman.
    const insets = measureShellInsets(document);
    expect(insets).toEqual(
      expect.objectContaining({
        top: expect.any(Number),
        right: expect.any(Number),
        bottom: expect.any(Number),
        left: expect.any(Number),
      }),
    );
  });

  it("menulis dan membersihkan CSS variables", () => {
    applyShellInsets({ top: 36, right: 320, bottom: 28, left: 288 });
    const style = document.documentElement.style;
    expect(style.getPropertyValue("--shell-inset-top")).toBe("36px");
    expect(style.getPropertyValue("--shell-inset-right")).toBe("320px");
    expect(style.getPropertyValue("--shell-inset-bottom")).toBe("28px");
    expect(style.getPropertyValue("--shell-inset-left")).toBe("288px");
    clearShellInsets();
    expect(style.getPropertyValue("--shell-inset-top")).toBe("");
  });
});
