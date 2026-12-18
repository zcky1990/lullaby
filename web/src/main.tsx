import * as React from "react";
import { createRoot } from "react-dom/client";
import App from "@/App";
import { CommandPalette } from "@/components/CommandPalette";
import { SessionsPanel } from "@/components/SessionsPanel";
import { ThemeProvider } from "@/components/ThemeProvider";
import { WorkflowDialogHost } from "@/components/WorkflowDialogHost";
import { WorkflowParamsPanel } from "@/components/WorkflowParamsPanel";
import { installDefaultCommandHandlers } from "@/lib/command-actions";
import { EventsProvider } from "@/lib/events-provider";
import { I18nProvider } from "@/lib/i18n";
import { installKeybindings, loadKeybindingOverrides } from "@/lib/keybindings";
import { applyLayoutMode, readLayoutMode } from "@/lib/layout-mode";
import { installShellInsetObserver } from "@/lib/shell-insets";
import { initZoom } from "@/lib/zoom";
import "@/index.css";
import "@/focus-layout.css";
// Layer (stacking) shell + bentuk dialog (`fullscreen` / `shell`). Diimpor
// setelah `index.css` supaya `#root { isolation: isolate }` dan aturan
// `[data-fullscreen]` / `[data-shell]` tidak tertimpa tema — lihat `layers.css`.
import "@/layers.css";
// Chrome jendela di tab bar (LOCAL-C7E1A4 rev. 2): menggantikan `titlebar.css`
// yang sudah tidak dipakai (lihat komentar di berkas itu).
import "@/chrome.css";
// Terakhir: aturan scroll menimpa default sehingga gaya scrollbar konsisten di
// semua panel (lihat `web/src/scroll.css`).
import "@/scroll.css";
// Sistem ikon (ukuran/ketebalan/gaya). Diimpor setelah `index.css` supaya
// `stroke-width` gabungan menang atas aturan lama di sana — lihat header
// `web/src/icons.css`.
import "@/icons.css";
// Header tab file/dokumen versi padat. Butuh hook `data-tab-chrome` +
// `data-tab-kind` dari `TabWorkspace`; diimpor paling akhir supaya bisa
// menimpa utilitas Tailwind pada tombol/ikon header (lihat `tab-header.css`).
import "@/tab-header.css";

/**
 * BG-9: `/panel/sessions` adalah popover panel sesi milik tray (bukan shell
 * aplikasi). Server menyajikan `index.html` untuk path tanpa ekstensi
 * (`serveAsset()` SPA fallback), jadi pemilihan komponen dilakukan di sini —
 * `App.tsx` (±78 KB) tidak perlu ikut tahu soal panel.
 *
 * BG-11: `/panel/workflow-params` adalah dialog params workflow untuk jalur
 * menu tray native (window frameless kecil / thin client daemon).
 *
 * BG-11 (in-app dialog): `WorkflowDialogHost` dipasang di dalam
 * `EventsProvider` (shell saja, bukan panel) supaya permintaan dialog workflow
 * dari menu tray native tampil di window yang sudah terbuka — tanpa window atau
 * proses baru.
 */
const PANEL_ROUTE = /^\/panel(\/|$)/;
const WORKFLOW_PARAMS_ROUTE = /^\/panel\/workflow-params\/?$/;

function isPanelRoute(): boolean {
  try {
    return PANEL_ROUTE.test(window.location.pathname);
  } catch {
    return false;
  }
}

function isWorkflowParamsRoute(): boolean {
  try {
    return WORKFLOW_PARAMS_ROUTE.test(window.location.pathname);
  } catch {
    return false;
  }
}

const PANEL = isPanelRoute();
const WORKFLOW_PARAMS = isWorkflowParamsRoute();

/**
 * NEXT-13 (LOCAL-F7E518): seluruh pintasan (termasuk Focus Mode `Cmd/Ctrl+Shift+D`
 * dan zoom) lewat satu registry keybinding. Handler default didaftarkan lebih
 * dulu, lalu listener global dipasang; override pengguna dimuat dari
 * `ui_preferences.keybindings` (cache localStorage sudah dipakai sejak awal).
 */
initZoom();
installDefaultCommandHandlers();
installKeybindings();
void loadKeybindingOverrides();
applyLayoutMode(readLayoutMode());

const container = document.getElementById("root");
if (!container) throw new Error("root element not found");

createRoot(container).render(
  <React.StrictMode>
    <ThemeProvider>
      <I18nProvider>
        {PANEL
          ? (WORKFLOW_PARAMS ? <WorkflowParamsPanel /> : <SessionsPanel />)
          : (
            <EventsProvider>
              <App />
              <CommandPalette />
              <WorkflowDialogHost />
            </EventsProvider>
          )}
      </I18nProvider>
    </ThemeProvider>
  </React.StrictMode>,
);

// Setelah shell mount: ukur inset chrome untuk dialog `shell` (commit API, dll.).
// Panel popover tidak punya chrome/tab, jadi tidak perlu diukur.
if (!PANEL) installShellInsetObserver();
