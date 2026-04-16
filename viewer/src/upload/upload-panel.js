/**
 * UploadPanel -- 이미지 업로드 + 도와줘! UI.
 */

export class UploadPanel {
  constructor({ onAnalysisComplete, onFileSelected }) {
    this.onAnalysisComplete = onAnalysisComplete;
    this.onFileSelected = onFileSelected || (() => {});
    this.container = null;
    this._selectedFile = null;
  }

  /**
   * DOM에 업로드 패널을 렌더링한다.
   */
  render(parentEl) {
    this.container = document.createElement('div');
    this.container.className = 'upload-panel';
    this.container.innerHTML = `
      <div class="upload-dropzone" id="dropzone">
        <p class="upload-label">이미지를 드래그 하거나<br/>클릭하여 업로드</p>
        <p class="upload-hint">JPG, PNG, WebP</p>
        <input type="file" id="file-input" accept="image/jpeg,image/png,image/webp" hidden />
      </div>
      <button class="upload-btn" id="analyze-btn" disabled>도와줘!</button>
      <div class="pipeline-progress" id="pipeline-progress"></div>
      <div class="upload-status" id="status"></div>
    `;

    parentEl.appendChild(this.container);

    const dropzone = this.container.querySelector('#dropzone');
    const fileInput = this.container.querySelector('#file-input');
    const analyzeBtn = this.container.querySelector('#analyze-btn');
    const status = this.container.querySelector('#status');

    // 클릭 업로드
    dropzone.addEventListener('click', () => fileInput.click());

    // 파일 선택
    fileInput.addEventListener('change', (e) => {
      const file = e.target.files[0];
      if (file) this._onFileSelected(file, dropzone, analyzeBtn);
    });

    // 드래그앤드롭
    dropzone.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropzone.classList.add('dragover');
    });
    dropzone.addEventListener('dragleave', () => {
      dropzone.classList.remove('dragover');
    });
    dropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropzone.classList.remove('dragover');
      const file = e.dataTransfer.files[0];
      if (file) this._onFileSelected(file, dropzone, analyzeBtn);
    });

    // 도와줘!
    analyzeBtn.addEventListener('click', () => {
      this._startAnalysis(status, analyzeBtn);
    });
  }

  _onFileSelected(file, dropzone, analyzeBtn) {
    if (!file.type.startsWith('image/')) return;
    this._selectedFile = file;

    const label = dropzone.querySelector('.upload-label');
    label.textContent = file.name;
    dropzone.classList.add('has-file');
    analyzeBtn.disabled = false;

    // 스테이지에 이미지 즉시 표시
    this.onFileSelected(file);
  }

  async _startAnalysis(statusEl, analyzeBtn) {
    if (!this._selectedFile) return;

    analyzeBtn.disabled = true;
    const progressEl = this.container.querySelector('#pipeline-progress');
    progressEl.innerHTML = '';
    statusEl.textContent = '이미지 업로드 중...';

    try {
      // 1. 이미지 업로드
      const base64 = await this._readFileAsBase64(this._selectedFile);
      const uploadResp = await fetch('/api/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileName: this._selectedFile.name,
          imageData: base64,
        }),
      });

      if (!uploadResp.ok) throw new Error('Upload failed');
      const { filePath } = await uploadResp.json();

      // 2. 파이프라인 실행 (백그라운드) + 폴링
      statusEl.textContent = '파이프라인 실행 중...';

      await fetch('/api/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imagePath: filePath }),
      });

      const bundle = await this._pollStatus(progressEl, statusEl);

      statusEl.textContent = '분석 완료!';
      this.onAnalysisComplete(bundle);
    } catch (err) {
      statusEl.textContent = `오류: ${err.message}`;
      analyzeBtn.disabled = false;
    }
  }

  _pollStatus(progressEl, statusEl) {
    const stageRows = new Map();

    return new Promise((resolve, reject) => {
      const poll = async () => {
        try {
          const resp = await fetch('/api/status');
          const state = await resp.json();

          if (state.status === 'idle') {
            setTimeout(poll, 500);
            return;
          }

          // 단계별 진행 업데이트
          for (const stage of (state.stages || [])) {
            if (!stageRows.has(stage.name)) {
              const row = document.createElement('div');
              row.className = 'progress-row running';
              row.innerHTML = `<span class="progress-name">${stage.name}</span><span class="progress-time">...</span>`;
              progressEl.appendChild(row);
              stageRows.set(stage.name, row);
            }
            const row = stageRows.get(stage.name);
            if (stage.status === 'done' && !row.classList.contains('done')) {
              row.classList.remove('running');
              row.classList.add('done');
              row.querySelector('.progress-time').textContent = `${stage.seconds}s`;
            }
          }

          // 현재 실행 중인 스테이지 표시
          const running = (state.stages || []).find(s => s.status === 'running');
          if (running) statusEl.textContent = `${running.name} 실행 중...`;

          if (state.status === 'complete') {
            statusEl.textContent = `완료! (${state.totalSeconds}s)`;
            resolve(state.bundle);
          } else if (state.status === 'error') {
            reject(new Error(state.error));
          } else {
            setTimeout(poll, 800);
          }
        } catch (err) {
          reject(err);
        }
      };

      setTimeout(poll, 500);
    });
  }

  _readFileAsBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = reader.result;
        // data:image/jpeg;base64,xxx -> xxx
        const base64 = result.split(',')[1];
        resolve(base64);
      };
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }
}
