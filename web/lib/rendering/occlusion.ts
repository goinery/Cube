import { type Box2, Matrix4, Vector3 } from 'three';

/** Conservative low-resolution depth coverage, including unions of caps.
 * A cell is covered only if ALL four corners lie inside an opaque polygon;
 * even a subpixel gap keeps the cell open. No visibility depends on a timer.
 */
export class OcclusionCoverage {
  private readonly size = 96;
  private readonly depth = new Float64Array(this.size * this.size);
  private readonly starts = new Float64Array(this.size);
  private readonly ends = new Float64Array(this.size);
  private readonly projected: Vector3[] = [];
  private readonly point = new Vector3();
  private readonly matrix = new Matrix4();

  reset(matrix: Matrix4) {
    this.matrix.copy(matrix);
    this.depth.fill(Infinity);
  }

  add(polygon: Vector3[], viewportBounds?: Box2) {
    let minX = Infinity,
      maxX = -Infinity,
      minY = Infinity,
      maxY = -Infinity;
    for (let i = 0; i < polygon.length; i++) {
      const p = (this.projected[i] ??= new Vector3())
        .copy(polygon[i])
        .applyMatrix4(this.matrix);
      if (p.z <= -1 || p.z >= 1) {
        // Crossing a clip plane makes the projected extent unsuitable for binning.
        viewportBounds?.min.set(0, 0);
        viewportBounds?.max.set(1, 1);
        return;
      }
      p.x = ((p.x + 1) * this.size) / 2;
      p.y = ((p.y + 1) * this.size) / 2;
      minX = Math.min(minX, p.x);
      maxX = Math.max(maxX, p.x);
      minY = Math.min(minY, p.y);
      maxY = Math.max(maxY, p.y);
    }
    viewportBounds?.min.set(minX / this.size, minY / this.size);
    viewportBounds?.max.set(maxX / this.size, maxY / this.size);
    const count = polygon.length;
    const a = this.projected[0],
      b = this.projected[Math.floor(count / 3)],
      c = this.projected[Math.floor((count * 2) / 3)];
    const dx = b.x - a.x,
      dy = b.y - a.y,
      ex = c.x - a.x,
      ey = c.y - a.y;
    const determinant = dx * ey - dy * ex;
    if (Math.abs(determinant) < 1e-9) return;
    const sign = Math.sign(determinant);
    const zx = ((b.z - a.z) * ey - (c.z - a.z) * dy) / determinant;
    const zy = (dx * (c.z - a.z) - ex * (b.z - a.z)) / determinant;
    const left = Math.max(0, Math.ceil(minX)),
      right = Math.min(this.size, Math.floor(maxX)) - 1;
    const bottom = Math.max(0, Math.ceil(minY));
    const top = Math.min(this.size, Math.floor(maxY));
    if (left > right || bottom >= top) return;
    this.starts.fill(left, bottom, top);
    this.ends.fill(right, bottom, top);
    // A cell is entirely inside an edge when its least-covered corner is inside.
    // Calculate each edge's halfspace once, then clip all affected row intervals.
    for (let i = 0; i < count; i++) {
      const p = this.projected[i],
        q = this.projected[(i + 1) % count];
      const nx = -(q.y - p.y) * sign,
        ny = (q.x - p.x) * sign;
      const insetY = Math.min(0, ny);
      if (nx > 0) {
        for (let y = bottom; y < top; y++) {
          const offset = ny * (y - p.y) + insetY;
          const x = p.x + (1e-7 - offset) / nx;
          this.starts[y] = Math.max(this.starts[y], Math.ceil(x + 1e-10));
        }
      } else if (nx < 0) {
        for (let y = bottom; y < top; y++) {
          const offset = ny * (y - p.y) + nx + insetY;
          const x = p.x + (1e-7 - offset) / nx;
          this.ends[y] = Math.min(this.ends[y], Math.floor(x - 1e-10));
        }
      } else {
        for (let y = bottom; y < top; y++)
          if (ny * (y - p.y) + insetY < 1e-7) this.ends[y] = left - 1;
      }
    }
    const farOffset = Math.max(0, zx) + Math.max(0, zy) + 1e-7;
    for (let y = bottom; y < top; y++) {
      const rowDepth = a.z + zy * (y - a.y) + farOffset;
      const row = y * this.size;
      for (let x = this.starts[y]; x <= this.ends[y]; x++) {
        const far = rowDepth + zx * (x - a.x);
        const index = row + x;
        this.depth[index] = Math.min(this.depth[index], far);
      }
    }
  }

  occludes(bounds: Vector3[]) {
    let minX = Infinity,
      maxX = -Infinity,
      minY = Infinity,
      maxY = -Infinity,
      near = Infinity;
    for (let i = 0; i < bounds.length; i++) {
      const p = this.point.copy(bounds[i]).applyMatrix4(this.matrix);
      if (p.z <= -1 || p.z >= 1) return false;
      const x = ((p.x + 1) * this.size) / 2,
        y = ((p.y + 1) * this.size) / 2;
      // If the first corner is exposed, the remaining seven projections and
      // the full rectangle scan cannot hide this component.
      if (
        i === 0 &&
        x >= 0 &&
        x < this.size &&
        y >= 0 &&
        y < this.size &&
        this.depth[Math.floor(y) * this.size + Math.floor(x)] >= p.z - 1e-6
      )
        return false;
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
      near = Math.min(near, p.z);
    }
    const left = Math.max(0, Math.floor(minX)),
      right = Math.min(this.size - 1, Math.floor(maxX));
    const bottom = Math.max(0, Math.floor(minY)),
      top = Math.min(this.size - 1, Math.floor(maxY));
    if (left > right || bottom > top) return false;
    for (let y = bottom; y <= top; y++)
      for (let x = left; x <= right; x++)
        if (this.depth[y * this.size + x] >= near - 1e-6) return false;
    return true;
  }
}
