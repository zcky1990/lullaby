/**
 * Inset CSS untuk dialog yang harus mengisi area kerja shell tanpa menutupi
 * title bar, activity bar, aside, chat sidebar, atau status bar.
 *
 * Variabel di `<html>`:
 * - `--shell-inset-top`
 * - `--shell-inset-right`
 * - `--shell-inset-bottom`
 * - `--shell-inset-left`
 *
 * Diukur dari elemen bertanda `data-app-*` supaya lebar panel/chat yang
 * di-resize ikut berubah tanpa hardcode.
 */

const VARS = [
  "--shell-inset-top",
  "--shell-inset-right",
  "--shell-inset-bottom",
  "--shell-inset-left",
] as const;

function visibleRect(element: Element | null): DOMRect | null {
  if (!element || !(element instanceof HTMLElement)) return null;
  const style = getComputedStyle(element);
  if (style.display === "none" || style.visibility === "hidden") return null;
  if (element.classList.contains("hidden") || element.hasAttribute("hidden")) return null;
  const rect = element.getBoundingClientRect();
  if (rect.width < 1 || rect.height < 1) return null;
  return rect;
}

/** Hitung inset dari chrome yang sedang terlihat. */
export function measureShellInsets(root: ParentNode = document): {
  top: number;
  right: number;
  bottom: number;
  left: number;
} {
  const viewportW = window.innerWidth;
  const viewportH = window.innerHeight;
  const title = visibleRect(root.querySelector("[data-app-titlebar]"));
  const activity = visibleRect(root.querySelector("[data-activity-bar]"));
  const aside = visibleRect(root.querySelector("[data-app-aside]"));
  const chat = visibleRect(root.querySelector("[data-chat-sidebar]"));
  const status = visibleRect(root.querySelector("[data-status-bar]"));

  const top = title ? Math.max(0, Math.round(title.bottom)) : 0;
  const bottom = status
    ? Math.max(0, Math.round(viewportH - status.top))
    : 0;

  let left = 0;
  if (activity) left = Math.max(left, Math.round(activity.right));
  if (aside) left = Math.max(left, Math.round(aside.right));

  let right = 0;
  if (chat) right = Math.max(right, Math.round(viewportW - chat.left));

  return {
    top,
    right,
    bottom,
    left,
  };
}

/** Tulis variabel CSS inset ke `documentElement`. */
export function applyShellInsets(
  insets: { top: number; right: number; bottom: number; left: number },
  target: HTMLElement = document.documentElement,
): void {
  target.style.setProperty("--shell-inset-top", `${insets.top}px`);
  target.style.setProperty("--shell-inset-right", `${insets.right}px`);
  target.style.setProperty("--shell-inset-bottom", `${insets.bottom}px`);
  target.style.setProperty("--shell-inset-left", `${insets.left}px`);
}

export function clearShellInsets(target: HTMLElement = document.documentElement): void {
  for (const name of VARS) target.style.removeProperty(name);
}

const CHROME_SELECTORS = [
  "[data-app-titlebar]",
  "[data-activity-bar]",
  "[data-app-aside]",
  "[data-chat-sidebar]",
  "[data-status-bar]",
] as const;

/**
 * Observer: update inset saat chrome berubah ukuran/visibility.
 * Kembalikan disposer. Aman dipanggil sebelum chrome React mount — ResizeObserver
 * di-attach ulang setiap sync ketika elemen `data-*` muncul.
 */
export function installShellInsetObserver(): () => void {
  let frame = 0;
  const resize = new ResizeObserver(() => schedule());

  const watchChrome = () => {
    for (const selector of CHROME_SELECTORS) {
      const node = document.querySelector(selector);
      if (node) resize.observe(node);
    }
  };

  const schedule = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      watchChrome();
      applyShellInsets(measureShellInsets());
    });
  };

  schedule();
  window.addEventListener("resize", schedule);

  const mutation = new MutationObserver(schedule);
  mutation.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-layout", "class", "style"],
  });
  const root = document.getElementById("root");
  if (root) {
    mutation.observe(root, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["class", "hidden", "style"],
    });
  }

  return () => {
    cancelAnimationFrame(frame);
    resize.disconnect();
    mutation.disconnect();
    window.removeEventListener("resize", schedule);
  };
}
