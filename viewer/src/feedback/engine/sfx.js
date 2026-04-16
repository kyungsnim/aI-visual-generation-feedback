/**
 * SfxPlayer — sound-presets.json 기반 레이어 등장 효과음 재생.
 *
 * 사용법:
 *   1. loadPresets() — theme에서 sound-presets.json 로드
 *   2. syncTo(activeLayers, compTime, compRole) — 매 프레임 호출
 */

export class SfxPlayer {
  constructor() {
    this.presets = null;
    this._played = new Set();   // 이미 재생한 layerId (comp 전환 시 초기화)
    this._lastPlayed = {};      // 역할별 마지막 재생 파일 (연속 중복 방지)
    this._volume = 1.0;
    this._queue = [];           // 동시 등장 시 순차 재생 큐
    this._lastPlayTime = 0;     // 마지막 재생 시각
    this._minInterval = 150;    // 최소 재생 간격 (ms)
  }

  get loaded() { return !!this.presets; }

  /** sound-presets.json 로드 */
  async loadPresets(url = '/public/data/theme/type1/sound-presets.json') {
    try {
      const res = await fetch(url);
      if (!res.ok) return;
      this.presets = await res.json();
      console.log('[SfxPlayer] presets loaded');
    } catch (e) {
      console.warn('[SfxPlayer] failed to load presets:', e.message);
    }
  }

  /** comp 전환 시 재생 이력 초기화 */
  resetPlayed() {
    this._played.clear();
  }

  setVolume(v) {
    this._volume = Math.max(0, Math.min(1, v));
  }

  /**
   * 매 프레임 호출: 등장 시점인 레이어에 효과음 재생.
   * @param {Array} activeLayers - 현재 활성 레이어 목록
   * @param {number} compTime - comp 내부 시간
   * @param {string} compRole - comp role (intro/body/outro)
   */
  syncTo(activeLayers, compTime, compRole) {
    const candidates = [];
    for (const layer of activeLayers) {
      if (this._played.has(layer.id)) continue;

      // opacity가 0이면 아직 실제로 등장하지 않은 레이어 — 건너뛰기
      const opacity = this._getOpacityAt(layer, compTime);
      if (opacity <= 0) continue;

      const inPoint = layer.inPoint ?? 0;
      // 등장 직후 0.1초 이내에만 트리거 (seek 시 과거 레이어 무시)
      if (compTime < inPoint || compTime > inPoint + 0.1) continue;

      this._played.add(layer.id);

      // 레이어에 직접 지정된 soundFx 우선
      let soundFile = layer.soundFx;
      if (!soundFile) {
        const role = this._getLayerRole(layer);
        if (role) soundFile = this._resolveSound(role, compRole);
      }
      if (soundFile) candidates.push({ soundFile, layer });
    }

    // opacity가 0→양수로 전환된 레이어 감지 (spotlight 등장 시점)
    for (const layer of activeLayers) {
      if (this._played.has(layer.id)) continue;

      const opacity = this._getOpacityAt(layer, compTime);
      if (opacity <= 0) continue;

      // 직전 프레임(~0.034초 전)에는 opacity가 0이었는지 확인
      const prevOpacity = this._getOpacityAt(layer, compTime - 0.034);
      if (prevOpacity > 0) continue;

      this._played.add(layer.id);

      let soundFile = layer.soundFx;
      if (!soundFile) {
        const role = this._getLayerRole(layer);
        if (role) soundFile = this._resolveSound(role, compRole);
      }
      if (soundFile) candidates.push({ soundFile, layer });
    }

    // 동시 등장 시 우선순위 가장 높은 1개만 재생
    if (candidates.length > 0) {
      const best = candidates.sort((a, b) =>
        this._layerPriority(b.layer) - this._layerPriority(a.layer)
      )[0];
      this._play(best.soundFile);
    }
  }

  /** 특정 시점의 레이어 opacity 값을 키프레임에서 보간하여 반환 */
  _getOpacityAt(layer, time) {
    const opacityProp = layer.properties?.transform?.opacity;
    if (!opacityProp) return 100;

    const kfs = opacityProp.keyframes;
    if (!kfs || kfs.length === 0) {
      return opacityProp.value ?? 100;
    }

    // 첫 키프레임 이전
    if (time <= kfs[0].time) return kfs[0].value ?? 100;
    // 마지막 키프레임 이후
    if (time >= kfs[kfs.length - 1].time) return kfs[kfs.length - 1].value ?? 100;

    // 사이 구간 — 선형 보간
    for (let i = 0; i < kfs.length - 1; i++) {
      if (time >= kfs[i].time && time < kfs[i + 1].time) {
        const t = (time - kfs[i].time) / (kfs[i + 1].time - kfs[i].time);
        const v0 = kfs[i].value ?? 100;
        const v1 = kfs[i + 1].value ?? 100;
        return v0 + (v1 - v0) * t;
      }
    }
    return 100;
  }

  /** 레이어 역할 기반 사운드 우선순위 */
  _layerPriority(layer) {
    const id = layer.id || '';
    if (id.startsWith('lyr.av.')) return 200;
    if (id.includes('h1-title')) return 100;
    if (id.includes('h1-tag')) return 90;
    if (id.includes('h2-title')) return 80;
    if (id.includes('h2-tag')) return 70;
    if (id.includes('h3-title')) return 60;
    if (id.includes('h3-tag')) return 50;
    if (id.includes('highlight')) return 40;
    if (id.includes('base')) return 20;
    if (id.includes('ann-')) return 15;
    return 10;
  }

  /**
   * 이벤트 효과음 재생 (screen_transition, border_draw, attention)
   */
  playEvent(eventName) {
    if (!this.presets?.eventSfx) return;
    const soundFile = this.presets.eventSfx[eventName];
    if (soundFile) this._play(soundFile);
  }

  /** layer.id에서 역할 추출 */
  _getLayerRole(layer) {
    const id = layer.id || '';
    // lyr.txt.h1-tag → h1-tag
    // lyr.txt.base → base
    // lyr.txt.highlight-1 → highlight
    // lyr.av.img-xxx → image
    // lyr.av.svg-xxx → equation (SVG는 수식/도표)
    // lyr.av.vid-xxx → video

    if (id.includes('h1-tag')) return 'h1-tag';
    if (id.includes('h1-title')) return 'h1-title';
    if (id.includes('h2-tag')) return 'h2-tag';
    if (id.includes('h2-title')) return 'h2-title';
    if (id.includes('h3-tag')) return 'h3-tag';
    if (id.includes('h3-title')) return 'h3-title';
    if (id.includes('highlight')) return 'highlight';
    if (id.startsWith('lyr.txt.base')) return 'base';
    if (id.startsWith('lyr.av.vid-')) return 'video';
    if (id.startsWith('lyr.av.img-')) return 'image';
    if (id.startsWith('lyr.av.svg-')) return 'equation';

    // 기타 TextLayer → base 취급
    if (layer.type === 'TextLayer') return 'base';
    return null;
  }

  /** 역할 + compRole로 최종 사운드 파일 결정 */
  _resolveSound(role, compRole) {
    const overrides = this.presets?.compRoleOverrides?.[compRole];
    let sound = overrides?.[role] ?? this.presets?.layerSfx?.[role];

    if (sound === null || sound === undefined) return null;

    // 배열이면 랜덤 (연속 중복 방지)
    if (Array.isArray(sound)) {
      const last = this._lastPlayed[role];
      const candidates = sound.length > 1 && last
        ? sound.filter(s => s !== last)
        : sound;
      const picked = candidates[Math.floor(Math.random() * candidates.length)];
      this._lastPlayed[role] = picked;
      return picked;
    }

    return sound;
  }

  /** 오디오 재생 */
  _play(soundFile) {
    const basePath = this.presets?.basePath || '/public/assets/soundsfx/';
    const audio = new Audio(basePath + soundFile);
    audio.volume = this._volume;
    audio.play().catch(() => {});
  }
}
