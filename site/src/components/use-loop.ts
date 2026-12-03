"use client";
// What both home loops obey: nothing plays with reduced motion, off screen or in a hidden tab.
import { useEffect, useState, type RefObject } from "react";

/** True when the visitor asks for less motion. Also true before the page knows. */
export function useStill() {
  const [still, setStill] = useState(true);
  useEffect(() => {
    const q = window.matchMedia("(prefers-reduced-motion: reduce)");
    const read = () => setStill(q.matches);
    read();
    q.addEventListener("change", read);
    return () => q.removeEventListener("change", read);
  }, []);
  return still;
}

/** True from tablet width up. False before the page knows. */
export function useWide() {
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const q = window.matchMedia("(min-width: 48rem)");
    const read = () => setWide(q.matches);
    read();
    q.addEventListener("change", read);
    return () => q.removeEventListener("change", read);
  }, []);
  return wide;
}

export function useOnScreen(ref: RefObject<HTMLElement | null>) {
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    let inView = false;
    const read = () => setSeen(inView && !document.hidden);
    const watch = new IntersectionObserver(
      ([e]) => {
        inView = e.isIntersecting;
        read();
      },
      { threshold: 0.2 },
    );
    if (ref.current) watch.observe(ref.current);
    document.addEventListener("visibilitychange", read);
    return () => {
      watch.disconnect();
      document.removeEventListener("visibilitychange", read);
    };
  }, [ref]);
  return seen;
}
