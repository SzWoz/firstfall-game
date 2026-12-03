const SEEN_KEY = 'firstfall.introSeen';

/** Whether the intro should play: once per browser session. */
export function shouldPlayIntro(): boolean {
  try {
    return sessionStorage.getItem(SEEN_KEY) !== '1';
  } catch {
    return true;
  }
}

export function markIntroSeen(): void {
  try {
    sessionStorage.setItem(SEEN_KEY, '1');
  } catch {
    // private mode: the intro just plays again next time
  }
}
