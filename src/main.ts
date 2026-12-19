// Boot: SDK init on the loading screen, dev-time track validation, then the game.
import './ui/styles.css';
import { crazy } from './platform/crazy';
import { storage } from './platform/storage';
import { TRACKS } from './data/tracks';
import { assertTracksValid } from './track/validate';
import { Game } from './game/Game';

function setLoading(frac: number, text: string): void {
  const fill = document.getElementById('loading-fill');
  const t = document.getElementById('loading-text');
  if (fill) fill.style.width = `${Math.round(frac * 100)}%`;
  if (t) t.textContent = text;
}

function fatal(err: unknown): void {
  const el = document.createElement('div');
  el.className = 'error-overlay';
  el.textContent = String(err instanceof Error ? `${err.message}\n\n${err.stack ?? ''}` : err);
  document.body.appendChild(el);
}

async function boot(): Promise<void> {
  setLoading(0.1, 'Connecting…');
  await crazy.init();
  crazy.loadingStart();
  setLoading(0.3, 'Loading save…');
  storage.load();
  if (import.meta.env.DEV) {
    // Fail loudly on invalid track data in development.
    setLoading(0.45, 'Validating circuits…');
    assertTracksValid(TRACKS);
  }
  setLoading(0.7, 'Preparing garage…');
  const params = new URLSearchParams(location.search);
  const game = new Game({
    canvas: document.getElementById('game-canvas') as HTMLCanvasElement,
    uiRoot: document.getElementById('ui-root') as HTMLElement,
    autopilot: params.has('autopilot'),
  });
  if (params.has('autotest')) (window as unknown as { __gp: Game }).__gp = game;
  game.start();
  setLoading(1, 'Ready');
  crazy.loadingStop();
  setTimeout(() => document.getElementById('loading-screen')?.classList.add('hidden'), 150);
}

boot().catch((e) => {
  console.error(e);
  crazy.loadingStop();
  fatal(e);
});
