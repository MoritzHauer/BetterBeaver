import { useRef } from "react";

/** How far a finger must travel sideways, in px, before it is a swipe —
 * roughly a quarter of a phone's width. The one number to change if swiping
 * feels too eager or too stiff. */
export const SWIPE_DISTANCE = 80;

/** Travel before the gesture's direction is decided, in px: below this a
 * finger is only settling. */
const DIRECTION_SLOP = 10;

/** Whether the touch began somewhere that uses sideways movement itself: a
 * text field (moving the caret), an open sheet (a portal, but React bubbles
 * its touches to the screen underneath), or a box that scrolls sideways,
 * such as a wide note table. */
function ownsSidewaysDrag(target: EventTarget | null, root: Element): boolean {
  if (!(target instanceof Element)) {
    return false;
  }
  if (target.closest("dialog, input, textarea, select") !== null) {
    return true;
  }
  for (
    let el: Element | null = target;
    el !== null && el !== root;
    el = el.parentElement
  ) {
    if (
      el.scrollWidth > el.clientWidth &&
      /auto|scroll/.test(getComputedStyle(el).overflowX)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Touch handlers for "swipe sideways to change page", spread onto the
 * screen's `<main>`. Shared by the Unit trail and the practice session's
 * back-swipe.
 *
 * Only a deliberate sideways gesture counts. Comparing the start and end X
 * alone (as plan 0010 did, at 40px) turned the page on any vertical scroll
 * whose thumb drifted a little, so a gesture that sets off more up/down than
 * sideways is a scroll for as long as the finger stays down.
 */
export function useSwipe({
  onSwipeLeft,
  onSwipeRight,
  onDrag,
}: {
  onSwipeLeft?: () => void;
  onSwipeRight?: () => void;
  /** The finger's sideways travel while a gesture is under way, so a screen
   * can follow it; `null` once it ends without becoming a swipe. */
  onDrag?: (dx: number | null) => void;
}) {
  const start = useRef<{ x: number; y: number; decided: boolean } | null>(null);
  const cancel = () => {
    if (start.current?.decided === true) {
      onDrag?.(null);
    }
    start.current = null;
  };

  return {
    onTouchStart(event: React.TouchEvent) {
      cancel();
      const touch = event.touches[0];
      start.current =
        touch === undefined ||
        event.touches.length > 1 ||
        ownsSidewaysDrag(event.target, event.currentTarget)
          ? null
          : { x: touch.clientX, y: touch.clientY, decided: false };
    },
    onTouchMove(event: React.TouchEvent) {
      const from = start.current;
      const touch = event.touches[0];
      if (from === null || touch === undefined) {
        return;
      }
      if (from.decided) {
        onDrag?.(touch.clientX - from.x);
        return;
      }
      const dx = Math.abs(touch.clientX - from.x);
      const dy = Math.abs(touch.clientY - from.y);
      if (Math.max(dx, dy) < DIRECTION_SLOP) {
        return;
      }
      if (dy >= dx) {
        cancel();
      } else {
        from.decided = true;
      }
    },
    onTouchEnd(event: React.TouchEvent) {
      const from = start.current;
      const touch = event.changedTouches[0];
      if (from === null || touch === undefined) {
        return;
      }
      const dx = touch.clientX - from.x;
      const dy = touch.clientY - from.y;
      if (Math.abs(dx) < SWIPE_DISTANCE || Math.abs(dx) < 2 * Math.abs(dy)) {
        cancel();
        return;
      }
      start.current = null;
      if (dx < 0) {
        onSwipeLeft?.();
      } else {
        onSwipeRight?.();
      }
    },
    onTouchCancel: cancel,
  };
}
