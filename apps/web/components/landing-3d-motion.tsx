"use client";

import { useEffect } from "react";
import type { LandingSceneController, WebglTile } from "./landing-webgl";

type NavigatorHints = Navigator & {
  deviceMemory?: number;
  connection?: { saveData?: boolean };
};

const REDUCED = "(prefers-reduced-motion: reduce)";

// Animate only where it is cheap and wanted; everywhere else the static scene stays.
function motionAllowed(): boolean {
  if (window.matchMedia(REDUCED).matches) return false;
  const hints = navigator as NavigatorHints;
  if (hints.connection?.saveData) return false;
  if ((navigator.hardwareConcurrency ?? 8) < 4) return false;
  if (hints.deviceMemory !== undefined && hints.deviceMemory < 4) return false;
  // Phones and small tablets keep the still composition.
  if (!window.matchMedia("(min-width: 768px)").matches) return false;
  return CSS.supports("transform-style", "preserve-3d");
}

function webglAvailable(): boolean {
  try {
    const probe = document.createElement("canvas");
    const context = probe.getContext("webgl2") ?? probe.getContext("webgl");
    if (!context) return false;
    context.getExtension("WEBGL_lose_context")?.loseContext();
    return true;
  } catch {
    return false;
  }
}

export default function Landing3dMotion({ tiles }: { tiles: WebglTile[] }) {
  useEffect(() => {
    const scene = document.querySelector<HTMLElement>("[data-landing-scene]");
    if (!scene || !motionAllowed()) return;

    const reduced = window.matchMedia(REDUCED);
    let frame = 0;
    let onScreen = true;
    let disposed = false;
    let webgl: LandingSceneController | null = null;
    let pointerX = 0;
    let pointerY = 0;

    const running = () => onScreen && document.visibilityState === "visible" && !reduced.matches;

    const sync = () => {
      if (reduced.matches && webgl) {
        webgl.dispose();
        webgl = null;
      }
      scene.dataset.motion = reduced.matches ? "off" : "on";
      scene.dataset.paused = running() ? "false" : "true";
      webgl?.setRunning(running());
    };

    // The three.js scene is fetched only here, after every capability check passed.
    if (webglAvailable()) {
      import("./landing-webgl")
        .then(({ mountLandingScene }) => {
          if (disposed || reduced.matches) return;
          webgl = mountLandingScene(scene, tiles);
          webgl.setPointer(pointerX, pointerY);
          webgl.setRunning(running());
        })
        .catch(() => {
          // The CSS orbit keeps running as the fallback.
        });
    }

    const setPointer = (x: number, y: number) => {
      pointerX = x;
      pointerY = y;
      scene.style.setProperty("--pointer-x", x.toFixed(3));
      scene.style.setProperty("--pointer-y", y.toFixed(3));
      webgl?.setPointer(x, y);
    };
    const onPointer = (event: PointerEvent) => {
      if (event.pointerType !== "mouse" || reduced.matches) return;
      const box = scene.getBoundingClientRect();
      const x = Math.max(-0.5, Math.min(0.5, (event.clientX - box.left) / box.width - 0.5));
      const y = Math.max(-0.5, Math.min(0.5, (event.clientY - box.top) / box.height - 0.5));
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setPointer(x, y));
    };
    const onLeave = () => {
      cancelAnimationFrame(frame);
      setPointer(0, 0);
    };

    const observer = new IntersectionObserver(([entry]) => {
      onScreen = entry?.isIntersecting ?? true;
      sync();
    });
    observer.observe(scene);
    const hero = scene.parentElement ?? scene;
    hero.addEventListener("pointermove", onPointer, { passive: true });
    hero.addEventListener("pointerleave", onLeave);
    document.addEventListener("visibilitychange", sync);
    reduced.addEventListener("change", sync);
    sync();

    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      observer.disconnect();
      hero.removeEventListener("pointermove", onPointer);
      hero.removeEventListener("pointerleave", onLeave);
      document.removeEventListener("visibilitychange", sync);
      reduced.removeEventListener("change", sync);
      webgl?.dispose();
      delete scene.dataset.motion;
      delete scene.dataset.paused;
    };
  }, [tiles]);

  return null;
}
