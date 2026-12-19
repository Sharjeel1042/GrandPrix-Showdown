// Minimal finite state machine with enter/exit hooks and a transition log (useful in tests).
export class StateMachine<S extends string> {
  private current: S;
  private readonly enter = new Map<S, () => void>();
  private readonly exit = new Map<S, () => void>();
  readonly history: S[] = [];

  constructor(initial: S) {
    this.current = initial;
    this.history.push(initial);
  }

  get state(): S {
    return this.current;
  }

  onEnter(s: S, fn: () => void): void {
    this.enter.set(s, fn);
  }

  onExit(s: S, fn: () => void): void {
    this.exit.set(s, fn);
  }

  set(next: S): void {
    if (next === this.current) return;
    this.exit.get(this.current)?.();
    this.current = next;
    if (this.history.length > 64) this.history.shift();
    this.history.push(next);
    this.enter.get(next)?.();
  }

  is(...states: S[]): boolean {
    return states.includes(this.current);
  }
}
