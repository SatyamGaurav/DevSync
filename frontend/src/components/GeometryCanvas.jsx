import React, { useEffect, useRef } from 'react';

export function GeometryCanvas() {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext('2d');
    const phi = (1 + Math.sqrt(5)) / 2;
    const rawVertices = [
      [0, -1, -phi], [0, -1, phi], [0, 1, -phi], [0, 1, phi],
      [-1, -phi, 0], [-1, phi, 0], [1, -phi, 0], [1, phi, 0],
      [-phi, 0, -1], [-phi, 0, 1], [phi, 0, -1], [phi, 0, 1]
    ];
    const norm = Math.sqrt(1 + phi * phi);
    const vertices = rawVertices.map(point => point.map(value => value / norm));

    const edges = [];
    for (let i = 0; i < vertices.length; i++) {
      for (let j = i + 1; j < vertices.length; j++) {
        const d2 = vertices[i].reduce((s, v, k) => s + (v - vertices[j][k]) ** 2, 0);
        if (d2 < 1.2) edges.push([i, j]);
      }
    }

    const faces = [];
    for (let i = 0; i < vertices.length; i++) {
      for (let j = i + 1; j < vertices.length; j++) {
        for (let k = j + 1; k < vertices.length; k++) {
          if (
            edges.some(e => e[0] === i && e[1] === j) &&
            edges.some(e => e[0] === i && e[1] === k) &&
            edges.some(e => e[0] === j && e[1] === k)
          ) {
            faces.push([i, j, k]);
          }
        }
      }
    }

    let w = 550, h = 550, ratio = 1;
    const resize = () => {
      const box = canvas.getBoundingClientRect();
      w = Math.max(box.width, 1);
      h = Math.max(box.height, 1);
      ratio = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(w * ratio);
      canvas.height = Math.round(h * ratio);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    };

    resize();
    window.addEventListener('resize', resize, { passive: true });

    let animationFrameId;
    const draw = (time = 0) => {
      ctx.clearRect(0, 0, w, h);
      const t = time * 0.00019;
      const ax = 0.33 + t * 0.68, ay = -0.49 + t, az = 0.14 + Math.sin(t * 0.7) * 0.14;

      const points = vertices.map(([x, y, z]) => {
        let Y = y * Math.cos(ax) - z * Math.sin(ax);
        let Z = y * Math.sin(ax) + z * Math.cos(ax);
        const X = x * Math.cos(ay) + Z * Math.sin(ay);
        Z = -x * Math.sin(ay) + Z * Math.cos(ay);
        const xx = X * Math.cos(az) - Y * Math.sin(az);
        const yy = X * Math.sin(az) + Y * Math.cos(az);
        const perspective = 3.7 / (3.7 - Z * 0.52);
        const scale = Math.min(w, h) * 0.315;
        return {
          x: w / 2 + xx * scale * perspective,
          y: h * 0.455 + yy * scale * perspective,
          z: Z
        };
      });

      // Translucent faces
      faces
        .map(face => ({ face, depth: face.reduce((sum, idx) => sum + points[idx].z, 0) / 3 }))
        .sort((a, b) => a.depth - b.depth)
        .forEach(({ face, depth }) => {
          ctx.beginPath();
          face.forEach((id, index) =>
            index ? ctx.lineTo(points[id].x, points[id].y) : ctx.moveTo(points[id].x, points[id].y)
          );
          ctx.closePath();
          ctx.fillStyle = depth > 0 ? `rgba(63, 68, 64, ${(0.013 + depth * 0.022).toFixed(3)})` : 'rgba(80,84,80,0.006)';
          ctx.fill();
        });

      // Wireframe edges with depth sorting
      edges
        .map(edge => ({ edge, depth: (points[edge[0]].z + points[edge[1]].z) / 2 }))
        .sort((a, b) => a.depth - b.depth)
        .forEach(({ edge, depth }) => {
          const a = points[edge[0]], b = points[edge[1]];
          const front = depth > 0;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.lineWidth = front ? 1.55 : 1;
          ctx.strokeStyle = front ? `rgba(46, 52, 48, ${Math.min(0.65, 0.34 + depth * 0.3)})` : 'rgba(74,80,75,0.17)';
          ctx.stroke();
        });

      // Vertices
      points.forEach(p => {
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.z > 0 ? 3.1 : 2.25, 0, Math.PI * 2);
        ctx.fillStyle = p.z > 0 ? 'rgba(32,38,34,0.83)' : 'rgba(91,97,91,0.29)';
        ctx.fill();
      });

      // Center core
      ctx.beginPath();
      ctx.arc(w / 2, h * 0.455, 4.8, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(39,44,41,0.82)';
      ctx.fill();

      animationFrameId = requestAnimationFrame(draw);
    };

    animationFrameId = requestAnimationFrame(draw);

    return () => {
      window.removeEventListener('resize', resize);
      cancelAnimationFrame(animationFrameId);
    };
  }, []);

  return <canvas ref={canvasRef} id="geometryCanvas" className="hero-canvas" aria-hidden="true" />;
}
