/**
 * Ikon **curl** untuk menu/tab API.
 *
 * Ikon `Server`/lucide tidak lagi dipakai untuk tab API: Menu API adalah HTTP
 * client (ala Bruno/Postman/curl), jadi ikonnya dibuat menyerupai wordmark
 * `curl` dengan prompt `_` di bawahnya.
 *
 * Catatan:
 * - SVG ini **bukan** `svg.lucide`, jadi preferensi gaya ikon (weight/style di
 *   `icons.css`) tidak mengubahnya — garis memakai stroke/fill `currentColor`
 *   supaya tetap mengikuti warna teks (aktif/non-aktif) di tab.
 * - Ukuran diatur lewat `className` (tab memakai `size-3.5`).
 */
interface Props {
  className?: string;
}

export function CurlIcon({ className }: Props) {
  return (
    <svg
      viewBox="0 0 24 24"
      role="img"
      aria-hidden="true"
      focusable="false"
      data-icon="curl"
      className={className}
    >
      <text
        x="2"
        y="15.5"
        fill="currentColor"
        fontSize="10.5"
        fontWeight="700"
        letterSpacing="-0.4"
        fontFamily="ui-monospace, SFMono-Regular, Menlo, Consolas, monospace"
      >
        curl
      </text>
      <rect x="2.5" y="18.5" width="12" height="2.2" rx="1.1" fill="currentColor" />
    </svg>
  );
}
