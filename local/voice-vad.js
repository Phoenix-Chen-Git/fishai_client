// Keep the signal processing independent of the DOM and Web Audio.
const WAV_RATE = 16000;

function resample(samples, rate) {
  if (rate === WAV_RATE) return samples;
  const ratio = rate / WAV_RATE;
  const output = new Float32Array(Math.round(samples.length / ratio));
  // Low-pass before decimating. Reuse the same windowed sinc for each
  // fractional position (one phase at 48 kHz, 160 at 44.1 kHz).
  const cutoff = 0.9 / Math.max(1, ratio);
  const radius = Math.ceil(8 / cutoff);
  const phases = new Map();
  for (let i = 0; i < output.length; i++) {
    const center = Math.floor(i * rate / WAV_RATE);
    const phase = i * rate % WAV_RATE;
    let weights = phases.get(phase);
    if (!weights) {
      weights = new Float32Array(2 * radius);
      for (let k = 0; k < weights.length; k++) {
        const x = k - radius + 1 - phase / WAV_RATE;
        const angle = Math.PI * cutoff * x;
        weights[k] = (angle ? Math.sin(angle) / angle : 1) * (1 + Math.cos(Math.PI * x / radius));
      }
      phases.set(phase, weights);
    }
    const start = center - radius + 1;
    const end = Math.min(weights.length, samples.length - start);
    let sum = 0, gain = 0;
    for (let k = Math.max(0, -start); k < end; k++) {
      sum += samples[start + k] * weights[k];
      gain += weights[k];
    }
    output[i] = sum / gain;
  }
  return output;
}

export function encodeWav16k(float32Samples, inputSampleRate) {
  if (!Number.isFinite(inputSampleRate) || inputSampleRate <= 0) throw new RangeError('Invalid sample rate');
  const samples = resample(float32Samples, inputSampleRate);
  const dataSize = samples.length * 2;
  const wav = new Uint8Array(44 + dataSize);
  const view = new DataView(wav.buffer);
  const tag = (offset, text) => {
    for (let i = 0; i < text.length; i++) wav[offset + i] = text.charCodeAt(i);
  };
  tag(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  tag(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, WAV_RATE, true);
  view.setUint32(28, WAV_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  tag(36, 'data');
  view.setUint32(40, dataSize, true);
  for (let i = 0; i < samples.length; i++) {
    const sample = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + 2 * i, Math.round(sample * (sample < 0 ? 32768 : 32767)), true);
  }
  return wav;
}

function normalize(text) {
  return String(text ?? '').normalize('NFKC').toLowerCase().replace(/[\p{P}\p{S}\s]+/gu, ' ').trim();
}

export function isStopCommand(text) {
  const words = normalize(text);
  // Match the whole utterance. An object or a following instruction changes
  // the meaning of "stop" and must reach the agent intact.
  const en = words.replace(/^(?:(?:hey|um|uh|please|handsome fish|帅鱼) )+/, '');
  if (/^(stop|halt|pause|wait|cancel|hold on)(?: \1)*(?: please)?$/.test(en)) return true;
  const zh = words.replaceAll(' ', '').replace(/^(?:喂|哎|诶|嗯|呃|啊|请|麻烦|帅鱼|先|快)+/u, '');
  return /^(停|停下|停下来|停一下|停一停|停止|别动|住手|等下|等一下|等一等|等等|暂停|暂停一下|取消|算了|不用了)\1*(?:吧|啊|呀|啦|哈|了)*$/u.test(zh);
}

// Short actions supported by the desktop agent can be only one or two syllables.
const shortCommands = new Set([
  '上一页', '下一页', '翻页', '切标签', '返回', '后退', '前进', '继续', '再来一次', '再滚', '再滚一点', '再多一点', '再来一点',
  '放大', '缩小', '重置缩放', '回车', '按回车', '空格', '播放', '复制', '粘贴', '撤销', '全选', '刷新', '确认', '确定',
  'go', 'back', 'next', 'up', 'down', 'left', 'copy', 'undo', 'more',
]);

export function isNoiseTranscript(text, stats = {}) {
  const normalized = normalize(text).replaceAll(' ', '');
  if (!/[\p{L}\p{N}]/u.test(normalized)) return true;
  // Match entire echoes only. A wake word followed by a command is valid.
  if (/^(?:帅鱼|蓝鱼|handsomefish|fishai)+$/.test(normalized)) return true;
  if (/^(?:[嗯啊呃哦唉哎呵哈嘶喂]|uh|um|hm|hmm|ah|oh|eh|mm|mhm)$/.test(normalized)) return true;
  if (/^(?:谢谢观看|感谢观看|感谢收看|请订阅|字幕|(?:字幕)?由.*提供)$/.test(normalized)) return true;
  if (/^(?:thankyouforwatching|thanksforwatching|subtitlesby|mbc|you|bye)$/.test(normalized)) return true;

  const lowEnergy = stats.peakRms < 0.022;
  if (normalized === 'thankyou') return lowEnergy || stats.durationMs <= 1000;
  if (!lowEnergy) return false;
  if (normalized === 'thanks') return true;
  if (normalized.length > 4 || isStopCommand(text)) return false;
  const command = normalized.replace(/^(?:帅鱼|蓝鱼)/, '');
  if (shortCommands.has(command) || /^(?:打开|关闭|点击|双击|显示|隐藏)/.test(command)) return false;
  return !/^[往向]?[上下左右](?:滑|滚动?|翻页)(?:一点)?$/.test(command);
}

function rms(samples) {
  let energy = 0;
  for (let i = 0; i < samples.length; i++) energy += samples[i] * samples[i];
  return Math.sqrt(energy / samples.length);
}

// push(Float32Array) accepts arbitrary chunk sizes, including reusable Web Audio buffers.
export function createVadDetector({
  sampleRate, preRollMs = 380, speechStartMs = 120, bargeInMs = 500,
  silenceEndMs = 650, maxUtteranceMs = 12000, minUtteranceMs = 220,
  onSpeechStart, onBargeIn, onEarlyPause, onUtterance,
}) {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) throw new RangeError('Invalid sample rate');
  // Reblock both audio backends into identical, owned 20 ms analysis frames.
  const size = Math.max(1, Math.round(sampleRate * 0.02));
  const frames = ms => Math.ceil(ms * sampleRate / (1000 * size));
  const start = Math.max(1, frames(speechStartMs));
  const barge = frames(bargeInMs), early = frames(320), end = frames(silenceEndMs);
  const min = frames(minUtteranceMs), max = frames(maxUtteranceMs);
  const humWindow = frames(1000);
  const preRoll = frames(preRollMs);
  const ring = new Array(preRoll + start);
  let frame = new Float32Array(size), filled = 0;
  let head = 0, count = 0, noiseFloor = 0.008, humRms = 0;
  let speech = null, elapsed = 0, voiced = 0, quiet = 0, peakRms = 0, interrupted = false;

  function reset() {
    speech = null;
    head = count = filled = elapsed = voiced = quiet = peakRms = 0;
    interrupted = false;
  }

  function analyze(block) {
    const level = rms(block);
    const minSpeechRms = Math.max(noiseFloor * 2.4, 0.015);
    // Track loud, steady fans separately so they don't raise the speech floor,
    // and slowly decay humRms so it can NEVER lock the mic deaf!
    if (humRms > 0) {
      if (level < humRms * 0.85) humRms = 0;
      else humRms *= 0.999;
    }
    const loud = level >= minSpeechRms && level > humRms * 1.15;
    if (loud) peakRms = Math.max(peakRms, level);
    if (!speech) {
      ring[head] = block;
      head = (head + 1) % ring.length;
      count = Math.min(count + 1, ring.length);
      if (!loud) {
        voiced = peakRms = 0;
        noiseFloor = Math.max(0.002, Math.min(0.02, noiseFloor * 0.96 + level * 0.04));
        return;
      }
      if (++voiced < start) return;
      speech = [];
      for (let i = 0; i < count; i++) speech.push(ring[(head - count + i + ring.length) % ring.length]);
      elapsed = voiced;
      onSpeechStart?.();
    } else {
      speech.push(block);
      elapsed++;
      if (loud) {
        voiced++;
        quiet = 0;
      } else {
        quiet++;
      }
    }
    // A steady hum can exceed the initial floor. Learn it after a full second
    // of near-constant levels (even if a single frame dips), ignoring speech dynamics.
    if (elapsed === humWindow && voiced / elapsed >= 0.85) {
      const levels = speech.slice(-elapsed).map(rms).sort((a, b) => a - b);
      const low = levels[Math.floor(elapsed * 0.1)];
      const high = levels[Math.floor(elapsed * 0.9)];
      if (high < low * 1.18) {
        humRms = high;
        noiseFloor = Math.min(0.015, low);
        reset();
        return;
      }
    }
    // Both timers start at the first voiced frame, never at the end of pre-roll.
    const minPeakRms = Math.max(noiseFloor * 2.6, 0.022);
    if (!interrupted && voiced >= barge && peakRms >= minPeakRms) {
      interrupted = true;
      onBargeIn?.();
    }
    // One hint per pause. Continuing speech resets quiet without cutting PCM
    // or starting transcription before the original utterance boundary.
    if (quiet === early && quiet < end && elapsed < max && elapsed - quiet >= min && peakRms >= minPeakRms) {
      onEarlyPause?.();
    }
    if (quiet < end && elapsed < max) return;
    const blocks = speech;
    const length = blocks.length - quiet;
    // Exclude pre-roll and trailing silence from both duration and voiced ratio.
    const activeFrames = elapsed - quiet;
    const voicedRatio = voiced / activeFrames;
    const valid = activeFrames >= min && peakRms >= minPeakRms && voicedRatio >= 0.30;
    const stats = { peakRms, voicedRatio, durationMs: activeFrames * size * 1000 / sampleRate };
    const carry = Math.min(preRoll, quiet);
    reset();
    // The quiet tail can already contain the soft onset of the next phrase.
    for (let i = blocks.length - carry; i < blocks.length; i++) ring[head++] = blocks[i];
    count = carry;
    if (!valid) return;
    const pcm = new Float32Array(length * size);
    for (let i = 0; i < length; i++) pcm.set(blocks[i], i * size);
    onUtterance?.(pcm, stats);
  }

  function push(samples) {
    for (let i = 0; i < samples.length;) {
      const n = Math.min(size - filled, samples.length - i);
      frame.set(samples.subarray(i, i + n), filled);
      filled += n;
      i += n;
      if (filled === size) {
        const block = frame;
        frame = new Float32Array(size);
        filled = 0;
        analyze(block);
      }
    }
  }

  return { push, reset, get speaking() { return !!speech; } };
}

const workletSource = `
  class VoiceInput extends AudioWorkletProcessor {
    constructor() {
      super();
      this.frame = new Float32Array(Math.round(sampleRate * 0.02));
      this.filled = 0;
    }
    process(inputs) {
      const mono = inputs[0]?.[0];
      if (!mono) return true;
      // One message per analysis frame instead of one per render quantum.
      for (let i = 0; i < mono.length; i++) {
        this.frame[this.filled++] = mono[i];
        if (this.filled === this.frame.length) {
          this.port.postMessage(this.frame);
          this.filled = 0;
        }
      }
      return true;
    }
  }
  registerProcessor('fish-voice-input', VoiceInput);
`;

async function createInput(context, feed) {
  if (context.audioWorklet && globalThis.AudioWorkletNode) {
    let url;
    try {
      url = URL.createObjectURL(new Blob([workletSource], { type: 'text/javascript' }));
      await context.audioWorklet.addModule(url);
      const node = new AudioWorkletNode(context, 'fish-voice-input', { channelCount: 1 });
      node.port.onmessage = event => feed(event.data);
      return node;
    } catch {
      // Some embedded browsers offer AudioWorklet but block blob modules.
    } finally {
      if (url) URL.revokeObjectURL(url);
    }
  }
  const node = context.createScriptProcessor(1024, 1, 1);
  node.onaudioprocess = event => feed(event.inputBuffer.getChannelData(0));
  return node;
}

export function createLiveVoiceController({
  onState, onSpeechStart, onBargeIn, onEarlyPause, onSpeechEnd, onUtterance, onError, isAgentRunning,
}) {
  let session = null;

  function updateState(run) {
    if (run !== session) return;
    const state = run.vad.speaking ? 'speaking' : run.request ? 'transcribing' : 'listening';
    if (state === run.state) return;
    run.state = state;
    onState?.(state);
  }

  function stop() {
    const run = session;
    if (!run) return;
    session = null;
    run.request?.abort();
    run.source?.disconnect();
    if (run.input) {
      if (run.input.port) run.input.port.close();
      else run.input.onaudioprocess = null;
      run.input.disconnect();
    }
    run.stream?.getTracks().forEach(track => track.stop());
    run.context?.close().catch(() => {});
    onState?.('off');
  }

  async function transcribe(run, pcm, stats) {
    // Only a complete, valid utterance can supersede a pending transcript.
    run.request?.abort();
    const request = run.request = new AbortController();
    const timeout = setTimeout(() => request.abort('timeout'), 15000);
    updateState(run);
    let text = '';
    try {
      onSpeechEnd?.();
      let lang = 'zh';
      try { if (globalThis.localStorage?.getItem('__lc_lang') === 'en') lang = 'en'; } catch {}
      const response = await fetch(`/_local/api/voice/transcribe?engine=auto&language=${encodeURIComponent(lang)}`, {
        method: 'POST',
        headers: { 'x-local-app': '1', 'content-type': 'audio/wav' },
        body: encodeWav16k(pcm, run.context.sampleRate),
        signal: request.signal,
      });
      const result = await response.json();
      if (request.signal.aborted) return;
      if (!response.ok || !result.ok || typeof result.text !== 'string') throw new Error(result.error || 'Transcription failed');
      text = result.text.trim();
    } catch (error) {
      if (!request.signal.aborted || request.signal.reason === 'timeout') onError?.(error, 'transcribe');
      return;
    } finally {
      clearTimeout(timeout);
      if (run.request === request) {
        run.request = null;
        updateState(run);
      }
    }
    if (isNoiseTranscript(text, stats)) return;
    await onUtterance?.({ text, isStop: isStopCommand(text) });
  }

  let grantedOnce = false;

  async function start({ automatic = false } = {}) {
    if (session) {
      if (session.context?.state === 'suspended') {
        session.context.resume().catch(() => {});
      }
      return;
    }
    const run = session = {};
    try {
      // On first open leave the permission prompt to an explicit mic click.
      // Once mic capture has succeeded once, never silently drop it on resume.
      if (automatic && !grantedOnce && navigator.permissions?.query) {
        const permission = await navigator.permissions.query({ name: 'microphone' }).catch(() => null);
        if (session !== run) return;
        if (permission && permission.state === 'denied') return stop();
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
      });
      grantedOnce = true;
      // A prompt can resolve after a hide, a toggle, or even a new session.
      if (session !== run) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      run.stream = stream;
      for (const track of stream.getTracks()) {
        track.onended = () => {
          if (session !== run) return;
          stop();
          onError?.(new Error('Microphone disconnected'), 'capture');
        };
      }
      const AudioContext = globalThis.AudioContext || globalThis.webkitAudioContext;
      const context = run.context = new AudioContext();
      context.onstatechange = () => {
        if (session === run && context.state === 'suspended') {
          context.resume().catch(() => {});
        }
      };
      if (context.state === 'suspended') {
        // resume() may never settle when the browser requires a user gesture.
        let timer;
        try {
          await Promise.race([context.resume(), new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error('Audio context suspended')), 1500);
          })]);
        } finally {
          clearTimeout(timer);
        }
        if (session !== run) return;
      }
      run.vad = createVadDetector({
        sampleRate: context.sampleRate,
        onSpeechStart() {
          updateState(run);
          onSpeechStart?.();
        },
        onBargeIn() {
          if (isAgentRunning?.()) onBargeIn?.();
        },
        onEarlyPause,
        onUtterance: (pcm, stats) => transcribe(run, pcm, stats),
      });
      const input = await createInput(context, samples => {
        if (session !== run) return;
        run.vad.push(samples);
        updateState(run); // Also return to listening after a too-short burst.
      });
      if (session !== run) {
        input.port?.close();
        input.disconnect();
        return;
      }
      run.input = input;
      run.source = context.createMediaStreamSource(stream);
      run.source.connect(input);
      // Neither processor writes to its output, so the graph stays live and silent.
      input.connect(context.destination);
      updateState(run);
    } catch (error) {
      if (session !== run) return;
      stop();
      if (!automatic) onError?.(error, 'capture');
    }
  }

  globalThis.addEventListener?.('pagehide', stop);
  return { start, stop };
}
