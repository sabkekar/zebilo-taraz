export type PollIntervalMinutes = 1 | 3 | 5 | 15;

export interface BackgroundMonitorSettings {
  enabled: boolean;
  intervalMinutes: PollIntervalMinutes;
  soundAlert: boolean;
}

export const BG_MONITOR_STORAGE_KEY = 'taraz_bg_monitor_v1';

export const DEFAULT_BG_MONITOR_SETTINGS: BackgroundMonitorSettings = {
  enabled: true,
  intervalMinutes: 3,
  soundAlert: true,
};

interface TarazNativeBridge {
  isIgnoringBatteryOptimizations?: () => boolean;
  requestIgnoreBatteryOptimizations?: () => void;
  openAppNotificationSettings?: () => void;
  openAppDetailsSettings?: () => void;
  showOrderNotification?: (title: string, body: string, orderId: number) => void;
}

function getNativeBridge(): TarazNativeBridge | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as { TarazNative?: TarazNativeBridge };
  return win.TarazNative ?? null;
}

export function hasNativeBackgroundBridge(): boolean {
  return getNativeBridge() !== null;
}

export function isIgnoringBatteryOptimizations(): boolean | null {
  const bridge = getNativeBridge();
  if (!bridge?.isIgnoringBatteryOptimizations) return null;
  try {
    return Boolean(bridge.isIgnoringBatteryOptimizations());
  } catch {
    return null;
  }
}

export function requestIgnoreBatteryOptimizations(): boolean {
  const bridge = getNativeBridge();
  if (!bridge?.requestIgnoreBatteryOptimizations) return false;
  try {
    bridge.requestIgnoreBatteryOptimizations();
    return true;
  } catch {
    return false;
  }
}

export function openAppNotificationSettings(): boolean {
  const bridge = getNativeBridge();
  if (!bridge?.openAppNotificationSettings) return false;
  try {
    bridge.openAppNotificationSettings();
    return true;
  } catch {
    return false;
  }
}

export function openAppDetailsSettings(): boolean {
  const bridge = getNativeBridge();
  if (!bridge?.openAppDetailsSettings) return false;
  try {
    bridge.openAppDetailsSettings();
    return true;
  } catch {
    return false;
  }
}

export function showNativeOrderNotification(title: string, body: string, orderId = 0): boolean {
  const bridge = getNativeBridge();
  if (!bridge?.showOrderNotification) return false;
  try {
    bridge.showOrderNotification(title, body, orderId);
    return true;
  } catch {
    return false;
  }
}

export function loadBackgroundMonitorSettings(): BackgroundMonitorSettings {
  try {
    const raw = localStorage.getItem(BG_MONITOR_STORAGE_KEY);
    if (!raw) return DEFAULT_BG_MONITOR_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<BackgroundMonitorSettings>;
    const validIntervals: PollIntervalMinutes[] = [1, 3, 5, 15];
    const interval = validIntervals.includes(parsed.intervalMinutes as PollIntervalMinutes)
      ? (parsed.intervalMinutes as PollIntervalMinutes)
      : DEFAULT_BG_MONITOR_SETTINGS.intervalMinutes;
    return {
      enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : true,
      intervalMinutes: interval,
      soundAlert: typeof parsed.soundAlert === 'boolean' ? parsed.soundAlert : true,
    };
  } catch {
    return DEFAULT_BG_MONITOR_SETTINGS;
  }
}

export function saveBackgroundMonitorSettings(settings: BackgroundMonitorSettings): void {
  try {
    localStorage.setItem(BG_MONITOR_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage write errors
  }
}

export function playOrderAlertChime(): void {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const notes = [
      { freq: 659.25, start: 0, duration: 0.14 },
      { freq: 880.0, start: 0.15, duration: 0.22 },
    ];

    for (const note of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(note.freq, now + note.start);
      gain.gain.setValueAtTime(0.0001, now + note.start);
      gain.gain.exponentialRampToValueAtTime(0.14, now + note.start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + note.start + note.duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + note.start);
      osc.stop(now + note.start + note.duration + 0.02);
    }

    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 600);
  } catch {
    // Ignore audio context errors when browser blocks autoplay
  }
}
