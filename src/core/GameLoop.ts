import { Config } from './Config';
import type { Time } from './Time';

/**
 * Fixed-timestep loop (60 Hz physics) + variable-rate rendering.
 * fixedUpdate may run 0..N times per rendered frame.
 */
export class GameLoop {
  private accumulator = 0;
  private last = 0;
  private rafId = 0;
  private running = false;
  private prevRaf = 0;
  /** 0 = no limit. Frames (physics + picture) are skipped to stay at this rate: less heat and battery use. */
  maxFps = 0;

  constructor(
    private time: Time,
    private fixedUpdate: (dt: number) => void,
    private render: (dt: number, alpha: number) => void,
  ) {}

  start(): void {
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    this.prevRaf = 0;
    this.rafId = requestAnimationFrame(this.tick);
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.rafId);
  }

  private tick = (now: number): void => {
    if (!this.running) return;
    this.rafId = requestAnimationFrame(this.tick);
    // FPS cap: a frame is drawn when it is at most half a screen refresh early. On a 120 / 144 Hz screen the old fixed 2 ms rule skipped one
    // frame too many and a 60 FPS cap gave only 48 FPS (which also looked like a slow PC to the auto graphics).
    const refresh = this.prevRaf > 0 ? Math.min(now - this.prevRaf, 50) : 0;
    this.prevRaf = now;
    if (this.maxFps > 0 && now - this.last < 1000 / this.maxFps - Math.max(2, refresh / 2)) return;

    // the rAF time stamp can be older than start() (long first frame): never a negative frame
    const frame = Math.max(0, Math.min((now - this.last) / 1000, Config.loop.maxFrameTime));
    this.last = now;
    this.time.advance(frame);

    const step = Config.loop.fixedStep;
    this.accumulator += frame;
    let steps = 0;
    while (this.accumulator >= step && steps < Config.loop.maxSubSteps) {
      this.fixedUpdate(step);
      this.time.fixedSteps++;
      this.accumulator -= step;
      steps++;
    }
    // Spiral-of-death protection: drop leftover time.
    if (steps === Config.loop.maxSubSteps) this.accumulator = 0;

    // alpha = how far we are between the last two physics steps (0..1), used to interpolate visuals.
    this.render(frame, this.accumulator / step);
  };
}
