import { useEffect, useRef } from "react";
import { scrollFadeState } from "@/lib/scroll-fade";

/**
 * Pasang atribut `data-scroll-fade` pada scroller satu sumbu (strip tab).
 *
 * Sengaja **tidak** memakai state React: posisi scroll berubah puluhan kali per
 * detik, dan memicu render ulang seluruh strip hanya untuk mengubah atribut CSS
 * adalah pemborosan. Atribut ditulis langsung ke elemen, lalu CSS
 * (`.tabbar-scroll[data-scroll-fade=...]` di `web/src/scroll.css`) yang memilih
 * mask tepi mana yang dipakai.
 *
 * `revision` dipakai sebagai pemicu ukur ulang saat isi berubah (mis. jumlah tab
 * bertambah): `scrollWidth` tidak berubah saat elemennya sendiri tidak berubah
 * ukuran, jadi `ResizeObserver` saja tidak cukup.
 */
export function useScrollFade<T extends HTMLElement>(revision: unknown) {
  const ref = useRef<T | null>(null);

  useEffect(() => {
    void revision;
    const element = ref.current;
    if (!element) return;

    const apply = () => {
      const next = scrollFadeState(element.scrollLeft, element.clientWidth, element.scrollWidth);
      if (element.dataset.scrollFade !== next) element.dataset.scrollFade = next;
    };

    apply();
    element.addEventListener("scroll", apply, { passive: true });

    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(apply);
    observer?.observe(element);

    // Judul tab berubah (mis. file di-rename) mengubah lebar isi tanpa mengubah
    // lebar elemen, jadi perubahan DOM juga harus memicu ukur ulang.
    const mutations = typeof MutationObserver === "undefined"
      ? null
      : new MutationObserver(apply);
    mutations?.observe(element, { childList: true, subtree: true, characterData: true });

    return () => {
      element.removeEventListener("scroll", apply);
      observer?.disconnect();
      mutations?.disconnect();
    };
  }, [revision]);

  return ref;
}
