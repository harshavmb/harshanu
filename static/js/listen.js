/*!
 * Listen player
 * Reads the article aloud with the Web Speech API, or plays a pre-recorded
 * narration when one is available. No dependencies, no build step.
 */
(function () {
  "use strict";

  var root = document.getElementById("listen-player");
  if (!root) return;

  var sourceEl = document.querySelector("[data-listen-source]");
  var audioSrc = (root.getAttribute("data-audio") || "").trim();
  var lang = ((root.getAttribute("data-lang") || document.documentElement.lang || "en").split("-")[0] || "en").toLowerCase();
  var minutes = parseFloat(root.getAttribute("data-minutes")) || 0;

  var toggleBtn = root.querySelector("[data-listen-toggle]");
  var playIcon = root.querySelector("[data-icon-play]");
  var pauseIcon = root.querySelector("[data-icon-pause]");
  var statusEl = root.querySelector("[data-listen-status]");
  var timeEl = root.querySelector("[data-listen-time]");
  var range = root.querySelector("[data-listen-range]");
  var speedBtn = root.querySelector("[data-listen-speed]");

  var L = {
    idle: root.getAttribute("data-label-idle") || "Listen",
    playing: root.getAttribute("data-label-playing") || "Playing",
    paused: root.getAttribute("data-label-paused") || "Paused",
    play: root.getAttribute("data-label-play") || "Play",
    pause: root.getAttribute("data-label-pause") || "Pause",
    unsupported: root.getAttribute("data-label-unsupported") || "Playback is not supported in this browser.",
    idleTime: root.getAttribute("data-time-idle") || ""
  };

  var synth = "speechSynthesis" in window && typeof window.SpeechSynthesisUtterance === "function"
    ? window.speechSynthesis
    : null;

  var audio = null;
  if (audioSrc) {
    audio = new Audio();
    audio.preload = "metadata";
    audio.src = audioSrc;
  }

  if (!audio && !synth) {
    removePlayer();
    return;
  }

  /* ------------------------------------------------------------------ *
   * Text extraction (speech mode only)
   * ------------------------------------------------------------------ */

  var BLOCK = "p, li, h2, h3, h4, blockquote, figcaption";
  var segments = [];   // { text: string, el: Element }
  var offsets = [];    // cumulative character offsets, used for progress
  var totalChars = 0;

  if (!audio) {
    segments = collectSegments(sourceEl);
    if (!segments.length) {
      removePlayer();
      return;
    }
    segments.forEach(function (seg) {
      offsets.push(totalChars);
      totalChars += seg.text.length;
    });

    // No narration and no voices (common on Linux browsers without
    // speech-dispatcher): drop the player rather than showing a button that
    // cannot produce sound.
    if (!(synth.getVoices() || []).length) {
      var waited = 0;
      var voiceWait = window.setInterval(function () {
        waited += 250;
        if ((synth.getVoices() || []).length) {
          window.clearInterval(voiceWait);
          return;
        }
        if (waited >= 2000) {
          window.clearInterval(voiceWait);
          removePlayer();
        }
      }, 250);
    }
  }

  function collectSegments(container) {
    if (!container) return [];
    var nodes = Array.prototype.slice.call(container.querySelectorAll(BLOCK));
    var out = [];
    nodes.forEach(function (el) {
      // Skip code blocks, tables, the table of contents and the player itself.
      if (el.closest("pre, table, .toc, #listen-player")) return;
      // Keep only leaf blocks (a <li> wrapping a <p> would duplicate text).
      if (el.querySelector(BLOCK)) return;
      var text = normalize(el.innerText || el.textContent || "");
      if (text.length < 2) return;
      splitIntoChunks(text).forEach(function (chunk) {
        out.push({ text: chunk, el: el });
      });
    });
    return out;
  }

  function normalize(text) {
    return String(text).replace(/[\u200b\u00ad]/g, "").replace(/\s+/g, " ").trim();
  }

  /**
   * Split into sentence-sized chunks. Chunks are capped so that every
   * utterance finishes quickly, which keeps pause/resume and progress
   * reporting reliable across browsers.
   */
  function splitIntoChunks(text, max) {
    max = max || 200;
    var parts = text.match(/[^.!?\u2026]+[.!?\u2026]+["'\u201d\u2019)\]]*|\S[^.!?\u2026]*$/g) || [text];
    var chunks = [];
    var buffer = "";
    parts.forEach(function (part) {
      var sentence = part.trim();
      if (!sentence) return;
      if (buffer && buffer.length + 1 + sentence.length > max) {
        chunks.push(buffer);
        buffer = sentence;
      } else {
        buffer = buffer ? buffer + " " + sentence : sentence;
      }
    });
    if (buffer) chunks.push(buffer);
    return chunks;
  }

  /* ------------------------------------------------------------------ *
   * State
   * ------------------------------------------------------------------ */

  var rate = 1;
  var playing = false;
  var paused = false;       // user paused after starting
  var started = false;      // playback has begun at least once
  var index = 0;            // current segment (speech mode)
  var charIndex = 0;        // characters spoken inside the current segment
  var gotBoundary = false;
  var hardPaused = false;   // pause unsupported -> utterance was cancelled
  var generation = 0;       // invalidates callbacks after cancel()
  var chunkStartedAt = 0;
  var seeking = false;
  var ticker = null;
  var voice = null;
  var lastError = false;

  var SPEEDS = [1, 1.25, 1.5, 2, 0.75];

  /* ------------------------------------------------------------------ *
   * UI helpers
   * ------------------------------------------------------------------ */

  function removePlayer() {
    if (root && root.parentNode) root.parentNode.removeChild(root);
  }

  // <svg> is not an HTMLElement, so `el.hidden = true` would only create an
  // expando. Toggle the attribute instead.
  function showIcon(el, visible) {
    if (!el) return;
    if (visible) el.removeAttribute("hidden");
    else el.setAttribute("hidden", "");
  }

  function setPlaying(on) {
    playing = !!on;
    root.classList.toggle("is-playing", playing);
    showIcon(playIcon, !playing);
    showIcon(pauseIcon, playing);
    toggleBtn.setAttribute("aria-label", playing ? L.pause : L.play);
    toggleBtn.setAttribute("title", playing ? L.pause : L.play);
    if (playing) {
      statusEl.textContent = L.playing;
      startTicker();
    } else {
      statusEl.textContent = paused && started ? L.paused : L.idle;
      stopTicker();
    }
  }

  function setProgress(ratio) {
    ratio = Math.max(0, Math.min(1, ratio || 0));
    root.style.setProperty("--lp-progress", (ratio * 100).toFixed(2) + "%");
    if (range) range.value = Math.round(ratio * 1000);
    updateTime(ratio);
  }

  function updateTime(ratio) {
    if (!timeEl) return;
    if (audio) {
      if (isFinite(audio.duration) && audio.duration > 0) {
        timeEl.textContent = formatTime(audio.duration * (1 - ratio));
      }
      return;
    }
    if (ratio <= 0.001) {
      timeEl.textContent = L.idleTime;
      return;
    }
    timeEl.textContent = "~" + formatTime(estimateDuration() * (1 - ratio));
  }

  function formatTime(seconds) {
    seconds = Math.max(0, Math.round(seconds));
    var m = Math.floor(seconds / 60);
    var s = seconds % 60;
    return m + ":" + (s < 10 ? "0" : "") + s;
  }

  function formatRate(value) {
    return (value === 1 ? "1" : String(value)) + "\u00d7";
  }

  // Hugo's reading time assumes ~200 wpm; speech synthesis is a bit slower.
  function estimateDuration() {
    return Math.max(30, minutes * 60 * 1.2) / rate;
  }

  function speechRatio() {
    if (!totalChars) return 0;
    var base = offsets[index] || 0;
    return Math.min(0.999, (base + charIndex) / totalChars);
  }

  var highlighted = null;

  function highlight(el) {
    if (highlighted === el) return;
    if (highlighted) highlighted.classList.remove("lp-reading");
    highlighted = el || null;
    if (!highlighted) return;
    highlighted.classList.add("lp-reading");
    var box = highlighted.getBoundingClientRect();
    var vh = window.innerHeight || document.documentElement.clientHeight;
    // Only scroll when the reader has drifted completely off-screen, so we
    // never fight with someone who is scrolling on their own.
    if (box.bottom < 0 || box.top > vh) {
      if (highlighted.scrollIntoView) {
        highlighted.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    }
  }

  function startTicker() {
    if (audio || ticker) return;
    ticker = window.setInterval(function () {
      if (!playing) return;
      var seg = segments[index];
      if (!seg) return;
      if (!gotBoundary) {
        // Fallback for voices that never emit boundary events.
        var elapsed = (Date.now() - chunkStartedAt) / 1000;
        charIndex = Math.min(seg.text.length, Math.round(elapsed * 15 * rate));
      }
      setProgress(speechRatio());
    }, 500);
  }

  function stopTicker() {
    if (ticker) {
      window.clearInterval(ticker);
      ticker = null;
    }
  }

  /* ------------------------------------------------------------------ *
   * Speech synthesis
   * ------------------------------------------------------------------ */

  function pickVoice() {
    if (!synth) return null;
    var voices;
    try {
      voices = synth.getVoices() || [];
    } catch (e) {
      return null;
    }
    if (!voices.length) return null;

    var matches = voices.filter(function (v) {
      return v.lang && v.lang.toLowerCase().replace("_", "-").split("-")[0] === lang;
    });
    if (!matches.length) return null;

    function score(v) {
      var name = (v.name || "").toLowerCase();
      var s = 0;
      if (v.localService === false) s += 2; // network voices are usually better
      if (/(natural|neural|premium|enhanced|siri|google|microsoft)/.test(name)) s += 3;
      if (v.default) s += 1;
      return s;
    }
    return matches.sort(function (a, b) { return score(b) - score(a); })[0];
  }

  function refreshVoice() {
    voice = pickVoice();
    // Voices load asynchronously in most browsers. If the first attempt ran
    // before they were ready, clear the error as soon as one shows up.
    if (voice && lastError) {
      lastError = false;
      if (!playing) statusEl.textContent = paused && started ? L.paused : L.idle;
    }
  }

  if (synth) {
    refreshVoice();
    if (typeof synth.addEventListener === "function") {
      synth.addEventListener("voiceschanged", refreshVoice);
    } else {
      synth.onvoiceschanged = refreshVoice;
    }
    // Some browsers only start loading voices after the first call.
    try { synth.getVoices(); } catch (e) { /* ignore */ }
  }

  function clearSpeechCallbacks() {
    generation++;
    if (synth) {
      try { synth.cancel(); } catch (e) { /* ignore */ }
    }
  }

  function speak(from) {
    if (!synth || !segments.length) return;
    index = Math.max(0, Math.min(from || 0, segments.length - 1));
    charIndex = 0;
    gotBoundary = false;

    var wasBusy = synth.speaking || synth.pending;
    clearSpeechCallbacks();
    var myGeneration = generation;

    // Calling speak() synchronously right after cancel() is unreliable in
    // Chromium, so give it a tick — unless this is the very first utterance,
    // which we keep synchronous to preserve the user-gesture context (iOS).
    if (wasBusy) {
      window.setTimeout(function () {
        if (myGeneration === generation) speakCurrent(myGeneration);
      }, 70);
    } else {
      speakCurrent(myGeneration);
    }
  }

  function speakCurrent(myGeneration) {
    var segment = segments[index];
    if (!segment) {
      finish();
      return;
    }

    var utterance = new SpeechSynthesisUtterance(segment.text);
    utterance.lang = lang;
    utterance.rate = rate;
    utterance.pitch = 1;
    if (voice) {
      try {
        utterance.voice = voice;
      } catch (e) {
        voice = null; // stale voice object; fall back to the default
      }
    }

    utterance.onstart = function () {
      if (myGeneration !== generation) return;
      started = true;
      paused = false;
      chunkStartedAt = Date.now();
      gotBoundary = false;
      setPlaying(true);
      highlight(segment.el);
      setProgress(speechRatio());
    };

    utterance.onboundary = function (event) {
      if (myGeneration !== generation) return;
      if (typeof event.charIndex === "number") {
        gotBoundary = true;
        charIndex = event.charIndex;
        setProgress(speechRatio());
      }
    };

    utterance.onend = function () {
      if (myGeneration !== generation) return;
      if (index >= segments.length - 1) {
        finish();
        return;
      }
      index++;
      charIndex = 0;
      gotBoundary = false;
      chunkStartedAt = Date.now();
      speakCurrent(myGeneration);
    };

    utterance.onerror = function (event) {
      if (myGeneration !== generation) return;
      var reason = event && event.error;
      if (reason === "interrupted" || reason === "canceled") return;
      paused = true;
      lastError = true;
      setPlaying(false);
      if (statusEl) statusEl.textContent = L.unsupported;
    };

    synth.speak(utterance);
  }

  function pauseSpeech() {
    if (!synth) return;
    paused = true;
    started = true;
    setPlaying(false);
    if (!synth.speaking) return;

    try { synth.pause(); } catch (e) { /* ignore */ }
    // Browsers without pause() support keep talking: cancel and remember
    // the segment so resume() can restart it.
    if (!synth.paused) {
      hardPaused = true;
      clearSpeechCallbacks();
    }
  }

  function resumeSpeech() {
    if (!synth) return;
    if (hardPaused) {
      hardPaused = false;
      speak(index);
      return;
    }
    if (synth.paused) {
      paused = false;
      try { synth.resume(); } catch (e) { /* ignore */ }
      setPlaying(true);
      return;
    }
    speak(index);
  }

  /* ------------------------------------------------------------------ *
   * Audio file
   * ------------------------------------------------------------------ */

  function setupAudio() {
    audio.addEventListener("loadedmetadata", function () {
      if (!started) updateTime(0);
    });
    audio.addEventListener("timeupdate", function () {
      if (!seeking && isFinite(audio.duration) && audio.duration > 0) {
        setProgress(audio.currentTime / audio.duration);
      }
    });
    audio.addEventListener("play", function () {
      started = true;
      paused = false;
      setPlaying(true);
    });
    audio.addEventListener("pause", function () {
      if (!audio.ended) {
        paused = true;
        setPlaying(false);
      }
    });
    audio.addEventListener("ended", function () {
      started = false;
      paused = false;
      setPlaying(false);
      audio.currentTime = 0;
      setProgress(0);
    });
    audio.addEventListener("error", function () {
      paused = false;
      setPlaying(false);
      if (statusEl) statusEl.textContent = L.unsupported;
      toggleBtn.disabled = true;
      range.disabled = true;
      speedBtn.disabled = true;
    });
    audio.playbackRate = rate;
  }

  if (audio) setupAudio();

  function playAudio() {
    var promise = audio.play();
    if (promise && typeof promise.catch === "function") {
      promise.catch(function () {
        paused = false;
        setPlaying(false);
        if (statusEl) statusEl.textContent = L.unsupported;
      });
    }
  }

  /* ------------------------------------------------------------------ *
   * Controls
   * ------------------------------------------------------------------ */

  function toggle() {
    if (audio) {
      if (audio.paused) playAudio();
      else audio.pause();
      return;
    }
    if (playing) pauseSpeech();
    else resumeSpeech();
  }

  function finish() {
    clearSpeechCallbacks();
    started = false;
    paused = false;
    hardPaused = false;
    index = 0;
    charIndex = 0;
    setPlaying(false);
    highlight(null);
    setProgress(0);
  }

  toggleBtn.addEventListener("click", toggle);

  speedBtn.addEventListener("click", function () {
    var next = SPEEDS[(SPEEDS.indexOf(rate) + 1) % SPEEDS.length];
    rate = next;
    speedBtn.textContent = formatRate(rate);
    if (audio) {
      audio.playbackRate = rate;
      return;
    }
    if (playing) {
      speak(index);
    } else if (paused && started) {
      hardPaused = true;
    }
  });

  range.addEventListener("pointerdown", function () {
    seeking = true;
  });

  range.addEventListener("input", function () {
    var ratio = range.value / 1000;
    root.style.setProperty("--lp-progress", (ratio * 100).toFixed(2) + "%");
    if (audio) {
      if (isFinite(audio.duration) && audio.duration > 0) {
        audio.currentTime = ratio * audio.duration;
      }
    } else {
      updateTime(ratio);
    }
  });

  range.addEventListener("change", function () {
    seeking = false;
    var ratio = range.value / 1000;
    if (audio) {
      if (isFinite(audio.duration) && audio.duration > 0) {
        audio.currentTime = ratio * audio.duration;
      }
      return;
    }
    var target = Math.min(segments.length - 1, Math.floor(ratio * segments.length));
    index = target;
    charIndex = 0;
    if (playing || hardPaused) {
      hardPaused = false;
      speak(target);
    } else {
      highlight(segments[target].el);
      setProgress(ratio);
    }
  });

  range.addEventListener("keyup", function (event) {
    var keys = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"];
    if (keys.indexOf(event.key) === -1) return;
    range.dispatchEvent(new Event("change", { bubbles: true }));
  });

  window.addEventListener("pagehide", function () {
    if (synth) {
      generation++;
      try { synth.cancel(); } catch (e) { /* ignore */ }
    }
  });

  // Reflect the initial state.
  speedBtn.textContent = formatRate(rate);
  toggleBtn.setAttribute("aria-label", L.play);
  toggleBtn.setAttribute("title", L.play);
  statusEl.textContent = L.idle;
  setProgress(0);
})();
