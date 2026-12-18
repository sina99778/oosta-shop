"use client";

import { useEffect, useRef } from "react";

const VERTEX_SHADER = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

// Volumetric navy/teal/mint aurora + ray-plane 3D floor grid + pointer spotlight.
const FRAGMENT_SHADER = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif

uniform vec2 uRes;
uniform float uTime;
uniform vec2 uMouse;
uniform float uScroll;

varying vec2 vUv;

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash(i);
  float b = hash(i + vec2(1.0, 0.0));
  float c = hash(i + vec2(0.0, 1.0));
  float d = hash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
  for (int i = 0; i < 4; i++) {
    v += a * noise(p);
    p = rot * p * 2.02 + vec2(17.1, 31.7);
    a *= 0.5;
  }
  return v;
}

float starLayer(vec2 uv, float scale, float speed, float time) {
  vec2 gv = uv * scale + vec2(0.0, -time * speed);
  vec2 id = floor(gv);
  vec2 f = fract(gv) - 0.5;
  float h = hash(id);
  if (h < 0.84) return 0.0;
  vec2 offset = vec2(fract(h * 37.3) - 0.5, fract(h * 91.7) - 0.5) * 0.65;
  float d = length(f - offset);
  float twinkle = 0.65 + 0.35 * sin(time * (1.5 + h * 3.0) + h * 40.0);
  return smoothstep(0.11, 0.0, d) * twinkle * ((h - 0.84) / 0.16);
}

void main() {
  vec2 uv = vUv;
  float aspect = uRes.x / max(uRes.y, 1.0);
  vec2 p = (uv - 0.5) * vec2(aspect, 1.0);

  // Oosta brand palette
  vec3 navyDeep = vec3(0.028, 0.068, 0.125);
  vec3 navyMid  = vec3(0.063, 0.114, 0.180); // #101d2e
  vec3 teal     = vec3(0.212, 0.725, 0.776); // #36b9c6
  vec3 mint     = vec3(0.718, 0.925, 0.847); // #b7ecd8
  vec3 petrol   = vec3(0.090, 0.424, 0.502); // #176c80

  // Base vertical atmosphere
  float skyGrad = smoothstep(-0.55, 0.55, p.y);
  vec3 col = mix(navyDeep, navyMid, skyGrad);

  // Interactive cursor spotlight in world-screen space
  vec2 mouseP = (uMouse - 0.5) * vec2(aspect, 1.0);
  float mouseDist = length(p - mouseP);
  float pointerGlow = exp(-mouseDist * 2.15);
  col += teal * pointerGlow * 0.16;
  col += mint * exp(-mouseDist * 4.2) * 0.10;

  // Domain-warped volumetric aurora & god-ray curtains
  vec2 q = vec2(p.x * 1.15 - uTime * 0.045, p.y * 1.5 + uTime * 0.025);
  float n1 = fbm(q + mouseP * 0.25);
  float n2 = fbm(q * 1.65 - vec2(n1 * 1.1, uTime * 0.06));
  float ribbonA = smoothstep(0.32, 0.86, n2);
  float ribbonB = smoothstep(0.45, 0.92, fbm(q * 2.1 + vec2(0.0, n1 * 0.9)));

  // Soft volumetric light shafts angled from upper right
  float shaftCoord = (p.x * 0.75 + p.y * 0.45) * 4.2 - uTime * 0.14;
  float shaft = pow(0.5 + 0.5 * sin(shaftCoord + n1 * 2.4), 3.0);
  float skyMask = smoothstep(-0.35, 0.48, p.y);

  col += petrol * ribbonA * 0.34 * skyMask;
  col += teal * ribbonB * 0.28 * (0.45 + 0.55 * skyMask);
  col += mint * shaft * ribbonA * 0.18 * skyMask;

  // Ray-plane 3D perspective architectural floor grid
  float horizon = -0.06 + uMouse.y * 0.03 - 0.015;
  if (p.y < horizon) {
    float depth = 0.55 / max(horizon - p.y, 0.018);
    vec2 floorUv = vec2(
      p.x * depth + (uMouse.x - 0.5) * 0.6,
      depth + uTime * 0.38 + uScroll * 2.2
    );

    // Anti-aliased grid lines scaled gently with distance
    vec2 grid = abs(fract(floorUv * 0.85 - 0.5) - 0.5);
    float lineWidth = clamp(0.018 * depth * 0.35, 0.014, 0.095);
    float gx = 1.0 - smoothstep(0.0, lineWidth, grid.x);
    float gz = 1.0 - smoothstep(0.0, lineWidth, grid.y);
    float gridLine = max(gx, gz);

    // Travelling pulse wave across the 3D floor
    float pulse = 0.5 + 0.5 * sin(floorUv.y * 0.9 - uTime * 2.4);
    float fog = exp(-depth * 0.115);
    float nearFade = smoothstep(0.0, 0.22, horizon - p.y);

    vec3 gridColor = mix(teal, mint, pulse * 0.65);
    col = mix(col, navyDeep * 0.85, 0.55 * fog * nearFade);
    col += gridColor * gridLine * fog * nearFade * (0.34 + 0.28 * pointerGlow);
  }

  // Subtle horizon glow seam
  float horizonGlow = exp(-abs(p.y - horizon) * 18.0);
  col += mix(teal, mint, 0.4) * horizonGlow * 0.22;

  // Depth-layered drifting light motes
  float motes = 0.0;
  motes += starLayer(p + mouseP * 0.03, 5.5, 0.08, uTime) * 0.75;
  motes += starLayer(p + mouseP * 0.06, 9.5, 0.13, uTime) * 0.55;
  col += mint * motes * 0.55;

  // Radial cinematic vignette so edge copy stays crisp
  float vig = smoothstep(1.38, 0.32, length(p * vec2(0.75, 1.0)));
  col *= mix(0.62, 1.04, vig);

  gl_FragColor = vec4(col, 1.0);
}
`;

function compileShader(gl: WebGLRenderingContext, type: number, source: string): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

export function Landing3DCanvas({ className }: { className?: string }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    let reducedMotion = motionQuery.matches;

    const gl = canvas.getContext("webgl", {
      alpha: false,
      antialias: true,
      powerPreference: "high-performance",
    });

    if (!gl) {
      // Minimal 2D atmospheric fallback if WebGL is disabled
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      const paintFallback = () => {
        const rect = canvas.getBoundingClientRect();
        const w = Math.max(1, Math.floor(rect.width));
        const h = Math.max(1, Math.floor(rect.height));
        canvas.width = w;
        canvas.height = h;
        const grad = ctx.createRadialGradient(w * 0.65, h * 0.35, 20, w * 0.5, h * 0.5, w * 0.8);
        grad.addColorStop(0, "#174857");
        grad.addColorStop(0.5, "#101d2e");
        grad.addColorStop(1, "#08121e");
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, w, h);
      };
      paintFallback();
      window.addEventListener("resize", paintFallback, { passive: true });
      return () => window.removeEventListener("resize", paintFallback);
    }

    const vs = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
    if (!vs || !fs) return;

    const program = gl.createProgram();
    if (!program) return;
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      gl.deleteProgram(program);
      return;
    }
    gl.useProgram(program);

    const quadBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuffer);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW,
    );

    const aPos = gl.getAttribLocation(program, "aPos");
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

    const uRes = gl.getUniformLocation(program, "uRes");
    const uTime = gl.getUniformLocation(program, "uTime");
    const uMouse = gl.getUniformLocation(program, "uMouse");
    const uScroll = gl.getUniformLocation(program, "uScroll");

    let targetMx = 0.32;
    let targetMy = 0.58;
    let currentMx = 0.32;
    let currentMy = 0.58;
    let scrollFactor = 0;
    let rafId = 0;
    let start = performance.now();

    const resize = () => {
      const parent = canvas.parentElement;
      const rect = parent ? parent.getBoundingClientRect() : canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 1.75);
      const width = Math.max(1, Math.floor(rect.width * dpr));
      const height = Math.max(1, Math.floor(rect.height * dpr));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      gl.viewport(0, 0, width, height);
      gl.uniform2f(uRes, width, height);
    };

    const render = (timeSec: number) => {
      gl.uniform1f(uTime, timeSec);
      gl.uniform2f(uMouse, currentMx, currentMy);
      gl.uniform1f(uScroll, scrollFactor);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    };

    const tick = (now: number) => {
      currentMx += (targetMx - currentMx) * 0.055;
      currentMy += (targetMy - currentMy) * 0.055;
      render((now - start) / 1000);
      rafId = requestAnimationFrame(tick);
    };

    const handlePointerMove = (e: PointerEvent) => {
      if (reducedMotion || window.innerWidth === 0 || window.innerHeight === 0) return;
      targetMx = e.clientX / window.innerWidth;
      targetMy = 1.0 - e.clientY / window.innerHeight;
    };

    const handleScroll = () => {
      scrollFactor = Math.min(1.5, window.scrollY / 900);
      if (reducedMotion) render(1.2);
    };

    const handleMotionChange = (e: MediaQueryListEvent) => {
      reducedMotion = e.matches;
      cancelAnimationFrame(rafId);
      if (reducedMotion) {
        currentMx = 0.32;
        currentMy = 0.58;
        render(1.2);
      } else {
        start = performance.now();
        rafId = requestAnimationFrame(tick);
      }
    };

    resize();

    const observer =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => {
            resize();
            if (reducedMotion) render(1.2);
          })
        : null;
    if (observer && canvas.parentElement) {
      observer.observe(canvas.parentElement);
    }

    window.addEventListener("resize", resize, { passive: true });
    window.addEventListener("pointermove", handlePointerMove, { passive: true });
    window.addEventListener("scroll", handleScroll, { passive: true });
    motionQuery.addEventListener("change", handleMotionChange);

    if (reducedMotion) {
      render(1.2);
    } else {
      start = performance.now();
      rafId = requestAnimationFrame(tick);
    }

    return () => {
      cancelAnimationFrame(rafId);
      observer?.disconnect();
      window.removeEventListener("resize", resize);
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("scroll", handleScroll);
      motionQuery.removeEventListener("change", handleMotionChange);
      gl.deleteBuffer(quadBuffer);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      gl.deleteProgram(program);
    };
  }, []);

  return <canvas ref={canvasRef} className={className} aria-hidden="true" />;
}
