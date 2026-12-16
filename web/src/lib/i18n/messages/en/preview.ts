/**
 * HTML preview messages (PREVIEW-06).
 *
 * Used by `HtmlPreviewTab` and the Explorer context menu item
 * "Open as browser preview". PREVIEW-09 adds the generic preview tab
 * (image/SVG/PDF) — `FilePreviewTab`.
 */
export const preview = {
  "preview.title": "Preview",
  "preview.frameTitle": "Preview {path}",
  "preview.refresh": "Reload",
  "preview.source": "Source",
  "preview.scriptsOff": "Scripts are disabled: the page renders without JavaScript.",
  "preview.scriptsOffBadge": "script off",
  "preview.needProject": "Select a project first to open the preview.",
  "preview.openInBrowser": "Open as browser preview",
  "preview.openInNewTab": "Open in a new tab",
  "preview.pdfHint":
    "The browser PDF viewer refuses to run inside a sandboxed frame, so the file is opened outside the preview.",
  "preview.loadFailed": "Could not load {path} as a preview.",
  "preview.unsupported": "This file type cannot be previewed in a tab yet.",
} as const;
