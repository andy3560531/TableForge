/** Keep one player per room and retry autoplay after the next user gesture if needed. */
export function createBackgroundMusic(audio: HTMLAudioElement, gestures: Document) {
  audio.loop = true;
  let active = false;
  let source = '';
  let generation = 0;
  let waitingForGesture = false;

  const removeRetry = () => {
    if (!waitingForGesture) return;
    waitingForGesture = false;
    gestures.removeEventListener('pointerdown', retry, true);
    gestures.removeEventListener('keydown', retry, true);
  };
  const play = () => {
    if (!active) return;
    const attempt = generation;
    void audio.play().then(() => {
      if (attempt === generation) removeRetry();
    }).catch((error: unknown) => {
      if (!active || attempt !== generation || !(error instanceof DOMException) || error.name !== 'NotAllowedError' || waitingForGesture) return;
      waitingForGesture = true;
      gestures.addEventListener('pointerdown', retry, true);
      gestures.addEventListener('keydown', retry, true);
    });
  };
  function retry() { removeRetry(); play(); }

  return {
    update(playing: boolean, url: string) {
      if (!playing) {
        if (active) { active = false; generation++; audio.pause(); audio.currentTime = 0; removeRetry(); }
        return;
      }
      if (active && source === url) return;
      active = true;
      generation++;
      removeRetry();
      if (source !== url) { source = url; audio.src = url; }
      play();
    },
    dispose() { active = false; generation++; removeRetry(); audio.pause(); audio.removeAttribute('src'); audio.load(); },
  };
}
