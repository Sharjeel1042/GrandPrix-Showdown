// CrazyGames HTML5 SDK v3 wrapper. Every call is guarded: the SDK may be missing (blocked/offline),
// and in the "disabled" environment (any non-CrazyGames host) every SDK method throws.
// Checked against docs.crazygames.com (sdk/intro, sdk/game, sdk/video-ads, sdk/data) on 2026-12-17:
//  - await SDK.init(); SDK.environment: 'local' | 'crazygames' | 'disabled'
//  - SDK.game.loadingStart/loadingStop/gameplayStart/gameplayStop/happytime
//  - SDK.ad.requestAd('midgame', { adStarted, adFinished, adError(error: { code, message }) })
//    (if adError is omitted adFinished is called instead; codes: adsDisabled, unfilled, adblock, adCooldown, other)
//  - SDK.data.getItem/setItem/removeItem/clear: synchronous, 1 MB limit
//  - SDK.game.settings.muteAudio + addSettingsChangeListener: muteAudio overrides in-game audio settings

/* eslint-disable @typescript-eslint/no-explicit-any */
type Env = 'local' | 'crazygames' | 'disabled' | 'none';

interface AdHooks {
  /** Called when the ad actually starts: mute audio and pause. */
  onStart(): void;
  /** Called when the ad finished or failed: restore audio and continue. */
  onEnd(): void;
}

class CrazyWrapper {
  env: Env = 'none';
  private sdk: any = null;
  private gameplay = false;
  private loading = false;
  private settingsListeners: ((muted: boolean) => void)[] = [];
  /** Muted by the platform (SDK.game.settings.muteAudio). */
  platformMuted = false;

  get enabled(): boolean {
    return this.env === 'local' || this.env === 'crazygames';
  }

  async init(): Promise<void> {
    try {
      const sdk = (window as any).CrazyGames?.SDK;
      if (!sdk) { this.env = 'none'; return; }
      const timeout = new Promise<void>((resolve) => setTimeout(resolve, 9000));
      await Promise.race([sdk.init(), timeout]);
      const env = sdk.environment as Env;
      this.env = env === 'local' || env === 'crazygames' ? env : env === 'disabled' ? 'disabled' : 'none';
      if (this.enabled) {
        this.sdk = sdk;
        this.platformMuted = !!this.safe(() => sdk.game.settings?.muteAudio, false);
        this.safe(() => sdk.game.addSettingsChangeListener((s: any) => {
          this.platformMuted = !!s?.muteAudio;
          this.settingsListeners.forEach((l) => l(this.platformMuted));
        }), undefined);
      }
    } catch (e) {
      console.warn('[crazy] SDK init failed, continuing without it', e);
      this.env = 'none';
      this.sdk = null;
    }
  }

  private safe<T>(fn: () => T, fallback: T): T {
    if (!this.enabled || !this.sdk) return fallback;
    try {
      return fn();
    } catch (e) {
      console.warn('[crazy] SDK call failed', e);
      return fallback;
    }
  }

  onMuteChange(l: (muted: boolean) => void): void {
    this.settingsListeners.push(l);
  }

  loadingStart(): void {
    if (this.loading) return;
    this.loading = true;
    this.safe(() => this.sdk.game.loadingStart(), undefined);
  }

  loadingStop(): void {
    if (!this.loading) return;
    this.loading = false;
    this.safe(() => this.sdk.game.loadingStop(), undefined);
  }

  /** Player reached a playable state (after the countdown, on resume). Idempotent. */
  gameplayStart(): void {
    if (this.gameplay) return;
    this.gameplay = true;
    this.safe(() => this.sdk.game.gameplayStart(), undefined);
  }

  /** Any break: pause, menu, results, tab hidden, ad. Idempotent. */
  gameplayStop(): void {
    if (!this.gameplay) return;
    this.gameplay = false;
    this.safe(() => this.sdk.game.gameplayStop(), undefined);
  }

  get inGameplay(): boolean {
    return this.gameplay;
  }

  /** Only for real achievements (race win, track record). */
  happytime(): void {
    this.safe(() => this.sdk.game.happytime(), undefined);
  }

  /** Midgame ad between races. Resolves when the ad is over (or unavailable). Never rejects. */
  requestMidgameAd(hooks: AdHooks): Promise<void> {
    return new Promise((resolve) => {
      if (!this.enabled || !this.sdk) { resolve(); return; }
      let started = false;
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        if (started) hooks.onEnd();
        resolve();
      };
      try {
        this.sdk.ad.requestAd('midgame', {
          adStarted: () => { started = true; hooks.onStart(); },
          adFinished: () => finish(),
          adError: (error: { code?: string; message?: string }) => {
            console.info('[crazy] midgame ad not shown:', error?.code ?? error);
            finish();
          },
        });
      } catch (e) {
        console.warn('[crazy] requestAd failed', e);
        finish();
      }
      // Safety net: never block the game forever.
      setTimeout(() => { if (!started) finish(); }, 12000);
    });
  }

  /** Device type from the SDK's system info, falling back to media queries. */
  isMobile(): boolean {
    const t = this.safe(() => this.sdk.user?.systemInfo?.device?.type as string | undefined, undefined);
    if (t) return t === 'mobile' || t === 'tablet';
    return window.matchMedia?.('(pointer: coarse)').matches ?? false;
  }

  // ---- Data module (synchronous, mirrors localStorage). Throws if not enabled at submission.
  dataGet(key: string): string | null | undefined {
    if (!this.enabled || !this.sdk?.data) return undefined;
    try { return this.sdk.data.getItem(key); } catch (e) { console.warn('[crazy] data.getItem failed', e); return undefined; }
  }

  dataSet(key: string, value: string): boolean {
    if (!this.enabled || !this.sdk?.data) return false;
    try { this.sdk.data.setItem(key, value); return true; } catch (e) { console.warn('[crazy] data.setItem failed', e); return false; }
  }

  dataRemove(key: string): void {
    if (!this.enabled || !this.sdk?.data) return;
    try { this.sdk.data.removeItem(key); } catch { /* ignore */ }
  }
}

export const crazy = new CrazyWrapper();
