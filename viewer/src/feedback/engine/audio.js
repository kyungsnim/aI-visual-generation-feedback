/**
 * AudioPlayer — 런타임 TTS 합성 + 캐시 + 프리페칭으로 타임라인 동기화 재생.
 *
 * chalk-web 방식: voiceScript를 /api/tts/synthesize 프록시로 보내
 * Typecast text-to-speech API에서 실시간 합성 → blob URL → Audio 재생.
 *
 * 사용법:
 *   1. loadFromBundle(globalTimeline) — 마커 스케줄 구축 (오디오 데이터 로드 X)
 *   2. syncTo(globalTime, playing) — 매 프레임 호출
 */

const PREFETCH_AHEAD = 2;           // 현재 마커 기준 다음 N개 프리페칭
const TTS_TIMEOUT_MS = 15_000;      // TTS 요청 타임아웃

export class AudioPlayer {
  constructor() {
    /** @type {Map<string, {blobUrl: string, audio: HTMLAudioElement}>} */
    this._cache = new Map();         // markerId → { blobUrl, audio }
    /** @type {Set<string>} */
    this._pending = new Set();       // 현재 합성 중인 markerId
    this.markerSchedule = [];        // [{ markerId, globalStart, globalEnd, voiceScript }]
    this._activeMarkerId = null;
    this._activeAudio = null;
    this._loaded = false;
  }

  get loaded() { return this._loaded; }

  /**
   * 첫 번째 마커의 TTS를 미리 합성하여 캐시에 저장.
   * 재생 시작 전에 호출하여 첫 마커 음성 지연을 방지.
   */
  async prefetchFirst() {
    if (!this._loaded || this.markerSchedule.length === 0) return;
    const first = this.markerSchedule[0];
    if (!first.voiceScript) return;
    if (this._cache.has(first.markerId)) return;
    await this._synthesize(first.markerId, first.voiceScript);
  }

  /**
   * 번들의 globalTimeline에서 마커 스케줄만 구축.
   * 오디오 데이터는 로드하지 않고, 재생 시점에 실시간 합성.
   */
  async loadFromBundle(globalTimeline) {
    this.markerSchedule = [];
    this._cache.clear();
    this._pending.clear();
    this._activeMarkerId = null;
    this._activeAudio = null;

    for (const entry of globalTimeline) {
      const allMarkers = entry.comp.markers || [];

      for (const m of allMarkers) {
        const mStart = (m.time || 0) + entry.globalStart;
        const mEnd = mStart + (m.duration || 0);
        const markerId = (m.id || '').replace(/^mrk\./, '');
        const voiceScript = m.parameters?.voiceScript || '';

        // base64 audioData가 있으면 여전히 호환 (기존 번들 지원)
        const audioData = m.parameters?.audioData;
        if (audioData && audioData.startsWith('data:audio')) {
          const blobUrl = audioData;
          const audio = new Audio(blobUrl);
          this._cache.set(markerId, { blobUrl, audio });
        }

        this.markerSchedule.push({ markerId, globalStart: mStart, globalEnd: mEnd, voiceScript });
      }
    }

    this._loaded = this.markerSchedule.length > 0;
    console.log(`AudioPlayer: ${this.markerSchedule.length} markers scheduled (runtime TTS mode)`);
  }

  /** 매 프레임 호출: 현재 시간에 맞는 마커 오디오 재생 */
  syncTo(globalTime, playing) {
    if (!this._loaded) return;

    if (!playing) {
      this._pauseCurrent();
      return;
    }

    // 현재 시간에 해당하는 마커 찾기
    let currentIdx = -1;
    for (let i = 0; i < this.markerSchedule.length; i++) {
      const m = this.markerSchedule[i];
      if (globalTime >= m.globalStart && globalTime < m.globalEnd) {
        currentIdx = i;
        break;
      }
    }

    if (currentIdx === -1) {
      this._stopCurrent();
      return;
    }

    const current = this.markerSchedule[currentIdx];

    // 이미 같은 마커 재생 중이면 스킵
    if (this._activeMarkerId === current.markerId) {
      return;
    }

    // 새 마커 시작 → 이전 오디오 끊고 새로 재생
    this._stopCurrent();
    this._playMarker(current, globalTime);

    // 다음 N개 마커 프리페칭
    this._prefetch(currentIdx);
  }

  onSeek() {
    this._stopCurrent();
  }

  // ─── 내부 메서드 ───────────────────────────────────────────

  /** 마커 오디오 재생 (캐시 히트 시 즉시, 미스 시 합성 후 재생) */
  async _playMarker(marker, globalTime) {
    const { markerId, globalStart, globalEnd, voiceScript } = marker;
    const scheduledDuration = globalEnd - globalStart;

    // 캐시에 있으면 즉시 재생
    const cached = this._cache.get(markerId);
    if (cached) {
      this._startPlayback(cached.audio, markerId, globalTime - globalStart, scheduledDuration);
      return;
    }

    // 합성 필요
    if (!voiceScript) return;

    try {
      const entry = await this._synthesize(markerId, voiceScript);
      if (!entry) return;
      // 합성 완료 시점에 여전히 이 마커 구간이면 재생
      if (this._activeMarkerId === null) {
        this._startPlayback(entry.audio, markerId, 0, scheduledDuration);
      }
    } catch (e) {
      console.warn(`[AudioPlayer] TTS failed for ${markerId}:`, e);
    }
  }

  /** Audio 엘리먼트로 재생 시작, 실제 오디오를 scheduled duration에 맞춰 playbackRate 조정 */
  _startPlayback(audio, markerId, offset, scheduledDuration) {
    // 실제 MP3 길이와 파이프라인 duration이 다르면 playbackRate로 보정
    const audioDuration = audio.duration;
    if (audioDuration && isFinite(audioDuration) && scheduledDuration > 0) {
      const rate = audioDuration / scheduledDuration;
      // 0.8x ~ 1.3x 범위 내에서만 보정 (너무 극단적이면 무시)
      audio.playbackRate = (rate >= 0.8 && rate <= 1.3) ? rate : 1.0;
    } else {
      audio.playbackRate = 1.0;
    }

    audio.currentTime = offset * audio.playbackRate;
    audio.play().catch(() => {});
    this._activeAudio = audio;
    this._activeMarkerId = markerId;
  }

  /** 현재 재생 정지 */
  _stopCurrent() {
    if (this._activeAudio) {
      this._activeAudio.pause();
      this._activeAudio.currentTime = 0;
      this._activeAudio = null;
      this._activeMarkerId = null;
    }
  }

  /** 현재 재생 일시정지 */
  _pauseCurrent() {
    if (this._activeAudio) {
      this._activeAudio.pause();
    }
  }

  /** 다음 N개 마커 백그라운드 프리페칭 */
  _prefetch(currentIdx) {
    for (let i = 1; i <= PREFETCH_AHEAD; i++) {
      const nextIdx = currentIdx + i;
      if (nextIdx >= this.markerSchedule.length) break;

      const next = this.markerSchedule[nextIdx];
      if (!next.voiceScript) continue;
      if (this._cache.has(next.markerId)) continue;
      if (this._pending.has(next.markerId)) continue;

      // 백그라운드 합성 (결과는 캐시에 저장)
      this._synthesize(next.markerId, next.voiceScript).catch(() => {});
    }
  }

  /**
   * voiceScript를 /api/tts/synthesize 프록시로 보내 합성.
   * 결과를 캐시에 저장하고 반환.
   */
  async _synthesize(markerId, voiceScript) {
    if (this._cache.has(markerId)) return this._cache.get(markerId);
    if (this._pending.has(markerId)) return null; // 이미 합성 중

    this._pending.add(markerId);

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), TTS_TIMEOUT_MS);

      const res = await fetch('/api/tts/synthesize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ script: voiceScript }),
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      if (!res.ok) {
        throw new Error(`TTS API ${res.status}`);
      }

      const blob = await res.blob();
      const blobUrl = URL.createObjectURL(blob);
      const audio = new Audio(blobUrl);

      // 로드 완료 대기
      await new Promise((resolve, reject) => {
        audio.addEventListener('canplaythrough', resolve, { once: true });
        audio.addEventListener('error', reject, { once: true });
      });

      const entry = { blobUrl, audio };
      this._cache.set(markerId, entry);
      return entry;
    } finally {
      this._pending.delete(markerId);
    }
  }
}
