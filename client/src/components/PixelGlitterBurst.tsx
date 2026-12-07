import { useEffect, useRef } from 'react';

interface Props {
  burstKey: number;
  intensity?: 'normal' | 'big';
  variant?: 'celebrate' | 'ohno';
  badgeText?: string;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  gravity: number;
  drag: number;
  size: number;
  phase: number;
  life: number;
  colorIdx: number;
  star: boolean;
}

interface Sparkle {
  x: number;
  y: number;
  startFrame: number;
  duration: number;
  maxRadius: number;
}

interface OhNoSprite {
  x: number;
  y: number;
  vx: number;
  vy: number;
  px: number;
  startFrame: number;
  life: number;
  phase: number;
  withBang: boolean;
}

const GREEN_PALETTE = ['#1f6b38', '#2dc35c', '#39ff6a', '#8dffb8', '#e6fff0'];
const RED_PALETTE = ['#6e121e', '#af2234', '#ff4d5e', '#ff9eaa', '#ffe4e8'];
const PIXEL = 4;

const GLYPHS: Record<string, string[]> = {
  O: ['111', '101', '101', '101', '111'],
  H: ['101', '101', '111', '101', '101'],
  N: ['101', '111', '111', '111', '101'],
  '!': ['1', '1', '1', '0', '1'],
};

function snap(v: number) {
  return Math.round(v / PIXEL) * PIXEL;
}

function drawPixelOhNo(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  px: number,
  color: string,
  withBang: boolean
) {
  const word = withBang ? ['O', 'H', ' ', 'N', 'O', '!'] : ['O', 'H', ' ', 'N', 'O'];
  let cx = snap(x);
  const cy = snap(y);
  ctx.fillStyle = color;
  for (const ch of word) {
    if (ch === ' ') {
      cx += px * 2;
      continue;
    }
    const rows = GLYPHS[ch];
    for (let r = 0; r < rows.length; r++) {
      for (let c = 0; c < rows[r].length; c++) {
        if (rows[r][c] === '1') {
          ctx.fillRect(cx + c * px, cy + r * px, px, px);
        }
      }
    }
    cx += (rows[0].length + 1) * px;
  }
}

export default function PixelGlitterBurst({
  burstKey,
  intensity = 'normal',
  variant = 'celebrate',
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

    const palette = variant === 'ohno' ? RED_PALETTE : GREEN_PALETTE;
    const glowRgb = variant === 'ohno' ? '255, 77, 94' : '57, 255, 106';
    const big = intensity === 'big';
    const isOhNo = variant === 'ohno';
    const particleCount = isOhNo ? 0 : big ? 280 : 185;
    const sparkleCount = isOhNo ? 0 : big ? 110 : 72;
    const totalFrames = big ? 68 : 52;

    const particles: Particle[] = Array.from({ length: particleCount }, (_, i) => {
      const mode = i % 4;
      let cx: number;
      let cy: number;
      let vx: number;
      let vy: number;
      let gravity = 0.24;
      let drag = 0.985;

      if (mode === 0) {
        cx = width * 0.08 + Math.random() * (width * 0.14);
        cy = height * 0.72 + (Math.random() - 0.5) * 140;
        vx = 3.5 + Math.random() * 8.5;
        vy = -(5 + Math.random() * 9.5);
      } else if (mode === 1) {
        cx = width * 0.92 - Math.random() * (width * 0.14);
        cy = height * 0.72 + (Math.random() - 0.5) * 140;
        vx = -(3.5 + Math.random() * 8.5);
        vy = -(5 + Math.random() * 9.5);
      } else if (mode === 2) {
        cx = Math.random() * width;
        cy = -10 + Math.random() * (height * 0.35);
        vx = (Math.random() - 0.5) * 2.4;
        vy = 1.6 + Math.random() * 3.4;
        gravity = 0.05;
        drag = 0.995;
      } else {
        cx = width * 0.5 + (Math.random() - 0.5) * (width * 0.45);
        cy = height * 0.48 + (Math.random() - 0.5) * (height * 0.3);
        const angle = Math.random() * Math.PI * 2;
        const speed = 3 + Math.random() * (big ? 12 : 9.5);
        vx = Math.cos(angle) * speed;
        vy = Math.sin(angle) * speed - (2 + Math.random() * 4);
      }

      return {
        x: cx,
        y: cy,
        vx,
        vy,
        gravity,
        drag,
        size: [4, 4, 6, 8][Math.floor(Math.random() * 4)],
        phase: Math.random() * Math.PI * 2,
        life: 24 + Math.floor(Math.random() * (totalFrames - 22)),
        colorIdx: 1 + Math.floor(Math.random() * 4),
        star: Math.random() < 0.28,
      };
    });

    const sparkles: Sparkle[] = Array.from({ length: sparkleCount }, (_, i) => ({
      x: 12 + Math.random() * (width - 24),
      y: 12 + Math.random() * (height - 24),
      startFrame: i < Math.ceil(sparkleCount * 0.65) ? 0 : Math.floor(Math.random() * 8),
      duration: 12 + Math.floor(Math.random() * 14),
      maxRadius: Math.random() < 0.45 ? 3 : 2,
    }));

    const ohNos: OhNoSprite[] =
      isOhNo
        ? Array.from({ length: 34 }, (_, i) => ({
            x: 16 + Math.random() * Math.max(80, width - 96),
            y: 20 + Math.random() * Math.max(80, height - 48),
            vx: (Math.random() - 0.5) * 2.6,
            vy: i % 2 === 0 ? -(0.8 + Math.random() * 2.1) : 0.8 + Math.random() * 2.1,
            px: i % 3 === 0 ? 3 : 2,
            startFrame: i < 22 ? 0 : Math.floor(Math.random() * 6),
            life: 20 + Math.floor(Math.random() * 14),
            phase: Math.random() * Math.PI * 2,
            withBang: true,
          }))
        : [];

    let frame = 0;
    let rafId = 0;
    const frameMs = 42;
    let lastTick = performance.now() - frameMs;

    function drawFrame(now: number) {
      if (!ctx) return;
      if (now - lastTick < frameMs) {
        rafId = requestAnimationFrame(drawFrame);
        return;
      }
      lastTick = now;

      ctx.clearRect(0, 0, width, height);

      if (frame < 18) {
        const pulse = 1 - frame / 18;
        const grad = ctx.createRadialGradient(
          width * 0.5,
          height * 0.5,
          20,
          width * 0.5,
          height * 0.5,
          width * 0.65
        );
        grad.addColorStop(0, `rgba(${glowRgb}, ${((big ? 0.3 : 0.22) * pulse).toFixed(3)})`);
        grad.addColorStop(1, `rgba(${glowRgb}, 0)`);
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, width, height);
      }

      for (const s of sparkles) {
        const age = frame - s.startFrame;
        if (age < 0 || age >= s.duration) continue;
        const mid = s.duration / 2;
        const norm = 1 - Math.abs(age - mid) / mid;
        const rad = norm > 0.72 ? s.maxRadius : norm > 0.35 ? 1 : 0;
        const sx = snap(s.x);
        const sy = snap(s.y);
        ctx.fillStyle = norm > 0.65 ? palette[3] : palette[2];
        if (rad > 0) {
          ctx.fillRect(sx - rad * PIXEL, sy, (rad * 2 + 1) * PIXEL, PIXEL);
          ctx.fillRect(sx, sy - rad * PIXEL, PIXEL, (rad * 2 + 1) * PIXEL);
        }
        ctx.fillStyle = palette[4];
        ctx.fillRect(sx, sy, PIXEL, PIXEL);
      }

      for (const p of particles) {
        if (frame >= p.life) continue;
        p.x += p.vx;
        p.y += p.vy;
        p.vx *= p.drag;
        p.vy = p.vy * p.drag + p.gravity;

        if (p.x < -12 || p.x > width + 12 || p.y < -24 || p.y > height + 12) continue;

        const twinkle = Math.sin(frame * 1.15 + p.phase);
        const fade = 1 - frame / p.life;
        if (fade < 0.25 && twinkle < 0) continue;

        let idx = p.colorIdx + (twinkle > 0.3 ? 1 : twinkle < -0.45 ? -1 : 0);
        if (fade < 0.3) idx -= 2;
        idx = Math.max(0, Math.min(palette.length - 1, idx));

        const px = snap(p.x);
        const py = snap(p.y);
        ctx.fillStyle = palette[idx];

        if (p.star && twinkle > 0.1) {
          ctx.fillRect(px - PIXEL, py, PIXEL * 3, PIXEL);
          ctx.fillRect(px, py - PIXEL, PIXEL, PIXEL * 3);
          ctx.fillStyle = palette[4];
          ctx.fillRect(px, py, PIXEL, PIXEL);
        } else {
          ctx.fillRect(px, py, p.size, p.size);
        }
      }

      for (const sprite of ohNos) {
        const age = frame - sprite.startFrame;
        if (age < 0 || age >= sprite.life) continue;
        const twinkle = Math.sin(frame * 1.3 + sprite.phase);
        const fade = 1 - age / sprite.life;
        if (fade < 0.25 && twinkle < 0) continue;
        let col = twinkle > 0.65 ? palette[4] : twinkle > 0 ? palette[3] : palette[2];
        if (fade < 0.3) col = palette[1];
        drawPixelOhNo(
          ctx,
          sprite.x + sprite.vx * age,
          sprite.y + sprite.vy * age,
          sprite.px,
          col,
          sprite.withBang
        );
      }

      frame += 1;
      if (frame < totalFrames) {
        rafId = requestAnimationFrame(drawFrame);
      } else {
        ctx.clearRect(0, 0, width, height);
      }
    }

    drawFrame(performance.now());
    return () => cancelAnimationFrame(rafId);
  }, [burstKey, intensity, variant]);

  return (
    <>
      <canvas ref={canvasRef} className="pixel-glitter-canvas" aria-hidden="true" />
      {burstKey > 0 && badgeText && (
        <span
          key={burstKey}
          className={`pixel-glitter-badge ${variant === 'ohno' ? 'is-ohno' : ''}`}
          aria-hidden="true"
        >
          {badgeText}
        </span>
      )}
    </>
  );
}
