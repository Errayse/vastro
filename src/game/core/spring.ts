/** A value that swings back to zero after a push. */
export class Spring {
  x = 0;
  v = 0;
  /** `k` is stiffness, `c` damping. */
  constructor(public k: number, public c: number) {}
  update(dt: number) {
    // A long frame is cut into short steps: a stiff spring would fly apart in one.
    for (let left = Math.min(dt, 0.1); left > 1e-6; left -= 0.008) {
      const h = Math.min(left, 0.008);
      this.v += (-this.k * this.x - this.c * this.v) * h;
      this.x += this.v * h;
    }
    return this.x;
  }
  reset() {
    this.x = this.v = 0;
  }
}
