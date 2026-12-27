import { useEffect, useRef } from "react";

// Brandon-only sci-fi "data globe" loader. A canvas particle sphere with a
// counter-rotating icosahedron core, debris disc, tilted orbit ellipses with comet
// packets, a rotating scan sweep and a warm rim glow — ported from the reference
// and made theme-aware + responsive. swplaces never renders this.
//
// The canvas is sized to its own element × devicePixelRatio (capped at 2) via a
// ResizeObserver, so the globe is a perfect circle at any size. rAF is cancelled on
// unmount, and the component is only mounted while something is actually loading.

// Theme palette — dark keeps the reference's additive glow on a near-black stage;
// light drops additive (which washes out on a pale background) for crisp structural
// inks with soft source-over halos, so the orb reads as an elegant data globe.
function palette(dark) {
  if (dark) {
    return {
      dark: true, additive: true,
      stageRadial: "rgba(255,140,50,.05)",
      orbit: (a) => `rgba(190,210,230,${a})`,
      comet: (a) => `rgba(140,200,255,${a})`,
      discWarm: (g, a) => `rgba(255,${g},70,${a})`,
      discCool: (a) => `rgba(190,215,235,${a})`,
      coreLine: (a) => `rgba(225,240,255,${a})`,
      coreDot: (a) => `rgba(255,255,255,${a})`,
      warmBloom: (a) => `rgba(255,140,50,${a})`,
      warmCore: (g, a) => `rgba(255,${g},80,${a})`,
      cool: (a) => `rgba(210,228,245,${a})`,
      sweep: ["rgba(255,200,140,0)", "rgba(255,200,140,.07)", "rgba(255,200,140,0)"],
      rim: "rgba(255,140,50,.07)",
    };
  }
  return {
    dark: false, additive: false,
    stageRadial: "rgba(220,140,60,.10)",
    orbit: (a) => `rgba(110,130,165,${a * 1.6})`,
    comet: (a) => `rgba(40,100,180,${a})`,
    discWarm: (g, a) => `rgba(${180 + (g - 150)},${Math.max(70, g - 60)},40,${a * 1.5})`,
    discCool: (a) => `rgba(90,115,150,${a * 1.4})`,
    coreLine: (a) => `rgba(60,80,115,${a * 1.5})`,
    coreDot: (a) => `rgba(40,55,85,${a})`,
    warmBloom: (a) => `rgba(220,130,40,${a * 1.4})`,
    warmCore: (g, a) => `rgba(${190 + ((g - 170) | 0)},${Math.max(90, g - 60)},40,${Math.min(1, a * 1.6)})`,
    cool: (a) => `rgba(70,95,130,${a * 1.4})`,
    sweep: ["rgba(210,150,80,0)", "rgba(210,150,80,.10)", "rgba(210,150,80,0)"],
    rim: "rgba(220,140,60,.06)",
  };
}

export default function LoadingGlobe({ dark = true, mini = false, pointCount, reduced = false }) {
  const cvRef = useRef(null);
  const rafRef = useRef(0);

  useEffect(() => {
    const cv = cvRef.current;
    if (!cv) return;
    const ctx = cv.getContext("2d");
    const pal = palette(dark);
    const isMobile = typeof window !== "undefined" && window.matchMedia("(max-width: 640px)").matches;
    const N = pointCount != null ? pointCount : mini ? (isMobile ? 900 : 1200) : (isMobile ? 1500 : 2600);

    let W, H, CX, CY, R;
    function size() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = cv.getBoundingClientRect();
      W = Math.max(1, rect.width) * dpr;
      H = Math.max(1, rect.height) * dpr;
      cv.width = W; cv.height = H;
      CX = W * 0.5;
      CY = H * (mini ? 0.5 : 0.54);
      R = Math.min(W, H) * (mini ? 0.34 : 0.30);
    }
    size();
    const ro = new ResizeObserver(size);
    ro.observe(cv);

    // particle shell with clustered hot bands
    const pts = [];
    const ga = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < N; i++) {
      const y = 1 - (i / (N - 1)) * 2, r = Math.sqrt(1 - y * y), th = ga * i;
      const x = Math.cos(th) * r, z = Math.sin(th) * r;
      const n = Math.sin(x * 3.1 + 1.2) * Math.sin(y * 4.3 - 0.7) * Math.sin(z * 2.7 + 2.1)
        + 0.5 * Math.sin(x * 7.3) * Math.sin(z * 6.1);
      pts.push([x, y, z, n, Math.random()]);
    }

    // inner icosahedron core
    const tgr = (1 + Math.sqrt(5)) / 2;
    const V = [[-1, tgr, 0], [1, tgr, 0], [-1, -tgr, 0], [1, -tgr, 0], [0, -1, tgr], [0, 1, tgr], [0, -1, -tgr], [0, 1, -tgr], [tgr, 0, -1], [tgr, 0, 1], [-tgr, 0, -1], [-tgr, 0, 1]]
      .map((v) => { const l = Math.hypot(...v); return v.map((c) => c / l); });
    const E = [];
    for (let i = 0; i < V.length; i++) for (let j = i + 1; j < V.length; j++)
      if (Math.hypot(V[i][0] - V[j][0], V[i][1] - V[j][1], V[i][2] - V[j][2]) < 1.1) E.push([i, j]);

    // debris disc
    const disc = [];
    const discN = mini ? 320 : 750;
    for (let i = 0; i < discN; i++)
      disc.push([Math.random() * 6.283, 1.15 + Math.pow(Math.random(), 0.7) * 0.9, (Math.random() - 0.5) * 0.16, Math.random()]);

    // orbit ellipses + data packets travelling on them
    const orbits = [
      { s: 1.55, k: 0.30, rz: -0.32, a: 0.20 },
      { s: 1.95, k: 0.26, rz: 0.48, a: 0.11 },
      { s: 1.32, k: 0.34, rz: 0.08, a: 0.15 },
    ];
    const packets = orbits.map((o, i) => ({ o, th: Math.random() * 6.283, v: 0.012 + i * 0.004 }));

    const tilt = 0.42;
    function rot(p, ry, rx) {
      const cy = Math.cos(ry), sy = Math.sin(ry);
      const x = p[0] * cy + p[2] * sy, z = -p[0] * sy + p[2] * cy, y = p[1];
      const cx = Math.cos(rx), sx = Math.sin(rx);
      return [x, y * cx - z * sx, y * sx + z * cx];
    }
    function ellipsePoint(o, th) {
      const ex = Math.cos(th) * R * o.s, ey = Math.sin(th) * R * o.s * o.k;
      const c = Math.cos(o.rz), s = Math.sin(o.rz);
      return [CX + ex * c - ey * s, CY + ex * s + ey * c];
    }

    let T = 0;
    function draw(advance) {
      if (advance) T += 0.0045;
      ctx.globalCompositeOperation = "source-over";
      ctx.clearRect(0, 0, W, H);

      // orbits
      for (const o of orbits) {
        ctx.save(); ctx.translate(CX, CY); ctx.rotate(o.rz); ctx.scale(1, o.k);
        ctx.strokeStyle = pal.orbit(o.a); ctx.lineWidth = Math.max(1, W / 1800);
        ctx.beginPath(); ctx.arc(0, 0, R * o.s, 0, 6.283); ctx.stroke();
        ctx.restore();
      }

      if (pal.additive) ctx.globalCompositeOperation = "lighter";

      // data packets on orbits (comets with tails)
      for (const pk of packets) {
        if (advance) pk.th += pk.v;
        for (let tail = 0; tail < 7; tail++) {
          const [px, py] = ellipsePoint(pk.o, pk.th - tail * 0.035);
          const a = (1 - tail / 7) * 0.8;
          ctx.fillStyle = pal.comet(a);
          ctx.beginPath(); ctx.arc(px, py, (3 - tail * 0.3) * (W / 1800), 0, 7); ctx.fill();
        }
      }

      // debris disc
      for (const d of disc) {
        const a0 = d[0] + T * 0.55;
        const p = rot([Math.cos(a0) * d[1], d[2], Math.sin(a0) * d[1]], 0, tilt);
        const depth = (p[2] + 2) / 4;
        const tw = 0.4 + 0.6 * Math.abs(Math.sin(T * 3 + d[3] * 12));
        const warm = d[3] > 0.35;
        ctx.fillStyle = warm
          ? pal.discWarm(150 + (40 * tw | 0), (0.07 + depth * 0.4) * tw)
          : pal.discCool((0.05 + depth * 0.25) * tw);
        const s = (0.8 + depth * 2.2) * (W / 1800);
        ctx.fillRect(CX + p[0] * R, CY + p[1] * R, s, s);
      }

      // inner wireframe core
      const CORE = R * 0.5, pv = V.map((v) => rot(v, -T * 1.6, tilt + 0.2));
      ctx.lineWidth = Math.max(1, W / 2000);
      for (const [i, j] of E) {
        const a = pv[i], b = pv[j], depth = ((a[2] + b[2]) / 2 + 1) / 2;
        ctx.strokeStyle = pal.coreLine(0.05 + depth * 0.4);
        ctx.beginPath();
        ctx.moveTo(CX + a[0] * CORE, CY + a[1] * CORE);
        ctx.lineTo(CX + b[0] * CORE, CY + b[1] * CORE);
        ctx.stroke();
      }
      for (const p of pv) {
        const depth = (p[2] + 1) / 2;
        ctx.fillStyle = pal.coreDot(0.15 + depth * 0.6);
        ctx.beginPath(); ctx.arc(CX + p[0] * CORE, CY + p[1] * CORE, (1.4 + depth * 1.6) * (W / 1800), 0, 7); ctx.fill();
      }

      // particle shell: hot particles drawn twice (bloom + core)
      const drawn = [];
      for (const p of pts) drawn.push([...rot(p, T, tilt), p[3], p[4]]);
      drawn.sort((a, b) => a[2] - b[2]);
      const scale = W / 1800;
      for (const [x, y, z, n, seed] of drawn) {
        const depth = (z + 1) / 2;
        const px = CX + x * R, py = CY + y * R;
        const tw = 0.55 + 0.45 * Math.sin(T * 4 + seed * 25);
        if (n > 0.28) {
          const a = (0.08 + depth * 0.85) * tw;
          ctx.fillStyle = pal.warmBloom(a * 0.25);
          ctx.beginPath(); ctx.arc(px, py, (3.2 + depth * 4.5) * scale, 0, 7); ctx.fill();
          ctx.fillStyle = pal.warmCore(170 + (50 * tw | 0), a);
          ctx.beginPath(); ctx.arc(px, py, (1 + depth * 2.2) * scale, 0, 7); ctx.fill();
        } else {
          ctx.fillStyle = pal.cool((0.04 + depth * 0.4) * (0.5 + 0.5 * tw));
          ctx.beginPath(); ctx.arc(px, py, (0.7 + depth * 1.4) * scale, 0, 7); ctx.fill();
        }
      }

      // rotating scan sweep across the globe
      ctx.save();
      ctx.beginPath(); ctx.arc(CX, CY, R * 1.02, 0, 7); ctx.clip();
      const sa = T * 2.2;
      const gx = Math.cos(sa), gy = Math.sin(sa);
      const sweep = ctx.createLinearGradient(CX - gx * R, CY - gy * R, CX + gx * R, CY + gy * R);
      sweep.addColorStop(0.46, pal.sweep[0]);
      sweep.addColorStop(0.5, pal.sweep[1]);
      sweep.addColorStop(0.54, pal.sweep[2]);
      ctx.fillStyle = sweep; ctx.fillRect(CX - R, CY - R, R * 2, R * 2);
      ctx.restore();

      // warm rim glow
      const g = ctx.createRadialGradient(CX + R * 0.35, CY + R * 0.25, R * 0.2, CX, CY, R * 1.5);
      g.addColorStop(0, pal.rim);
      g.addColorStop(1, "rgba(0,0,0,0)");
      ctx.globalCompositeOperation = "source-over";
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    }

    if (reduced) {
      // Static frame — no animation loop.
      draw(false);
    } else {
      const loop = () => { draw(true); rafRef.current = requestAnimationFrame(loop); };
      rafRef.current = requestAnimationFrame(loop);
    }

    return () => { cancelAnimationFrame(rafRef.current); ro.disconnect(); };
  }, [dark, mini, pointCount, reduced]);

  return (
    <canvas
      ref={cvRef}
      style={{ position: "absolute", inset: 0, width: "100%", height: "100%", display: "block" }}
      aria-hidden="true"
    />
  );
}
