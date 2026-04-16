// 그리스 문자, 수학 연산자, 숫자 스켈레톤 패스
const SKELETON_PATHS_SYMBOLS = {
  '0': {
    char: '0',
    name: '0',
    width: 45,
    height: 55,
    strokes: [
      { path: 'M 26 15 C 19 14 14 28 20 40 C 26 50 33 28 26 15', duration: 0.3 },
    ]
  },
  '1': {
    char: '1',
    name: '1',
    width: 45,
    height: 55,
    strokes: [
      { path: 'M 23.0 18.0 L 22.7 20.5 L 22.4 23.0 L 22.2 25.5 L 22.3 28.0 L 22.5 30.5 L 22.8 32.0', duration: 0.2 },
    ]
  },
  '2': {
    char: '2',
    name: '2',
    width: 45,
    height: 55,
    strokes: [
      { path: 'M 17 21 C 19 12 33 16 24 27 L 18 38', duration: 0.35 },
      { path: 'M 18 38 Q 25 39 31 36', duration: 0.15 },
    ]
  },
  '3': {
    char: '3',
    name: '3',
    width: 45,
    height: 55,
    strokes: [
      { path: 'M 18.5 19 Q 23 16 25 20 Q 26 23 19 25.5 C 27 27 28 38 18.5 33', duration: 0.3 },
    ]
  },
  '4': {
    char: '4',
    name: '4',
    width: 45,
    height: 55,
    strokes: [
      { path: 'M 22 17 L 20 21 L 18 26 L 16 30 L 20 29 L 25 28 L 31 27', duration: 0.32 },
      { path: 'M 25 17 L 25 24 L 24 30 L 24 35 L 24 39', duration: 0.24 },
    ]
  },
  '5': {
    char: '5',
    name: '5',
    width: 45,
    height: 55,
    strokes: [
      { path: 'M 19.5 17 L 19.2 21 L 18.6 25 L 18.4 27 L 21.0 27.5 L 23.5 28.0 L 25.0 29.5 L 24.5 32.0 L 22.5 33.5 L 19.0 35.0', duration: 0.35 },
      { path: 'M 19.0 21.5 L 22.0 21.5 L 26.0 21.8 L 29.0 22.0', duration: 0.15 },
    ]
  },
  '6': {
    char: '6',
    name: '6',
    width: 45,
    height: 55,
    strokes: [
      { path: 'M 30 13 L 28 17 L 26 23 L 24 30 L 23 38 L 24 44 L 27 47 L 30 46 L 32 42 L 32 37 L 30 33 L 27 32', duration: 0.35 },
    ]
  },
  '7': {
    char: '7',
    name: '7',
    width: 45,
    height: 55,
    strokes: [
      { path: 'M 17 21 L 20 20.7 L 23 20.4 L 26 20.2 L 29 20 L 28.5 24 L 27.8 28 L 27 32 L 26 35 L 24.5 38', duration: 0.3 },
    ]
  },
  '8': {
    char: '8',
    name: '8',
    width: 45,
    height: 55,
    strokes: [
      { path: 'M 25 14 L 22 12 L 19 13 L 17 16 L 16 20 L 18 25 L 22 29 L 26 33 L 28 37 L 28 41 L 25 44 L 20 44 L 16 41 L 15 36 L 17 31 L 21 26 L 25 21 L 27 17 L 25 14', duration: 0.35 },
    ]
  },
  '9': {
    char: '9',
    name: '9',
    width: 45,
    height: 55,
    strokes: [
      { path: 'M 26 19.5 L 24 17.5 L 21 17 L 18 18.5 L 17 21.5 L 18 24.5 L 21 26 L 24 25.5 L 26 23 L 26.5 28 L 26.5 33 L 26 38', duration: 0.35 },
    ]
  },
};

export default SKELETON_PATHS_SYMBOLS;