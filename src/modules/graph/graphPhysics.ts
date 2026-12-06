import { GraphEdge, GraphNode, GraphSettings } from './graphTypes';

export interface GraphCamera {
  x: number; // world x at center of viewport
  y: number; // world y at center of viewport
  zoom: number;
}

export function screenToWorld(
  screenX: number,
  screenY: number,
  viewportW: number,
  viewportH: number,
  camera: GraphCamera
): { x: number; y: number } {
  return {
    x: (screenX - viewportW / 2) / camera.zoom + camera.x,
    y: (screenY - viewportH / 2) / camera.zoom + camera.y,
  };
}

export function worldToScreen(
  worldX: number,
  worldY: number,
  viewportW: number,
  viewportH: number,
  camera: GraphCamera
): { x: number; y: number } {
  return {
    x: (worldX - camera.x) * camera.zoom + viewportW / 2,
    y: (worldY - camera.y) * camera.zoom + viewportH / 2,
  };
}

/**
 * Finds the topmost node under a given world coordinate with generous hit padding for smooth UX.
 */
export function findNodeAtPoint(
  nodes: GraphNode[],
  worldX: number,
  worldY: number,
  zoom: number,
  nodeSizeScale = 1.0
): GraphNode | null {
  const hitPadWorld = Math.max(4, 7 / Math.max(0.25, zoom));
  for (let i = nodes.length - 1; i >= 0; i--) {
    const n = nodes[i];
    const r = n.baseRadius * nodeSizeScale + hitPadWorld;
    const dx = worldX - n.x;
    const dy = worldY - n.y;
    if (dx * dx + dy * dy <= r * r) {
      return n;
    }
  }
  return null;
}

/**
 * Computes a clean camera framing all current nodes with comfortable breathing room.
 */
export function computeFitCamera(
  nodes: GraphNode[],
  viewportW: number,
  viewportH: number,
  padding = 72
): GraphCamera {
  if (!nodes || nodes.length === 0) {
    return { x: 0, y: 0, zoom: 1 };
  }
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (const n of nodes) {
    if (!Number.isFinite(n.x) || !Number.isFinite(n.y)) continue;
    if (n.x < minX) minX = n.x;
    if (n.x > maxX) maxX = n.x;
    if (n.y < minY) minY = n.y;
    if (n.y > maxY) maxY = n.y;
  }

  if (!Number.isFinite(minX)) {
    return { x: 0, y: 0, zoom: 1 };
  }

  const centerX = (minX + maxX) / 2;
  const centerY = (minY + maxY) / 2;
  const spanX = Math.max(120, maxX - minX);
  const spanY = Math.max(120, maxY - minY);

  const usableW = Math.max(180, viewportW - padding * 2);
  const usableH = Math.max(180, viewportH - padding * 2);

  const rawZoom = Math.min(usableW / spanX, usableH / spanY);
  const zoom = Math.max(0.28, Math.min(1.45, rawZoom));
  return { x: centerX, y: centerY, zoom };
}

export interface PhysicsForces {
  centerForce: number;
  repelForce: number;
  linkForce: number;
  linkDistance: number;
  nodeSizeScale: number;
}

/**
 * Smooth 60fps Obsidian-grade Force-Directed Graph Physics Engine.
 * Zero external dependencies, deterministic, supports live dragging & automatic cooling to 0% CPU.
 */
export class GraphSimulation {
  public nodes: GraphNode[] = [];
  public edges: GraphEdge[] = [];
  public alpha = 1.0;
  public readonly alphaMin = 0.006;
  public readonly alphaDecay = 0.032;
  public readonly velocityDecay = 0.78;

  private nodeMap = new Map<string, GraphNode>();

  constructor(nodes: GraphNode[] = [], edges: GraphEdge[] = []) {
    this.setGraph(nodes, edges, false);
  }

  /**
   * Updates nodes & edges while optionally preserving existing coordinates of nodes that remain in the graph
   * so toggling filters or sliders feels liquid-smooth instead of jumping!
   */
  public setGraph(nextNodes: GraphNode[], nextEdges: GraphEdge[], preservePositions = true) {
    const prevMap = this.nodeMap;
    const newMap = new Map<string, GraphNode>();

    this.nodes = nextNodes.map((n) => {
      const prev = preservePositions ? prevMap.get(n.id) : undefined;
      const hydrated: GraphNode = prev
        ? {
            ...n,
            x: Number.isFinite(prev.x) ? prev.x : n.x,
            y: Number.isFinite(prev.y) ? prev.y : n.y,
            vx: prev.vx * 0.4,
            vy: prev.vy * 0.4,
            fx: prev.fx ?? null,
            fy: prev.fy ?? null,
          }
        : { ...n };
      newMap.set(hydrated.id, hydrated);
      return hydrated;
    });

    this.nodeMap = newMap;
    this.edges = nextEdges.filter((e) => newMap.has(e.source) && newMap.has(e.target));
    this.reheat(preservePositions ? 0.45 : 0.85);
  }

  public reheat(targetAlpha = 0.75) {
    this.alpha = Math.max(this.alpha, Math.min(1.0, targetAlpha));
  }

  public isSettled(): boolean {
    return this.alpha <= this.alphaMin;
  }

  public pinNode(nodeId: string, x: number, y: number) {
    const node = this.nodeMap.get(nodeId);
    if (!node) return;
    node.fx = x;
    node.fy = y;
    node.x = x;
    node.y = y;
    node.vx = 0;
    node.vy = 0;
  }

  public unpinNode(nodeId: string) {
    const node = this.nodeMap.get(nodeId);
    if (!node) return;
    node.fx = null;
    node.fy = null;
  }

  /**
   * Advances simulation by one smooth frame step.
   * Returns total kinetic energy (useful for testing & idle detection).
   */
  public tick(forces: PhysicsForces | GraphSettings): number {
    const nodes = this.nodes;
    const nCount = nodes.length;
    if (nCount === 0) {
      this.alpha = 0;
      return 0;
    }

    const alpha = this.alpha;
    if (alpha <= this.alphaMin) {
      return 0;
    }

    const centerK = Math.max(0.01, forces.centerForce) * 0.045 * alpha;
    const repelStrength = Math.max(40, forces.repelForce) * 14 * alpha;
    const linkK = Math.max(0.02, forces.linkForce) * 0.16 * alpha;
    const baseLinkDist = Math.max(35, forces.linkDistance);
    const sizeScale = forces.nodeSizeScale || 1.0;

    // 1. Center gravity force (pulls nodes gently toward origin)
    for (let i = 0; i < nCount; i++) {
      const n = nodes[i];
      if (n.fx != null && n.fy != null) continue;
      // Root hub anchors softly near center
      const mult = n.kind === 'root' ? 2.4 : 1.0;
      n.vx -= n.x * centerK * mult;
      n.vy -= n.y * centerK * mult;
    }

    // 2. Pairwise Repulsion + Soft Collision Separation
    for (let i = 0; i < nCount; i++) {
      const a = nodes[i];
      const ra = a.baseRadius * sizeScale + 10;
      for (let j = i + 1; j < nCount; j++) {
        const b = nodes[j];
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let distSq = dx * dx + dy * dy;

        if (distSq < 0.01) {
          // Deterministic micro-jitter to prevent division by zero on coincident nodes
          const angle = ((i * 31 + j * 17) % 360) * (Math.PI / 180);
          dx = Math.cos(angle) * 0.5;
          dy = Math.sin(angle) * 0.5;
          distSq = 0.25;
        }

        // Cutoff at very large distances for stability & speed
        if (distSq < 950 * 950) {
          const dist = Math.sqrt(distSq);
          const softenedDistSq = distSq + 240;
          const force = repelStrength / softenedDistSq;
          const fx = (dx / dist) * force;
          const fy = (dy / dist) * force;

          if (a.fx == null) {
            a.vx -= fx;
            a.vy -= fy;
          }
          if (b.fx == null) {
            b.vx += fx;
            b.vy += fy;
          }

          // Soft non-overlapping collision radius
          const minSep = ra + b.baseRadius * sizeScale + 18;
          if (dist < minSep) {
            const overlap = ((minSep - dist) / dist) * 0.32;
            const ox = dx * overlap;
            const oy = dy * overlap;
            if (a.fx == null) {
              a.x -= ox;
              a.y -= oy;
            }
            if (b.fx == null) {
              b.x += ox;
              b.y += oy;
            }
          }
        }
      }
    }

    // 3. Spring Link Forces
    const edges = this.edges;
    for (let i = 0; i < edges.length; i++) {
      const e = edges[i];
      const s = this.nodeMap.get(e.source);
      const t = this.nodeMap.get(e.target);
      if (!s || !t) continue;

      const dx = t.x - s.x;
      const dy = t.y - s.y;
      const dist = Math.sqrt(dx * dx + dy * dy) || 0.001;

      const kindDistMult =
        e.kind === 'chapter'
          ? 1.12
          : e.kind === 'hierarchy'
            ? 1.08
            : e.kind === 'mention'
              ? 1.32
              : 1.0;
      const desiredDist = baseLinkDist * kindDistMult;
      const displacement = dist - desiredDist;
      const strength = linkK * (e.weight || 1.0);

      // Weight movement inversely by degree so high-degree hubs feel stable and grounded
      const sWeight = 1 / (1 + s.degree * 0.14);
      const tWeight = 1 / (1 + t.degree * 0.14);
      const totalW = sWeight + tWeight;

      const f = (displacement * strength) / dist;
      const fx = dx * f;
      const fy = dy * f;

      if (s.fx == null) {
        s.vx += fx * (sWeight / totalW) * 2;
        s.vy += fy * (sWeight / totalW) * 2;
      }
      if (t.fx == null) {
        t.vx -= fx * (tWeight / totalW) * 2;
        t.vy -= fy * (tWeight / totalW) * 2;
      }
    }

    // 4. Velocity damping + position integration with max speed clamp
    let kinetic = 0;
    const maxSpeed = 28;
    for (let i = 0; i < nCount; i++) {
      const n = nodes[i];
      if (n.fx != null && n.fy != null) {
        n.x = n.fx;
        n.y = n.fy;
        n.vx = 0;
        n.vy = 0;
        continue;
      }
      n.vx *= this.velocityDecay;
      n.vy *= this.velocityDecay;

      const speed = Math.sqrt(n.vx * n.vx + n.vy * n.vy);
      if (speed > maxSpeed) {
        const scale = maxSpeed / speed;
        n.vx *= scale;
        n.vy *= scale;
      }

      n.x += n.vx;
      n.y += n.vy;
      kinetic += n.vx * n.vx + n.vy * n.vy;
    }

    // Cool down smoothly
    this.alpha = Math.max(0, this.alpha * (1 - this.alphaDecay));
    if (this.alpha < this.alphaMin) {
      this.alpha = 0;
    }

    return kinetic;
  }

  /**
   * Runs N ticks synchronously (used for instant warm-start layout on first mount & unit tests).
   */
  public warmup(steps: number, forces: PhysicsForces | GraphSettings) {
    for (let i = 0; i < steps; i++) {
      if (this.isSettled()) break;
      this.tick(forces);
    }
  }
}
