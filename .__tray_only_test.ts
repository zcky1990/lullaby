const tray = new Deno.Tray();
const icon = await Deno.readFile(new URL("./icons/tray-dark.png", import.meta.url));
console.log("trayId", tray.trayId, "bytes", icon.byteLength, "safe header", icon[25]);
tray.setIcon(icon);
tray.setTooltip("tray-test");
console.log("setIcon returned");
await new Promise((r) => setTimeout(r, 8000));
console.log("survived");
Deno.exit(0);
