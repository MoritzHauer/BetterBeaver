import { useLayoutEffect, useRef } from "react";

const SLIDE_MS = 240;

/**
 * Makes a pager's pages slide. The page follows the finger during a swipe
 * (`onDrag`), and every change of `index` — swipe, dot, arrow key or Next —
 * slides the old page out and the new one in from the side it lies on.
 *
 * React only ever renders the current page, so the one leaving is a clone:
 * inert, clipped to the area below the header, and gone when it lands. While
 * nothing moves the page carries no `transform`, which would make it the
 * containing block of any `position: fixed` descendant.
 *
 * `ref` goes on the element wrapping the page, a direct child of the screen's
 * `<main>`. Call `beforeChange` right before the state update that changes
 * `index`.
 */
export function usePageSlide(index: number) {
  const ref = useRef<HTMLDivElement>(null);
  const dragged = useRef(0);
  const leaving = useRef<{ clip: HTMLElement; copy: HTMLElement } | null>(null);
  const shown = useRef(index);

  function place(dx: number) {
    dragged.current = dx;
    if (ref.current !== null) {
      ref.current.style.transform = dx === 0 ? "" : `translateX(${dx}px)`;
    }
  }

  function canSlide(el: Element | null): el is HTMLElement {
    return (
      el !== null &&
      // jsdom has no Web Animations; there the page just changes.
      typeof el.animate === "function" &&
      !window.matchMedia("(prefers-reduced-motion: reduce)").matches
    );
  }

  function beforeChange() {
    const page = ref.current;
    leaving.current?.clip.remove();
    leaving.current = null;
    if (!canSlide(page)) {
      return;
    }
    const box = page.getBoundingClientRect();
    const clip = document.createElement("div");
    const copy = page.cloneNode(true) as HTMLElement;
    clip.className = "page-leaving";
    clip.inert = true;
    const pager = page.parentElement!.getBoundingClientRect();
    clip.style.top = `${page.offsetTop}px`;
    clip.style.left = `${pager.left}px`;
    clip.style.width = `${pager.width}px`;
    copy.style.transform = "";
    copy.style.width = `${box.width}px`;
    copy.style.left = `${box.left - dragged.current - pager.left}px`;
    copy.style.top = `${box.top - page.offsetTop}px`;
    clip.append(copy);
    leaving.current = { clip, copy };
  }

  useLayoutEffect(() => {
    // Every page opens at its top. The window is the scroller, so without
    // this a page reached from the bottom of a long one opened part-way down.
    window.scrollTo(0, 0);
    const forward = index > shown.current;
    shown.current = index;
    const from = dragged.current;
    const page = ref.current;
    const old = leaving.current;
    leaving.current = null;
    place(0);
    if (!canSlide(page) || old === null || page.parentElement === null) {
      return;
    }
    page.parentElement.append(old.clip);
    const distance = page.parentElement.clientWidth * (forward ? 1 : -1);
    const timing = { duration: SLIDE_MS, easing: "cubic-bezier(0.2, 0, 0, 1)" };
    page.animate(
      [
        { transform: `translateX(${from + distance}px)` },
        { transform: "none" },
      ],
      timing,
    );
    old.copy.animate(
      [
        { transform: `translateX(${from}px)` },
        { transform: `translateX(${-distance}px)` },
      ],
      { ...timing, fill: "forwards" },
    ).onfinish = () => old.clip.remove();
    return () => old.clip.remove();
  }, [index]);

  /** Follows the finger; `null` means it lifted without turning the page. */
  function onDrag(dx: number | null) {
    const page = ref.current;
    if (dx !== null) {
      if (canSlide(page)) {
        place(dx);
      }
      return;
    }
    const from = dragged.current;
    place(0);
    if (from !== 0 && canSlide(page)) {
      page.animate(
        [{ transform: `translateX(${from}px)` }, { transform: "none" }],
        { duration: SLIDE_MS, easing: "ease-out" },
      );
    }
  }

  return { ref, beforeChange, onDrag };
}
