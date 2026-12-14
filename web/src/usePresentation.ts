import { useEffect, useRef, useState } from 'react';

// Fullscreen the document so device menus and recording dialogs portaled to
// the body stay accessible. Keep the same layout in windowed browsers.
export function usePresentation(hasScreen: boolean) {
  const [expanded, setExpanded] = useState(false);
  const [idle, setIdle] = useState(false);
  const requested = useRef(false);

  function exit() {
    setExpanded(false);
    if (requested.current && document.fullscreenElement === document.documentElement) {
      void document.exitFullscreen().catch(() => {});
    }
    requested.current = false;
  }

  function enter() {
    setExpanded(true);
    if (!document.fullscreenEnabled || document.fullscreenElement) return;
    requested.current = true;
    void document.documentElement.requestFullscreen().then(() => {
      // Sharing can end before the browser finishes switching modes.
      if (!requested.current && document.fullscreenElement === document.documentElement) {
        void document.exitFullscreen().catch(() => {});
      }
    }).catch(() => { requested.current = false; });
  }

  useEffect(() => {
    if (!hasScreen) return;
    function sync() {
      if (requested.current && !document.fullscreenElement) exit();
    }
    document.addEventListener('fullscreenchange', sync);
    return () => {
      document.removeEventListener('fullscreenchange', sync);
      exit();
    };
  }, [hasScreen]);

  useEffect(() => {
    if (!expanded) return;
    let timer: number;
    function wake() {
      setIdle(false);
      clearTimeout(timer);
      timer = window.setTimeout(() => setIdle(true), 3000);
    }
    function keydown(event: KeyboardEvent) {
      if (event.key === 'Escape' && !event.defaultPrevented && !document.fullscreenElement) exit();
      else wake();
    }
    wake();
    window.addEventListener('pointermove', wake);
    window.addEventListener('pointerdown', wake);
    window.addEventListener('keydown', keydown);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pointermove', wake);
      window.removeEventListener('pointerdown', wake);
      window.removeEventListener('keydown', keydown);
    };
  }, [expanded]);

  return { expanded: hasScreen && expanded, idle, enter, exit };
}
