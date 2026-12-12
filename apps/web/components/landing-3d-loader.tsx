"use client";

import dynamic from "next/dynamic";

// The motion layer is client-only and split into its own chunk: the server-rendered
// scene is already the complete static fallback, so nothing waits on this script.
export const Landing3dMotion = dynamic(() => import("./landing-3d-motion"), {
  ssr: false,
  loading: () => null,
});
