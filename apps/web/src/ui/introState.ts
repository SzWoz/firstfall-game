/** Whether the intro already played in this page load (it plays once per load). */
let played = false;

export function shouldPlayIntro(): boolean {
  return !played;
}

export function markIntroSeen(): void {
  played = true;
}
