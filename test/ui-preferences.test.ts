import { equal } from "node:assert/strict";
import { UiPreferencesInput } from "../src/config/schema.ts";

const ICON_STYLES = ["outline", "rounded", "toon", "pixel", "neon"] as const;

Deno.test("ui preferences: payload lama tanpa iconStyle tetap valid", () => {
  const parsed = UiPreferencesInput.safeParse({ theme: "dark", iconSize: "md" });
  equal(parsed.success, true);
  if (parsed.success) equal(parsed.data.iconStyle, undefined);
});

Deno.test("ui preferences: iconStyle diterima untuk semua gaya", () => {
  for (const style of ICON_STYLES) {
    const parsed = UiPreferencesInput.safeParse({ iconStyle: style });
    equal(parsed.success, true);
    if (parsed.success) equal(parsed.data.iconStyle, style);
  }
});

Deno.test("ui preferences: iconStyle tak dikenal ditolak", () => {
  equal(UiPreferencesInput.safeParse({ iconStyle: "comic" }).success, false);
});

Deno.test("ui preferences: field asing tetap ditolak (strict)", () => {
  equal(UiPreferencesInput.safeParse({ iconStyle: "toon", iconFoo: "x" }).success, false);
});

Deno.test("ui preferences: iconStyle bisa digabung dengan preferensi lain", () => {
  const parsed = UiPreferencesInput.safeParse({
    theme: "system",
    colorTheme: "lullaby",
    iconSize: "lg",
    iconWeight: "bold",
    iconStyle: "toon",
    language: "id",
  });
  equal(parsed.success, true);
  if (parsed.success) {
    equal(parsed.data.iconStyle, "toon");
    equal(parsed.data.iconWeight, "bold");
  }
});
