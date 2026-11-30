// Timings are on the local playback clock. The data channel and the RTP audio
// stream are independent, so an instruction acknowledgement cannot reopen audio.
const backchannel = /^(?:はい|ええ|うん|なるほど|そうですね)+$/u;
const directInterruption = /^(?:はい|ええ|うん)?(?:でも|ただ|あの)?(?:(?:ちょっと|少し|一旦|いったん)(?:待|まっ|止|とめ)|(?:費用|料金|価格|金額|条件)(?:は|を|って|だけ))/u;
const stopRequest = /^(?:待って|まって|止めて|とめて)(?:よ|ね|ください|下さい)?$/u;

export class Interruption {
  #setPlayback;
  #onInterrupt;
  #state = 'open';
  #voicedMs = 0;
  #activeSince = null;
  #micTurnStart = Infinity;
  #lastActive = -Infinity;
  #overlapAt = -Infinity;
  #voicedAt = -Infinity;
  #micAt = -Infinity;
  #remoteAt = -Infinity;
  #remoteQuietSince = null;
  #possibleReply = false;
  #sampleAt = -Infinity;
  #cutAt = -Infinity;
  #retryAt = -Infinity;
  #inputCaption = null;
  #outputCaption = null;
  #captionReply = false;
  #latestInputEnd = -Infinity;
  #latestOutputEnd = -Infinity;
  #maai = null;

  constructor({setPlayback, onInterrupt}) {
    this.#setPlayback = setPlayback;
    this.#onInterrupt = onInterrupt;
  }

  get suppressed() { return this.#state !== 'open'; }

  resumeAfterWait() {
    this.#micTurnStart = Infinity;
    this.#lastActive = this.#voicedAt = this.#micAt = this.#remoteAt = -Infinity;
    this.#sampleAt = this.#cutAt = this.#retryAt = -Infinity;
    this.#maai = null;
    this.#release();
  }

  prediction(score) {
    if (score === null || !this.#maai || score.at > this.#maai.at) this.#maai = score;
  }

  #assistantKeepsSpeaking(now) {
    const score = this.#maai;
    return score && score.at <= now && now - score.at <= 220 &&
      score.at >= this.#activeSince - 80 && score.assistant >= 0.65 && score.assistant > score.user;
  }

  #currentBackchannel(now) {
    const input = this.#inputCaption;
    return input?.isBackchannel && input.at >= this.#micTurnStart && now - input.at <= 650;
  }

  #probeDeadline() {
    const input = this.#inputCaption;
    // An unvoiced gap inside 「ちょっと待って」 can outlast an ordinary echo probe.
    const pendingRequest = input && Math.abs(input.at - this.#cutAt) <= 260 &&
      /^(?:はい|ええ)?(?:ちょっと|少し|一旦|いったん)$/u.test(input.text);
    return this.#cutAt + (pendingRequest ? 520 : 260);
  }

  #confirm(now) {
    if (this.#state === 'interrupted') return;
    if (this.#state === 'open') this.#setPlayback(false);
    this.#state = 'interrupted';
    this.#cutAt = now;
    this.#remoteQuietSince = null;
    this.#possibleReply = false;
    this.#onInterrupt();
  }

  #release() {
    this.#state = 'open';
    this.#voicedMs = 0;
    this.#activeSince = null;
    this.#overlapAt = -Infinity;
    this.#inputCaption = null;
    this.#outputCaption = null;
    this.#captionReply = false;
    this.#remoteQuietSince = null;
    this.#possibleReply = false;
    this.#setPlayback(true);
  }

  // Voicing from the microphone's existing pitch analysis distinguishes short
  // clicks from speech. Duck first, then check for a voice after speaker echo decays.
  observe({micActive, voiced, remoteActive}, now) {
    this.#captionReply = false;
    const elapsed = now - this.#sampleAt;
    const previousMicAt = this.#micAt;
    if (elapsed > 150 || now - this.#micAt > 180) this.#voicedMs = 0;
    if (elapsed > 150 || now - this.#lastActive > 180) this.#overlapAt = -Infinity;
    if (elapsed > 150 || now - this.#lastActive > 40) this.#activeSince = null;
    if (micActive) {
      if (elapsed > 150 || now - this.#lastActive > 180) this.#micTurnStart = now;
      this.#activeSince ??= now;
      this.#lastActive = now;
    }
    // After an echo probe, keep its cooldown while leakage continues. A
    // fresh stretch of microphone silence makes a new onset worth checking.
    if (now < this.#retryAt && elapsed <= 150 && now - Math.max(this.#lastActive, this.#cutAt) >= 180) {
      this.#retryAt = -Infinity;
    }
    this.#sampleAt = now;
    if (remoteActive && micActive && now - this.#remoteAt <= 120) {
      if (this.#state === 'open' && now - this.#overlapAt > 650) {
        // A brief overlap at the end of the caller's turn is a handoff. Count
        // speech from the first overlap, even when the mic has been active for seconds.
        this.#voicedMs = 0;
        this.#activeSince = now;
      }
      this.#overlapAt = now;
    }
    if (remoteActive) this.#remoteAt = now;
    if (voiced) this.#voicedAt = now;
    if (micActive && now - this.#voicedAt <= 160) this.#micAt = now;

    if (this.#state === 'open') {
      if (!voiced || now < this.#retryAt || this.#currentBackchannel(now)) return;
      // Keep the caller's actual voiced frames across syllable gaps. The remote
      // may also pause inside a sentence; require a witnessed overlap to cut it.
      if (elapsed <= 150) this.#voicedMs += Math.min(elapsed, 40);
      // Fricatives such as the start of 「ちょっと」 can precede the first
      // pitched vowel. Count this onset only after voicing corroborates it.
      const onsetAge = this.#activeSince === null ? 0 : now - this.#activeSince;
      const voicedOnset = this.#voicedMs >= 140 && onsetAge >= 240 && onsetAge <= 420;
      // VAP predicts who will keep speaking. Give a short overlap more time
      // when the AI is predicted to keep the floor, with a hard acoustic limit.
      const briefOverlap = this.#voicedMs < 300 && onsetAge < 450 && this.#assistantKeepsSpeaking(now);
      if (!briefOverlap && (this.#voicedMs >= 220 || voicedOnset) && now - this.#overlapAt <= 650) {
        this.#setPlayback(false);
        this.#state = 'checking';
        this.#cutAt = now;
      }
    } else if (this.#state === 'checking' && voiced && elapsed <= 150 &&
      now - this.#cutAt >= 140 && now < this.#probeDeadline()) {
      this.#confirm(now);
    }
    if (this.#state === 'interrupted') this.#observeReply(remoteActive, elapsed, now, previousMicAt);
    this.tick(now);
  }

  #observeReply(remoteActive, elapsed, now, previousMicAt) {
    if (elapsed > 150) {
      this.#remoteQuietSince = null;
      this.#possibleReply = false;
    }
    if (!remoteActive) {
      this.#remoteQuietSince ??= now;
      this.#possibleReply = false;
      return;
    }
    // A fresh audio onset after a quiet interval may be a reply. If the
    // caller is still talking over it, keep treating it as the old output.
    if (this.#remoteQuietSince !== null) {
      const quiet = now - this.#remoteQuietSince;
      const input = this.#inputCaption;
      const output = this.#outputCaption;
      // A short break can separate the answer from the old audio when the
      // caller had already finished before that break and we heard their words.
      const callerFinished = input?.text && !input.isBackchannel && now - input.at <= 650 &&
        !/(?:でも|けれど|ただ|ちょっと|少し|一旦|いったん)$/u.test(input.text) &&
        (!output || input.end >= output.end || input.end <= output.turnStart) &&
        // The microphone analysis window can straddle the last remote sample.
        previousMicAt <= this.#remoteQuietSince + 60;
      this.#possibleReply = quiet >= 360 || (quiet >= 100 && callerFinished);
      this.#remoteQuietSince = null;
      // A little microphone leakage can begin in the very first reply frame.
      if (this.#possibleReply && now - previousMicAt >= 100) {
        this.#release();
        return;
      }
    }
    if (this.#micAt === now) this.#possibleReply = false;
    if (this.#possibleReply && now - this.#micAt >= 100) this.#release();
  }

  transcript(user, start, end, now, delta = '') {
    // Punctuation can arrive in its own, later timestamp bin without any audio.
    if (delta && /^[\s\p{P}]+$/u.test(delta)) return;
    const previousOutput = this.#outputCaption;
    if (user) {
      if (end === this.#latestInputEnd) this.#captionReply = false;
      if (end <= this.#latestInputEnd) return;
      this.#captionReply = false;
      this.#latestInputEnd = end;
      const previous = this.#inputCaption;
      const joins = previous && start >= previous.start && start - previous.end <= 350 && now - previous.at <= 650;
      const text = ((joins ? previous.text : '') + delta).replace(/[\s\p{P}]/gu, '').slice(0, 80);
      this.#inputCaption = {start:joins ? previous.start : start, end, at:now, text, isBackchannel:backchannel.test(text)};
      if (this.#state === 'checking' && this.#currentBackchannel(now) && now - this.#sampleAt <= 180) {
        // Undo the acoustic probe, keeping the captions for a possible 「はい、でも…」.
        this.#state = 'open';
        this.#voicedMs = 0;
        this.#setPlayback(true);
      }
    } else {
      if (end <= this.#latestOutputEnd) return;
      this.#latestOutputEnd = end;
      const turnStart = previousOutput && start - previousOutput.end <= 650 ? previousOutput.turnStart : start;
      this.#outputCaption = {start, end, at:now, turnStart};
    }
    const input = this.#inputCaption;
    const output = this.#outputCaption;
    // Live stamps the last customer syllable and the first answer syllable
    // in the same 200 ms bin. That bin alone cannot establish a barge-in.
    const handoff = input && output && input.start <= output.turnStart &&
      input.end <= output.turnStart + 220 &&
      (input.start < output.turnStart || !/(?:待って|まって|止めて|とめて)/.test(input.text));
    const overlap = input && output && !handoff && now - Math.min(input.at, output.at) <= 650 &&
      input.start < output.end && input.end > output.start;
    const direct = input && (directInterruption.test(input.text) || stopRequest.test(input.text));
    if (this.#state !== 'interrupted' && overlap && direct) {
      this.#micAt = Math.max(this.#micAt, input.at);
      this.#confirm(now);
      return;
    }
    // If Web Audio is unavailable, use only a recent overlap on the service timeline.
    // An isolated acknowledgment is allowed to become a question on a later delta.
    if (now - this.#sampleAt <= 180) return;
    if (this.#state === 'interrupted') {
      if (user) this.#micAt = now;
      else if (this.#inputCaption && start < this.#inputCaption.end) this.#captionReply = false;
      else if (previousOutput && this.#inputCaption && end > start &&
        previousOutput.end <= this.#inputCaption.end &&
        start - previousOutput.end >= 400 && now - previousOutput.at >= 240) {
        // The service timeline and local arrivals both show a break in AI
        // output. A later input delta can still veto this candidate in tick().
        this.#captionReply = true;
        this.tick(now);
      }
    } else if (overlap && !input.isBackchannel) {
      this.#micAt = input.at;
      this.#confirm(now);
    }
  }

  tick(now) {
    if (this.#state === 'checking' && now >= this.#probeDeadline()) {
      this.#retryAt = now + 700;
      this.#cutAt = now;
      this.#release();
      return;
    }
    if (this.#state !== 'interrupted' || now - this.#micAt < 240) return;
    const remoteQuiet = now - this.#sampleAt <= 180 && this.#remoteQuietSince !== null &&
      this.#sampleAt - this.#remoteQuietSince >= 240;
    // Some sound devices suspend analysis; some replies have no clean pause.
    // Limit how long a reply can be hidden after the caller's last speech.
    const quietMs = now - Math.max(this.#cutAt, this.#micAt);
    if (remoteQuiet || (this.#captionReply && quietMs >= 360) || quietMs >= 1500) this.#release();
  }
}
