/**
 * web-audio-narrator.js
 * Zero-dependency browser TTS (Web Speech API) + procedural SFX (Web Audio API).
 * Supports sentence highlighting, zh-TW voice preference, Android-safe pause/resume,
 * and LINE/FB/IG in-app WebView detection.
 */

export class WebAudioSFX {
  constructor() {
    this.enabled = true;
    this.ctx = null;
  }

  _ensureContext() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume();
    }
    return this.ctx;
  }

  /** Synthesize a realistic paper page-flip sound without external audio files */
  playPageFlip({ duration = 0.18, startFreq = 900, endFreq = 2400, q = 1.6, volume = 0.18 } = {}) {
    if (!this.enabled) return;
    try {
      const ctx = this._ensureContext();
      if (!ctx) return;

      const bufferSize = Math.floor(ctx.sampleRate * duration);
      const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const data = buffer.getChannelData(0);

      for (let i = 0; i < bufferSize; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.sin((i / bufferSize) * Math.PI);
      }

      const noise = ctx.createBufferSource();
      noise.buffer = buffer;

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(startFreq, ctx.currentTime);
      filter.frequency.exponentialRampToValueAtTime(endFreq, ctx.currentTime + duration);
      filter.Q.value = q;

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.01, ctx.currentTime);
      gain.gain.linearRampToValueAtTime(volume, ctx.currentTime + Math.min(0.04, duration * 0.3));
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + duration);

      noise.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      noise.start();
    } catch {
      // Ignore browser autoplay restriction errors
    }
  }

  toggle() {
    this.enabled = !this.enabled;
    return this.enabled;
  }
}

export class WebSpeechNarrator {
  constructor({ contentEl, voiceSelectEl, lang = 'zh-TW', onStateChange, onFinish } = {}) {
    this.contentEl = contentEl;
    this.voiceSelectEl = voiceSelectEl;
    this.lang = lang;
    this.onStateChange = onStateChange || (() => {});
    this.onFinish = onFinish || (() => {});

    this.voices = [];
    this.rate = 1.0;
    this.isSpeaking = false;
    this.isPaused = false;
    this.currentUtterance = null; // Prevent Chrome GC from dropping onend
    this.sentences = [];
    this.currentIndex = 0;

    if (WebSpeechNarrator.isSupported()) {
      this._loadVoices();
      window.speechSynthesis.onvoiceschanged = () => this._loadVoices();
      window.addEventListener('beforeunload', () => this.stop());
    }
  }

  static isSupported() {
    return 'speechSynthesis' in window;
  }

  static isAndroid() {
    return /Android/i.test(navigator.userAgent);
  }

  static isInAppBrowser() {
    return /(Line|FBAN|FBAV|Instagram|MicroMessenger)/i.test(navigator.userAgent);
  }

  prepareText(rawText, { clickableSentences = true } = {}) {
    this.stop();
    this.sentences = rawText.match(/[^。！？.!?\n]+[。！？.!?]?/g) || [rawText];
    if (!this.contentEl) return;

    this.contentEl.innerHTML = this.sentences
      .map((s, i) => `<span class="sentence-span" data-sidx="${i}">${s}</span>`)
      .join('');

    if (clickableSentences) {
      this.contentEl.querySelectorAll('.sentence-span').forEach(span => {
        span.addEventListener('click', () => this.start(Number(span.dataset.sidx)));
      });
    }
  }

  _loadVoices() {
    this.voices = window.speechSynthesis.getVoices();
    if (!this.voiceSelectEl) return;

    const zhVoices = this.voices.filter(v =>
      /zh|cmn|yue|chinese|taiwan|hong kong/i.test(`${v.lang} ${v.name}`)
    );
    const list = zhVoices.length > 0 ? zhVoices : this.voices;

    this.voiceSelectEl.innerHTML = '<option value="">系統預設中文語音</option>';
    list.forEach(v => {
      const opt = document.createElement('option');
      opt.value = v.name;
      opt.textContent = `${v.name} (${v.lang})`;
      this.voiceSelectEl.appendChild(opt);
    });

    const twVoice = zhVoices.find(v => /zh[-_]TW/i.test(v.lang));
    if (twVoice) this.voiceSelectEl.value = twVoice.name;
  }

  _highlight(index) {
    if (!this.contentEl) return;
    this.contentEl.querySelectorAll('.sentence-span').forEach(el => {
      el.classList.toggle('sentence-active', Number(el.dataset.sidx) === index);
    });
  }

  _speakAt(index) {
    if (!this.isSpeaking || index >= this.sentences.length) {
      this._highlight(-1);
      const finishedNormally = this.isSpeaking;
      this.isSpeaking = false;
      this.isPaused = false;
      this.onStateChange({ isSpeaking: false, isPaused: false });
      if (finishedNormally) this.onFinish();
      return;
    }

    this.currentIndex = index;
    this._highlight(index);

    const utter = new SpeechSynthesisUtterance(this.sentences[index]);
    utter.lang = this.lang;
    utter.rate = this.rate;
    utter.pitch = 1.0;

    const selectedName = this.voiceSelectEl?.value;
    if (selectedName) {
      const chosen = this.voices.find(v => v.name === selectedName);
      if (chosen) utter.voice = chosen;
    }

    utter.onend = () => {
      if (this.isSpeaking && !this.isPaused) {
        this._speakAt(index + 1);
      }
    };

    utter.onerror = (e) => {
      if (e.error !== 'interrupted' && e.error !== 'canceled') {
        this.stop();
      }
    };

    this.currentUtterance = utter;
    window.speechSynthesis.speak(utter);
  }

  start(fromIndex = 0) {
    if (!WebSpeechNarrator.isSupported()) return false;
    window.speechSynthesis.cancel();
    this.isSpeaking = true;
    this.isPaused = false;
    this.onStateChange({ isSpeaking: true, isPaused: false });
    this._speakAt(fromIndex);
    return true;
  }

  togglePlayPause() {
    if (!this.isSpeaking) {
      this.start(0);
    } else if (!this.isPaused) {
      if (WebSpeechNarrator.isAndroid()) {
        window.speechSynthesis.cancel();
      } else {
        window.speechSynthesis.pause();
      }
      this.isPaused = true;
      this.onStateChange({ isSpeaking: true, isPaused: true });
    } else {
      this.isPaused = false;
      if (WebSpeechNarrator.isAndroid()) {
        this.start(this.currentIndex);
      } else {
        window.speechSynthesis.resume();
        this.onStateChange({ isSpeaking: true, isPaused: false });
      }
    }
  }

  setRate(newRate) {
    this.rate = parseFloat(newRate);
    if (this.isSpeaking) {
      this.start(this.currentIndex);
    }
  }

  stop() {
    if (WebSpeechNarrator.isSupported()) {
      window.speechSynthesis.cancel();
    }
    this.isSpeaking = false;
    this.isPaused = false;
    this._highlight(-1);
    this.onStateChange({ isSpeaking: false, isPaused: false });
  }
}
