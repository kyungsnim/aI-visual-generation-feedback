/**
 * FeedbackRuntime -- 피드백 번들 재생 런타임.
 *
 * comp 단위 네비게이션(이전/다음)으로 동작한다.
 * 각 comp 진입 시 marker 순서대로 자동 재생한다.
 * TTS: AudioPlayer.loadFromBundle + syncTo (lecture와 동일)
 * 텍스트: 나눔펜 필기 이펙트 (SVG mask + stroke-dashoffset)
 * 테두리: 트림패스 애니메이션 (stroke-dasharray)
 */

import { Timeline } from './engine/timeline.js';
import { AudioPlayer } from './engine/audio.js';
// 나눔펜 이펙트 동적 로드 (import 실패해도 뷰어는 동작)
let syncNanumPenAnimation = null;
import('./effects/nanumpen-effect/nanumpen-effect.js')
  .then((mod) => { syncNanumPenAnimation = mod.syncNanumPenAnimation; })
  .catch((err) => { console.warn('[NanumPen] effect load failed, using fallback:', err.message); });

// SVG 크레용 효과
let applyCrayonEffect = null;
import('./effects/svg/crayon-effect.js')
  .then((mod) => { applyCrayonEffect = mod.applyCrayonEffect; })
  .catch((err) => { console.warn('[Crayon] effect load failed:', err.message); });

// sqrt DOM 변환
let convertSqrtToSVG = null;
import('./effects/nanumpen-effect/nanumpen-sqrt.js')
  .then((mod) => { convertSqrtToSVG = mod.convertSqrtToSVG; })
  .catch((err) => { console.warn('[Sqrt] effect load failed:', err.message); });

const _isNanumPen = (layer) => {
  const family = layer?.properties?.textDocument?.fontFamily || '';
  return /nanumpen/i.test(family);
};

// 나눔펜 이펙트 속도 (균일)
const _getSpeedScale = () => 0.25;

export class FeedbackRuntime {
  constructor() {
    this.stage = null;
    this.viewport = null;
    this.navInfo = null;
    this.startBtn = null;
    this.playBtn = null;
    this.markerVoiceEl = null;
    this.markerVisualEl = null;

    this.bundle = null;
    this.compositions = [];
    this.currentCompIndex = 0;
    this.currentComp = null;

    this._layerElements = new Map();    // layer.id -> DOM element
    this._layerData = new Map();        // layer.id -> layer JSON
    this._nanumpenStates = new Map();   // layer.id -> animation state
    this._trimPathEls = new Map();      // layer.id -> { svgPaths[], duration, inPoint }
    this._playing = false;
    this._started = false;
    this._previewBlobUrl = null;
    this.choiceEl = null;               // "아 알겠다" + "모르겠어" 컨테이너
    this._feedbackComps = [];
    this._continuationComps = [];
    this._helpUnlocked = false;

    this.audio = new AudioPlayer();
    this.timeline = new Timeline({
      onFrame: (time) => this._onFrame(time),
    });
    this.timeline.onEnd = () => {
      this._playing = false;
      this._updatePlayBtn();
      this._onCompEnd();
    };
  }

  attachLayout({ stage, viewport, navInfo, startBtn, playBtn, choiceEl, markerVoiceEl, markerVisualEl }) {
    this.stage = stage;
    this.viewport = viewport;
    this.navInfo = navInfo;
    this.startBtn = startBtn;
    this.playBtn = playBtn;
    this.choiceEl = choiceEl;
    this.markerVoiceEl = markerVoiceEl;
    this.markerVisualEl = markerVisualEl;

    this._fitStage();
    const ro = new ResizeObserver(() => this._fitStage());
    ro.observe(viewport);
  }

  loadBundle(bundle) {
    this.bundle = bundle;
    const project = bundle?.project || {};
    this.compositions = project.compositions || [];
    this._started = false;
    this._helpUnlocked = false;

    if (this._previewBlobUrl) {
      const studentItem = project.items?.find(i => i.id === 'itm.student-image');
      if (studentItem) {
        studentItem.link = this._previewBlobUrl;
      }
    }

    // comp를 역할별로 분류: 첨삭(feedback/correction) vs 해설(continuation)
    this._feedbackComps = [];
    this._continuationComps = [];
    for (let i = 0; i < this.compositions.length; i++) {
      const markers = this.compositions[i].markers || [];
      const hasContinuation = markers.some(m =>
        m.parameters?.feedback_type === 'solution_continuation'
        || m.parameters?.feedback_type === 'continuation'
      );
      // comp 자체의 role도 확인 (번들에 role 필드가 있을 수 있음)
      const role = this.compositions[i].role;
      if (role === 'continuation' || hasContinuation) {
        this._continuationComps.push(i);
      } else {
        this._feedbackComps.push(i);
      }
    }

    if (this.startBtn) {
      this.startBtn.style.display = 'block';
      this.startBtn.textContent = '첨삭 시작';
    }
    if (this.choiceEl) this.choiceEl.style.display = 'none';
    this._updateNav();
  }

  previewImage(file) {
    if (!this.stage) return;
    this._clearStage();
    this.stage.style.backgroundColor = '#fff';

    this._previewBlobUrl = URL.createObjectURL(file);
    const url = this._previewBlobUrl;
    const img = new Image();
    img.onload = () => {
      // coord_transform.py와 동일: 좌상단 (200, 200) 고정
      const imgX = 40, imgY = 40;
      const marginR = 40, marginB = 40;
      const usableW = 1920 - imgX - marginR;
      const usableH = 1080 - imgY - marginB;
      const scale = Math.min(usableW / img.naturalWidth, usableH / img.naturalHeight);
      const w = img.naturalWidth * scale;
      const h = img.naturalHeight * scale;
      const cx = imgX + w / 2;
      const cy = imgY + h / 2;

      const el = document.createElement('img');
      el.src = url;
      el.style.position = 'absolute';
      el.style.width = `${img.naturalWidth}px`;
      el.style.height = `${img.naturalHeight}px`;
      el.style.left = `${cx}px`;
      el.style.top = `${cy}px`;
      el.style.transform = `translate(-50%, -50%) scale(${scale})`;
      el.style.transformOrigin = 'center center';
      this.stage.appendChild(el);
    };
    img.src = url;
  }

  async start() {
    if (this.compositions.length === 0) return;
    this._started = true;
    if (this.startBtn) this.startBtn.style.display = 'none';
    // 첫 번째 첨삭 comp부터 시작
    const firstIdx = this._feedbackComps.length > 0 ? this._feedbackComps[0] : 0;
    await this._loadComp(firstIdx);
  }

  /** "모르겠어" 클릭 -> 해설 comp 재생 */
  async showSolution() {
    if (this._continuationComps.length === 0) return;
    this._helpUnlocked = true;
    if (this.choiceEl) this.choiceEl.style.display = 'none';
    await this._loadComp(this._continuationComps[0]);
  }

  /** "아 알겠다" 클릭 -> 첨삭 종료 */
  finish() {
    if (this.choiceEl) this.choiceEl.style.display = 'none';
    this.timeline.pause();
    this._playing = false;
    this._updatePlayBtn();
  }

  togglePlay() {
    if (!this._started) return;
    if (this._playing) {
      this.timeline.pause();
      this._playing = false;
    } else {
      this.timeline.play();
      this._playing = true;
    }
    this._updatePlayBtn();
  }

  async next() {
    if (!this._started) return;
    const nextIdx = this.currentCompIndex + 1;
    if (nextIdx >= this.compositions.length) return;

    // 해설 comp는 "모르겠어!"를 통해서만 진입 가능
    if (this._continuationComps.includes(nextIdx) && !this._helpUnlocked) return;

    await this._loadComp(nextIdx);
  }

  async prev() {
    if (!this._started) return;
    if (this.currentCompIndex > 0) {
      await this._loadComp(this.currentCompIndex - 1);
    }
  }

  // -- 내부 --

  _fitStage() {
    if (!this.viewport || !this.stage) return;
    const vw = this.viewport.clientWidth;
    const vh = this.viewport.clientHeight;
    const pad = 16;
    const scale = Math.min((vw - pad * 2) / 1920, (vh - pad * 2) / 1080);
    const scaledW = 1920 * scale;
    const scaledH = 1080 * scale;
    const offsetX = (vw - scaledW) / 2;
    const offsetY = (vh - scaledH) / 2;
    this.stage.style.transform = `translate(${offsetX}px, ${offsetY}px) scale(${scale})`;
    this.stage.style.transformOrigin = '0 0';
  }

  _onCompEnd() {
    // 현재 comp가 첨삭 comp의 마지막이고 해설 comp가 있으면 "모르겠어!" 표시
    const isFeedbackComp = this._feedbackComps.includes(this.currentCompIndex);
    const isLastFeedback = isFeedbackComp &&
      this.currentCompIndex === this._feedbackComps[this._feedbackComps.length - 1];

    if (isLastFeedback && this._continuationComps.length > 0 && !this._helpUnlocked) {
      if (this.choiceEl) this.choiceEl.style.display = 'flex';
    }
  }

  _updatePlayBtn() {
    if (!this.playBtn) return;
    // ▶ = 재생, ⏸ = 일시정지 (HTML entity)
    this.playBtn.innerHTML = this._playing ? '&#9646;&#9646;' : '&#9654;';
  }

  _updateNav() {
    if (!this.navInfo) return;
    if (!this._started || this.compositions.length === 0) {
      this.navInfo.textContent = '-';
    } else {
      this.navInfo.textContent = `${this.currentCompIndex + 1} / ${this.compositions.length}`;
    }
  }

  async _loadComp(index) {
    this.timeline.pause();
    this._playing = false;
    this.currentCompIndex = index;
    this.currentComp = this.compositions[index];
    this._updateNav();
    this._clearStage();

    if (this.currentComp.bgColor) {
      this.stage.style.backgroundColor = this.currentComp.bgColor;
    }

    const layers = this.currentComp.layers || [];
    const sorted = [...layers].sort((a, b) => (b.index || 0) - (a.index || 0));
    for (const layer of sorted) {
      const el = this._createLayerElement(layer);
      if (el) {
        this.stage.appendChild(el);
        this._layerElements.set(layer.id, el);
        this._layerData.set(layer.id, layer);
      }
    }

    const compTimeline = [{
      comp: this.currentComp,
      globalStart: 0,
      globalEnd: this.currentComp.duration || 10,
    }];
    this.audio.loadFromBundle(compTimeline);

    // 첫 TTS 프리페치 완료까지 대기한 후 재생 시작
    await this.audio.prefetchFirst();

    const duration = this.currentComp.duration || 10;
    this.timeline.setDuration(duration);
    this.timeline.seek(0);
    this.timeline.play();
    this._playing = true;
    this._updatePlayBtn();
  }

  _clearStage() {
    if (this.stage) this.stage.innerHTML = '';
    this._layerElements.clear();
    this._layerData.clear();
    this._nanumpenStates.clear();
    this._trimPathEls.clear();
    this.audio.onSeek();
  }

  _createLayerElement(layer) {
    const type = layer.type;
    const transform = layer.properties?.transform || {};
    const pos = transform.position?.value || [0, 0, 0];
    const scale = transform.scale?.value || [100, 100, 100];

    const el = document.createElement('div');
    el.className = `layer layer-${type.toLowerCase()}`;
    el.dataset.layerId = layer.id;
    el.dataset.inPoint = layer.inPoint ?? 0;
    el.dataset.outPoint = layer.outPoint ?? 9999;
    el.style.position = 'absolute';
    el.style.opacity = '0';

    if (type === 'AVLayer') {
      return this._createAVLayer(el, layer, pos, scale);
    } else if (type === 'TextLayer') {
      return this._createTextLayer(el, layer, pos);
    } else if (type === 'ShapeLayer') {
      return this._createShapeLayer(el, layer, pos);
    }
    return null;
  }

  _createAVLayer(el, layer, pos, scale) {
    const source = layer.source || layer.sourceItemId;
    const item = this.bundle?.project?.items?.find(i => i.id === source);
    if (!item) return null;

    const [imgW, imgH] = item.size || [1920, 1080];
    const link = item.link || '';
    const isSvg = link.toLowerCase().endsWith('.svg');

    el.style.left = `${pos[0]}px`;
    el.style.top = `${pos[1]}px`;
    el.style.transform = `translate(-50%, -50%) scale(${scale[0] / 100}, ${scale[1] / 100})`;
    el.style.opacity = '1';

    if (isSvg) {
      // SVG: inline으로 로드하여 크레용 효과 적용
      el.style.width = `${imgW}px`;
      el.style.height = `${imgH}px`;
      fetch(link)
        .then(res => {
          if (!res.ok) throw new Error(res.status);
          return res.text();
        })
        .then(svgText => {
          const parser = new DOMParser();
          const doc = parser.parseFromString(svgText, 'image/svg+xml');
          const svg = doc.querySelector('svg');
          if (svg) {
            svg.style.width = '100%';
            svg.style.height = '100%';
            svg.removeAttribute('width');
            svg.removeAttribute('height');
            el.appendChild(svg);
            if (applyCrayonEffect) applyCrayonEffect(svg);
          }
        })
        .catch(() => {
          // fallback: img 태그
          const img = document.createElement('img');
          img.src = link;
          img.style.width = `${imgW}px`;
          img.style.height = `${imgH}px`;
          el.appendChild(img);
        });
    } else {
      // 이미지/기타: 기존 img 렌더링
      const img = document.createElement('img');
      img.src = link;
      img.style.width = `${imgW}px`;
      img.style.height = `${imgH}px`;
      el.appendChild(img);
    }

    return el;
  }

  _createTextLayer(el, layer, pos) {
    const textDoc = layer.properties?.textDocument || {};
    const content = layer.textContent?.plainText || '';
    const behavior = layer.behavior || 'FadeIn';

    // 살짝 기울여서 손글씨 느낌
    const tilt = -5 + Math.random() * 3.0;  // -5 ~ -2도
    el.style.left = `${pos[0]}px`;
    el.style.top = `${pos[1]}px`;
    el.style.fontFamily = textDoc.fontFamily || 'NanumPen';
    el.style.fontSize = `${textDoc.fontSize || 24}px`;
    const color = textDoc.fillColor || '#333333';
    el.style.color = color;
    el.style.whiteSpace = 'pre-wrap';
    el.style.maxWidth = '500px';
    el.style.lineHeight = '1.6';
    el.style.transform = `rotate(${tilt}deg)`;
    el.style.textShadow = `0 0 8px ${color}40, 0 0 16px ${color}20`;
    el.textContent = content;
    el.dataset.behavior = behavior;
    el.dataset.fullText = content;

    // \sqrt{...} 포함 시 DOM 기반 루트 기호로 변환
    if (content.includes('\\sqrt{') && convertSqrtToSVG) {
      el.innerHTML = content;
      convertSqrtToSVG(el, color);
    }

    // 나눔펜 behavior면 나중에 _onFrame에서 syncNanumPenAnimation 호출
    if (behavior === 'NanumPen') {
      el.textContent = '';
    } else if (behavior === 'TypeOn') {
      el.textContent = '';
    }

    return el;
  }

  _createShapeLayer(el, layer, pos) {
    const shapes = layer.shapes || [];
    const trimPaths = layer.trimPaths;

    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.style.overflow = 'visible';
    svg.style.position = 'absolute';
    svg.style.left = '0';
    svg.style.top = '0';

    // trimPaths가 있으면 position을 (0,0)으로 — rect가 절대 좌표를 가짐
    if (trimPaths) {
      svg.setAttribute('width', '1920');
      svg.setAttribute('height', '1080');
      el.style.left = '0';
      el.style.top = '0';
      el.style.width = '0';
      el.style.height = '0';
    } else {
      svg.setAttribute('width', '200');
      svg.setAttribute('height', '200');
      el.style.left = `${pos[0]}px`;
      el.style.top = `${pos[1]}px`;
      el.style.transform = 'translate(-50%, -50%)';
      el.style.width = '0';
      el.style.height = '0';
    }

    const svgPaths = [];

    for (const shape of shapes) {
      if (shape.type === 'path') {
        const path = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
        const points = (shape.vertices || []).map(v => v.join(',')).join(' ');
        path.setAttribute('points', points);
        path.setAttribute('fill', 'none');
        path.setAttribute('stroke', shape.stroke?.color || '#E53935');
        path.setAttribute('stroke-width', shape.stroke?.width || 3);
        path.setAttribute('stroke-linecap', 'round');
        path.setAttribute('stroke-linejoin', 'round');
        svg.appendChild(path);
        svgPaths.push(path);

      } else if (shape.type === 'ellipse') {
        const ellipse = document.createElementNS('http://www.w3.org/2000/svg', 'ellipse');
        const [w, h] = shape.size || [60, 40];
        ellipse.setAttribute('cx', '0');
        ellipse.setAttribute('cy', '0');
        ellipse.setAttribute('rx', w / 2);
        ellipse.setAttribute('ry', h / 2);
        ellipse.setAttribute('fill', 'none');
        ellipse.setAttribute('stroke', shape.stroke?.color || '#E53935');
        ellipse.setAttribute('stroke-width', shape.stroke?.width || 3);
        svg.appendChild(ellipse);
        svgPaths.push(ellipse);

      } else if (shape.type === 'rect') {
        const [rx, ry] = shape.position || [0, 0];
        const [rw, rh] = shape.size || [100, 50];
        const roundness = shape.roundness || 0;
        const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
        rect.setAttribute('x', rx - rw / 2);
        rect.setAttribute('y', ry - rh / 2);
        rect.setAttribute('width', rw);
        rect.setAttribute('height', rh);
        rect.setAttribute('rx', roundness);
        rect.setAttribute('ry', roundness);
        rect.setAttribute('fill', 'none');
        rect.setAttribute('stroke', shape.stroke?.color || '#E53935');
        rect.setAttribute('stroke-width', shape.stroke?.width || 2);
        svg.appendChild(rect);
        svgPaths.push(rect);
      }
    }

    // 트림패스: stroke-dasharray 초기 설정
    if (trimPaths && svgPaths.length > 0) {
      for (const p of svgPaths) {
        // getTotalLength는 DOM에 추가된 후에만 사용 가능하므로
        // _onFrame에서 초기화
        p.dataset.trimInit = 'false';
      }
      this._trimPathEls.set(layer.id, {
        paths: svgPaths,
        duration: trimPaths.duration || 0.6,
        inPoint: layer.inPoint ?? 0,
      });
    }

    el.appendChild(svg);
    return el;
  }

  _onFrame(time) {
    this.audio.syncTo(time, this._playing);
    this._updateMarkerStrip(time);

    for (const [layerId, el] of this._layerElements) {
      const inPoint = parseFloat(el.dataset.inPoint) || 0;
      const outPoint = parseFloat(el.dataset.outPoint) || 9999;
      const layer = this._layerData.get(layerId);

      if (time >= inPoint && time < outPoint) {
        el.style.opacity = '1';
        const elapsed = time - inPoint;

        // 트림패스 애니메이션
        const trimInfo = this._trimPathEls.get(layerId);
        if (trimInfo) {
          this._animateTrimPaths(trimInfo, elapsed);
        }

        // 나눔펜 / TypeOn 텍스트 애니메이션
        if (el.dataset.behavior === 'NanumPen' || el.dataset.behavior === 'TypeOn') {
          if (syncNanumPenAnimation && _isNanumPen(layer)) {
            try {
              const text = layer.textContent?.plainText || '';
              syncNanumPenAnimation(el, layer, time, { speedScale: _getSpeedScale(text) });
            } catch {
              this._fallbackTypeOn(el, elapsed);
            }
          } else {
            this._fallbackTypeOn(el, elapsed);
          }
        }

      } else if (time < inPoint) {
        el.style.opacity = '0';
      }
    }
  }

  _fallbackTypeOn(el, elapsed) {
    const fullText = el.dataset.fullText;
    if (!fullText) return;
    const charsPerSec = 14;
    const charCount = Math.min(Math.floor(elapsed * charsPerSec), fullText.length);
    el.textContent = fullText.substring(0, charCount);
  }

  _animateTrimPaths(trimInfo, elapsed) {
    const { paths, duration } = trimInfo;
    const progress = Math.min(elapsed / duration, 1.0);

    for (const p of paths) {
      // 첫 프레임에서 pathLength 초기화
      if (p.dataset.trimInit === 'false') {
        try {
          const len = p.getTotalLength();
          p.setAttribute('pathLength', '1');
          p.style.strokeDasharray = '1 1';
          p.style.strokeDashoffset = '1';
          p.dataset.trimInit = 'true';
        } catch {
          p.dataset.trimInit = 'skip';
        }
      }

      if (p.dataset.trimInit === 'true') {
        p.style.strokeDashoffset = `${1 - progress}`;
      }
    }
  }

  _updateMarkerStrip(time) {
    if (!this.markerVoiceEl || !this.markerVisualEl) return;
    const markers = this.currentComp?.markers || [];

    let active = null;
    for (const m of markers) {
      const mStart = m.time || 0;
      const mEnd = mStart + (m.duration || 0);
      if (time >= mStart && time < mEnd) {
        active = m;
        break;
      }
    }

    if (active) {
      this.markerVoiceEl.textContent = active.parameters?.voiceScript || '';
      this.markerVisualEl.textContent = active.parameters?.visualScript || '';
    } else {
      this.markerVoiceEl.textContent = '';
      this.markerVisualEl.textContent = '';
    }
  }
}
