/**
 * feedback-viewer.js -- 진입점.
 * 업로드 패널 + 피드백 재생 스테이지를 초기화한다.
 */

import { FeedbackRuntime } from './feedback/feedback-runtime.js';
import { UploadPanel } from './upload/upload-panel.js';

document.addEventListener('DOMContentLoaded', () => {
  const runtime = new FeedbackRuntime();

  // 업로드 패널
  const uploadPanel = new UploadPanel({
    onFileSelected: (file) => {
      runtime.previewImage(file);
    },
    onAnalysisComplete: (bundle) => {
      document.getElementById('app').classList.add('has-bundle');
      runtime.loadBundle(bundle);
    },
  });

  uploadPanel.render(document.getElementById('side-content'));

  // 레이아웃 연결
  const startBtn = document.getElementById('btn-start');
  const playBtn = document.getElementById('btn-play');
  const choiceEl = document.getElementById('btn-choice');
  runtime.attachLayout({
    stage: document.getElementById('stage'),
    viewport: document.getElementById('viewport'),
    navInfo: document.getElementById('nav-info'),
    startBtn,
    playBtn,
    choiceEl,
    markerVoiceEl: document.getElementById('marker-voice'),
    markerVisualEl: document.getElementById('marker-visual'),
  });

  // 첨삭 시작 버튼
  startBtn.addEventListener('click', () => runtime.start());

  // 재생/일시정지 버튼
  playBtn.addEventListener('click', () => runtime.togglePlay());

  // "아 알겠다" -> 첨삭 종료
  document.getElementById('btn-gotit').addEventListener('click', () => runtime.finish());

  // "모르겠어" -> 해설 comp 재생
  document.getElementById('btn-help').addEventListener('click', () => runtime.showSolution());

  // 네비게이션 버튼
  document.getElementById('btn-prev').addEventListener('click', () => runtime.prev());
  document.getElementById('btn-next').addEventListener('click', () => runtime.next());

  // 스페이스바: 재생/일시정지
  document.addEventListener('keydown', (e) => {
    if (e.code === 'Space' && e.target.tagName !== 'INPUT' && e.target.tagName !== 'TEXTAREA') {
      e.preventDefault();
      runtime.togglePlay();
    }
  });

  // Shift + 마우스: 스테이지 좌표 표시
  const coordDisplay = document.getElementById('coord-display');
  const viewport = document.getElementById('viewport');
  const stageEl = document.getElementById('stage');

  viewport.addEventListener('mousemove', (e) => {
    if (!e.shiftKey) {
      coordDisplay.style.display = 'none';
      return;
    }
    const vpRect = viewport.getBoundingClientRect();
    const localX = e.clientX - vpRect.left;
    const localY = e.clientY - vpRect.top;

    // 스테이지의 현재 transform에서 scale과 offset 추출
    const stageStyle = stageEl.style.transform || '';
    const translateMatch = stageStyle.match(/translate\(([\d.]+)px,\s*([\d.]+)px\)/);
    const scaleMatch = stageStyle.match(/scale\(([\d.]+)\)/);
    const tx = translateMatch ? parseFloat(translateMatch[1]) : 0;
    const ty = translateMatch ? parseFloat(translateMatch[2]) : 0;
    const sc = scaleMatch ? parseFloat(scaleMatch[1]) : 1;

    const stageX = Math.round((localX - tx) / sc);
    const stageY = Math.round((localY - ty) / sc);

    coordDisplay.textContent = `x: ${stageX}  y: ${stageY}`;
    coordDisplay.style.display = 'block';
    coordDisplay.style.left = localX + 14 + 'px';
    coordDisplay.style.top = localY + 14 + 'px';
  });

  viewport.addEventListener('mouseleave', () => {
    coordDisplay.style.display = 'none';
  });

  // DEV: 번들 JSON + 이미지 불러오기
  const devInput = document.getElementById('dev-load-input');
  const devHint = document.getElementById('dev-hint');
  devInput.addEventListener('change', async (e) => {
    const files = Array.from(e.target.files);
    if (!files.length) return;

    let jsonFile = null;
    let imageFile = null;
    for (const f of files) {
      if (f.name.endsWith('.json')) jsonFile = f;
      else if (f.type.startsWith('image/')) imageFile = f;
    }

    if (!jsonFile) {
      devHint.textContent = 'JSON 파일이 없습니다';
      return;
    }

    devHint.textContent = '로딩...';

    const text = await jsonFile.text();
    const bundle = JSON.parse(text);

    // 이미지가 있으면 미리보기 먼저 (blob URL 생성)
    if (imageFile) {
      runtime.previewImage(imageFile);
    }

    document.getElementById('app').classList.add('has-bundle');
    runtime.loadBundle(bundle);
    devHint.textContent = `${jsonFile.name} 로드 완료`;
    devInput.value = '';
  });
});
