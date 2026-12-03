import { useEffect, useRef } from 'react';

interface Props {
  burstKey: number;
  intensity?: 'normal' | 'big';
  badgeText?: string;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  phase: number;
  life: number;
  colorIdx: number;
}

interface Sparkle {
  x: number;
  y: number;
  startFrame: number;
  duration: number;
}

const PALETTE = ['#1f6b38', '#2dc35c', '#39ff6a', '#8dffb8', '#dcfce7'];
const PIXEL = 4;

function snap(v: number) {
  return Math.round(v / PIXEL) * PIXEL;
}

export default function PixelGlitterBurst({
  burstKey,
  intensity = 'normal',
  badgeText,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (burstKey === 0) return;
    if (
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      return;
    }

    const canvas = canvasRef.current;
    if (!canvas) return;
    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx = canvas.getContext('2d');
    } catch {
      ctx = null;
    }
    if (!ctx) return;

    const parent = canvas.parentElement;
    const width = Math.max(320, parent?.clientWidth ?? window.innerWidth);
    const height = Math.max(240, parent?.clientHeight ?? window.innerHeight);
    canvas.width = width;
    canvas.height = height;

    const particleCount = intensity === 'big' ? 140 : 85;
    const sparkleCount = intensity === 'big' ? 56 : 36;
    const totalFrames = intensity === 'big' ? 42 : 30;

    const particles: Particle[] = Array.from({ length: particleCount }, () => {
      const cx = width * 0.5 + (Math.random() - 0.5) * Math.min(380, width * 0.65);
      const cy = height * 0.55 + (Math.random() - 0.5) * Math.min(180, height * 0.35);
      const angle = Math.random() * Math.PI * 2;
      const speed = 2.5 + Math.random() * (intensity === 'big' ? 11 : 8.5);
      return {
        x: cx,
        y: cy,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - (2 + Math.random() * 4.5),
        size: [4, 4, 6, 8][Math.floor(Math.random() * 4)],
        phase: Math.random() * Math.PI * 2,
        life: 16 + Math.floor(Math.random() * (totalFrames - 15)),
        colorIdx: Math.floor(Math.random() * 4),
      };
    });

    const sparkles: Sparkle[] = Array.from({ length: sparkleCount }, () => ({
      x: 16 + Math.random() * (width - 32),
      y: 16 + Math.random() * (height - 32),
      startFrame: Math.floor(Math.random() * 14),
      duration: 8 + Math.floor(Math.random() * 8),
    }));

    let frame = 0;
    let rafId = 0;
    let lastTick = performance.now();
    const frameMs = 45;

    function drawFrame(now: number) {
      if (!ctx) return;
      if (now - lastTick < frameMs) {
        rafId = requestAnimationFrame(drawFrame);
        return;
      }
      lastTick = now;

      ctx.clearRect(0, 0, width, height);

      if (frame < 14) {
        const pulse = 1 - frame / 14;
        const grad = ctx.createRadialGradient(
          width * 0.5,
          height * 0.5,
          10,
          width * 0.5,
          height * 0.5,
          width * 0.55
        );
        grad.addColorStop(0, `rgba(57, 255, 106, ${(0.18 * pulse).toFixed(3)})`);
        grad.addColorStop(1, 'rgba(57, 255, 106, 0)');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, width, height);
      }

      for (const s of sparkles) {
        const age = frame - s.startFrame;
        if (age < 0 || age >= s.duration) continue;
        const mid = s.duration / 2;
        const norm = 1 - Math.abs(age - mid) / mid;
        const rad = norm > 0.7 ? 2 : norm > 0.35 ? 1 : 0;
        const sx = snap(s.x);
        const sy = snap(s.y);
        ctx.fillStyle = norm > 0.65 ? PALETTE[3] : PALETTE[2];
        if (rad > 0) {
          ctx.fillRect(sx - rad * PIXEL, sy, (rad * 2 + 1) * PIXEL, PIXEL);
          ctx.fillRect(sx, sy - rad * PIXEL, PIXEL, (rad * 2 + 1) * PIXEL);
        }
        ctx.fillStyle = PALETTE[4];
        ctx.fillRect(sx, sy, PIXEL, PIXEL);
      }

      for (const p of particles) {
        if (frame >= p.life) continue;
        const px = p.x + p.vx * frame;
        const py = p.y + p.vy * frame + 0.22 * frame * frame;
        if (px < 0 || px >= width || py < 0 || py >= height) continue;
        const twinkle = Math.sin(frame * 0.9 + p.phase);
        const fade = 1 - frame / p.life;
        if (fade < 0.2 && twinkle < 0) continue;
        let idx = p.colorIdx + (twinkle > 0.4 ? 1 : twinkle < -0.5 ? -1 : 0);
        if (fade < 0.35) idx -= 2;
        idx = Math.max(0, Math.min(PALETTE.length - 1, idx));
        ctx.fillStyle = PALETTE[idx];
        ctx.fillRect(snap(px), snap(py), p.size, p.size);
      }

      frame += 1;
      if (frame < totalFrames) {
        rafId = requestAnimationFrame(drawFrame);
      } else {
        ctx.clearRect(0, 0, width, height);
      }
    }

    rafId = requestAnimationFrame(drawFrame);
    return () => cancelAnimationFrame(rafId);
  }, [burstKey, intensity]);

  return (
    <>
      <canvas ref={canvasRef} className="pixel-glitter-canvas" aria-hidden="true" />
      {burstKey > 0 && badgeText && (
        <span key={burstKey} className="pixel-glitter-badge" aria-hidden="true">
          {badgeText}
        </span>
      )}
    </>
  );
}
