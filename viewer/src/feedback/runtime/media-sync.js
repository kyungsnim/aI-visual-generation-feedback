export function onGlobalFrame(runtime, globalTime) {
  let targetIdx = 0;
  for (let i = 0; i < runtime.globalTimeline.length; i += 1) {
    const entry = runtime.globalTimeline[i];
    if (globalTime >= entry.globalStart && globalTime < entry.globalEnd) {
      targetIdx = i;
      break;
    }
    if (i === runtime.globalTimeline.length - 1) {
      targetIdx = i;
    }
  }

  if (targetIdx !== runtime.currentCompIndex) {
    runtime._loadComp(targetIdx);
  }

  const entry = runtime.globalTimeline[targetIdx];
  const compTime = globalTime - entry.globalStart;

  runtime._renderFrame(compTime);
  runtime.controls.update(globalTime, runtime.totalDuration);
  runtime.markerOverlay?.update(globalTime);
  runtime.audio.syncTo(globalTime, runtime.timeline.playing);
}

export function onPlayToggle(runtime, playing) {
  if (playing) {
    if (runtime._nanumpenFontsPending) {
      runtime._resumePlaybackAfterNanumpenFonts = true;
      runtime.timeline.pause();
      runtime.controls.updatePlayBtn(false);
      runtime._nanumpenFontsReadyPromise.then(() => {
        if (!runtime._resumePlaybackAfterNanumpenFonts) return;
        runtime._resumePlaybackAfterNanumpenFonts = false;
        runtime._manualZoom = null;
        runtime._panX = 0;
        runtime._panY = 0;
        runtime._fitStage();
        runtime.timeline.play();
        runtime.controls.updatePlayBtn(true);
      });
      return;
    }

    // 첫 마커 TTS가 캐시에 없으면 합성 완료까지 대기 후 재생
    if (runtime.audio.loaded && !runtime.audio._cache.has(runtime.audio.markerSchedule[0]?.markerId)) {
      runtime.timeline.pause();
      runtime.controls.updatePlayBtn(false);
      runtime.audio.prefetchFirst().then(() => {
        runtime._manualZoom = null;
        runtime._panX = 0;
        runtime._panY = 0;
        runtime._fitStage();
        runtime.timeline.play();
        runtime.controls.updatePlayBtn(true);
      }).catch(() => {
        // TTS 실패해도 재생은 시작
        runtime.timeline.play();
        runtime.controls.updatePlayBtn(true);
      });
      return;
    }

    runtime._manualZoom = null;
    runtime._panX = 0;
    runtime._panY = 0;
    runtime._fitStage();
  } else {
    runtime._resumePlaybackAfterNanumpenFonts = false;
    runtime.audio.onSeek();
  }
}

export function onCamToggle(runtime, isOn) {
  runtime.camMode = isOn;
  runtime._manualZoom = null;
  runtime._panX = 0;
  runtime._panY = 0;
  runtime._fitStage();
  if (!runtime.camMode) runtime.board.style.transform = '';
  if (runtime.layerStack) {
    const globalStart = runtime.globalTimeline[runtime.currentCompIndex]?.globalStart || 0;
    runtime._renderFrame(runtime.timeline.currentTime - globalStart);
  }
}

export function onPreviewToggle(runtime, isOn) {
  runtime.previewMode = isOn;
  if (!runtime.camPreview) return;
  if (!isOn) {
    runtime.camPreview.style.display = 'none';
    runtime._previewClone = null;
    runtime.camPreviewInner.innerHTML = '';
  } else {
    runtime.camPreview.style.display = 'block';
    runtime._schedulePreviewSync();
  }
}

export function onFullscreenToggle(runtime) {
  if (!runtime.fullscreenOverlay || !runtime.fullscreenInner) return;

  if (runtime.fullscreenMode) {
    // 전체 화면 종료
    if (document.fullscreenElement) {
      document.exitFullscreen();
    }
    return;
  }

  // 전체 화면 진입
  runtime.fullscreenMode = true;
  runtime.fullscreenOverlay.style.display = 'flex';

  // 보드 복제 + 카메라 뷰 적용
  _refreshFullscreenClone(runtime);

  runtime.fullscreenOverlay.requestFullscreen().catch(() => {
    // fullscreen 요청 실패 시 복원
    runtime.fullscreenMode = false;
    runtime.fullscreenOverlay.style.display = 'none';
    runtime._fullscreenClone = null;
    runtime.fullscreenInner.innerHTML = '';
  });

  // fullscreenchange 이벤트로 ESC 감지
  const onFsChange = () => {
    if (!document.fullscreenElement) {
      runtime.fullscreenMode = false;
      runtime.fullscreenOverlay.style.display = 'none';
      runtime._fullscreenClone = null;
      runtime.fullscreenInner.innerHTML = '';
      document.removeEventListener('fullscreenchange', onFsChange);
    }
  };
  document.addEventListener('fullscreenchange', onFsChange);
}

function _refreshFullscreenClone(runtime) {
  const clone = runtime.board.cloneNode(true);
  const boardW = runtime.camera?.vpW || 1920;
  const boardH = runtime.camera?.vpH || 1080;

  clone.style.transform = '';
  clone.style.transformOrigin = '0 0';
  clone.style.position = 'absolute';
  clone.style.left = '0';
  clone.style.top = '0';

  runtime.fullscreenInner.replaceChildren(clone);
  runtime._fullscreenClone = clone;

  // 카메라 뷰 적용
  if (runtime._lastCamView) {
    runtime.camera.applyToBoard(clone, runtime._lastCamView);
  }

  // inner 컨테이너: 뷰포트 크기로 설정 후 화면에 맞게 스케일
  _applyFullscreenScale(runtime, boardW, boardH);
}

function _applyFullscreenScale(runtime, boardW, boardH) {
  const screenW = window.innerWidth || 1920;
  const screenH = window.innerHeight || 1080;
  const scale = Math.min(screenW / boardW, screenH / boardH);
  const offsetX = -(boardW * scale) / 2;
  const offsetY = -(boardH * scale) / 2;

  runtime.fullscreenInner.style.width = boardW + 'px';
  runtime.fullscreenInner.style.height = boardH + 'px';
  runtime.fullscreenInner.style.transform = `translate(${offsetX}px, ${offsetY}px) scale(${scale})`;
}

export function syncFullscreen(runtime) {
  if (!runtime.fullscreenMode || !runtime._fullscreenClone) return;

  // 주기적으로 보드 클론 갱신 (500ms 쓰로틀)
  const now = performance.now();
  if (now - (runtime._lastFullscreenSyncTime || 0) < 500) {
    // 클론 갱신 없이 카메라만 업데이트
    if (runtime._lastCamView) {
      runtime.camera.applyToBoard(runtime._fullscreenClone, runtime._lastCamView);
    }
    return;
  }
  runtime._lastFullscreenSyncTime = now;
  _refreshFullscreenClone(runtime);
}

export function schedulePreviewSync(runtime) {
  if (!runtime.previewMode || !runtime.camPreviewInner) return;
  const now = performance.now();
  if (runtime._previewClone && now - (runtime._lastPreviewSyncTime || 0) < 500) return;
  runtime._lastPreviewSyncTime = now;
  const clone = runtime.board.cloneNode(true);
  runtime.camPreviewInner.replaceChildren(clone);
  runtime._previewClone = clone;
  if (runtime._lastCamView) {
    runtime.camera.applyToBoard(runtime._previewClone, runtime._lastCamView);
  }
}

export function updateCamPreview(runtime, camView) {
  if (!runtime._previewClone || !camView) return;
  runtime.camera.applyToBoard(runtime._previewClone, camView);
}

export function getDebugSnapshot(runtime) {
  const globalTime = runtime.timeline.currentTime;
  const entry = runtime.globalTimeline[runtime.currentCompIndex];
  const compTime = entry ? globalTime - entry.globalStart : 0;
  return {
    compId: runtime.currentComp?.id || null,
    globalTime,
    compTime,
    activeMarker: runtime._lastActiveMarker ? {
      id: runtime._lastActiveMarker.id || null,
      time: runtime._lastActiveMarker.time ?? runtime._lastActiveMarker.start ?? null,
      duration: runtime._lastActiveMarker.duration ?? null,
    } : null,
    activeCameraMarker: runtime._lastActiveCameraMarker ? {
      id: runtime._lastActiveCameraMarker.id || null,
      time: runtime._lastActiveCameraMarker.time ?? null,
      duration: runtime._lastActiveCameraMarker.duration ?? null,
      parameters: runtime._lastActiveCameraMarker.parameters || {},
    } : null,
    activeLayerIds: [...runtime._lastActiveLayerIds],
    cameraView: runtime._lastCamView || null,
  };
}
