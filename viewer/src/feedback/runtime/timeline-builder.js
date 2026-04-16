export function buildGlobalTimeline(runtime) {
  runtime.globalTimeline = [];
  let cursor = 0;
  for (const comp of runtime.compItems) {
    const duration = comp.duration || 30;
    runtime.globalTimeline.push({
      comp,
      globalStart: cursor,
      globalEnd: cursor + duration,
    });
    cursor += duration;
  }
  runtime.totalDuration = cursor;
}

export function buildGlobalMarkers(runtime) {
  const allMarkers = [];
  for (const entry of runtime.globalTimeline) {
    for (const marker of (entry.comp.markers || [])) {
      allMarkers.push({
        ...marker,
        time: (marker.time || 0) + entry.globalStart,
      });
    }
  }
  runtime.markerOverlay?.setMarkers(allMarkers, runtime.totalDuration);
}

export function findActiveMarker(markers = [], time = 0) {
  return markers.find((marker) => {
    const start = marker.time ?? marker.start ?? 0;
    const duration = marker.duration ?? ((marker.end ?? start) - start);
    const end = duration > 0 ? start + duration : (marker.end ?? start);
    return time >= start && time < end;
  }) || null;
}
