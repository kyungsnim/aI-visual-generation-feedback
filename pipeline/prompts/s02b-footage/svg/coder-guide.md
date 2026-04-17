# 코드 가이드

> 설계 문서를 svgwrite 코드로 구현할 때 참조하는 기법/패턴 모음.
> 설계 문서에 명시되지 않더라도 적용해야 하는 교과 표기 기본값을 포함한다.

## 1. 좌표 계산 패턴

### 상대 배치 계산

```python
# BAD
dwg.add(dwg.rect(insert=(100, 50), size=(200, 80)))

# GOOD
col_w = (W - 2 * MARGIN) / n_cols
x = MARGIN + col_idx * col_w
dwg.add(dwg.rect(insert=(x, y), size=(col_w, row_h)))
```

### 스케일 함수

```python
def scale_x(val):
    return margin_left + (val - x_min) / (x_max - x_min) * plot_w

def scale_y(val):
    return plot_bottom - (val - y_min) / (y_max - y_min) * plot_h
```

### 기하 구현 기법

- 원뿔/원기둥의 모선은 밑면 타원의 **접선점**에 연결한다. 장축 끝점에 직접 연결하면 뒤쪽 타원 호가 모선 바깥으로 삐져나온다.
- 좌표평면의 그리드 라인은 캔버스 좌상단 `(0,0)`이 아니라 **수학적 원점 기준**으로 정렬한다.

---

## 2. 방법별 렌더링 패턴

### GRID

행/열 수에서 셀 크기를 역산한다.
텍스트는 셀 기준으로 정렬하고, 표 구조가 읽히도록 구분선을 일정하게 유지한다.

권장 기본값:

- 구분선: `muted`
- 헤더: `primary` + opacity 0.15
- 셀 텍스트: 수직/수평 정렬 기준을 일관되게 계산

### AXIS

데이터 범위를 먼저 정하고, 그 범위를 기준으로 스케일 함수를 정의한다.
모든 좌표는 스케일 함수를 통과해야 한다.
y축 반전은 반드시 함수 레벨에서 처리한다.

권장 기본값:

- 축선: `base`
- 눈금선: `muted` 점선
- 데이터선: `primary`

원 그래프는 `dwg.path()`의 arc를 사용하고, 시작 각도는 보통 -90도(12시) 기준으로 잡는다.

### SHAPE

기하적 정확성이 최우선이다.
꼭짓점, 변 길이, 각도, 접점은 전부 계산으로 만든다.

권장 기본값:

- 외곽선: `base`
- 채움: `primary` + `fill_opacity=0.1`
- 치수선/숫자: `accent`

### LINK

노드 배치를 먼저 계산하고, 그 다음 연결선 경로를 계산한다.
연결선은 노드와 겹치지 않게 하고, 라벨은 선 중앙 또는 지정 위치에 배치한다.

권장 기본값:

- 노드: `background` 채움 + `base` 테두리 rx=8
- 연결선 라벨: 선 중앙 위 `muted` 텍스트

---

## 3. 교과 표기 기본값

설계 문서에 명시되지 않더라도 적용한다. 설계 문서에 이와 다른 지시가 있으면 설계 문서를 따른다.

| 대상 | 기본값 |
|------|--------|
| 좌표평면 라벨 | `"x"` x축 끝 우하단, `"y"` y축 끝 좌상단, `"O"` 원점 좌하단. 축 바깥 배치, 눈금과 겹치지 않게 |
| 눈금 라벨 | 뷰포트 안 모든 정수(또는 지정 단위)를 빠짐없이 표시. 특성값과 겹쳐도 생략하지 않음 |
| 축 라벨 | 모든 축 기반 그래프에 단위를 포함한 축 라벨 필수 |
| 축 생략 | 0과 첫 데이터 값 사이 빈 구간에 세로 S자 물결 두 개. 사선(`//`)이나 bezier 범프 금지 |
| 부등식 경계 | 포함 `(filled circle)`, 미포함 `(open circle)`. 해집합은 수직선 위로 올라갔다 내려오는 브라켓 꺾은선 |
| 세로 나눗셈 | 오른쪽 볼록 곡선 기호. 피제수 전체 높이를 감싸는 크기. 직선/L자형 금지 |
| 직선 | 뷰포트 경계까지 양방향 연장, 양끝 화살표 |
| 선분 | 두 끝점 사이만 연결, 화살표 없음 |
| 반직선 | 한 방향만 연장, 연장 끝에만 화살표 |
| 함수 곡선 (무한 정의역) | 뷰포트 경계까지, 양끝 화살표 |
| 수직선 | 전체 범위, 양끝 화살표 |
| 가려진 모서리(은선) | `stroke-dasharray` 점선 |
| 전개도 접는 선 | 내부 = 점선, 외곽 = 실선 |
| 입체도형 | oblique perspective. 보이는 모서리 + 가려진 모서리 **모두** 표현 |
| 히스토그램/피라미드 막대 | 간격 없이 밀착. 피라미드 연령대 라벨은 별도 영역 |
| 히스토그램 축 | 0에서 시작. 빈 구간에 축 생략 기호 표시 |

---

## 4. 조합 레이어링

methods가 2개 이상이면 아래 원칙을 따른다.

1. 각 방법의 요소를 별도 그룹으로 분리
2. 같은 좌표계는 같은 스케일 함수를 공유
3. 렌더 순서를 명시적으로 제어

기본 렌더 순서:

`GRID -> AXIS -> SHAPE -> LINK`

뒤에 오는 레이어가 위에 올라온다.

---

## 5. SVG 구현 기법

### 투명도

```python
dwg.rect(fill=TOKENS["primary"], fill_opacity=0.1)
```

### 화살표 마커

```python
def add_arrow_marker(dwg, marker_id, color, size=12):
    marker = dwg.marker(
        id=marker_id,
        insert=(size, size / 2),
        size=(size, size),
        markerUnits="userSpaceOnUse",
        orient="auto"
    )
    marker.add(dwg.path(
        d=f"M 0 0 L {size} {size/2} L 0 {size} z",
        fill=color
    ))
    dwg.defs.add(marker)
    return marker_id
```

### 클리핑

y값이 축 영역을 벗어나는 구간은 `clipPath`로 좌표축 경계에서 자른다.

```python
clip = dwg.clipPath(id="plot_clip")
clip.add(dwg.rect(insert=(plot_left, plot_top), size=(plot_w, plot_h)))
dwg.defs.add(clip)

curve_group = dwg.g(clip_path="url(#plot_clip)")
curve_group.add(dwg.path(d=curve_d, stroke=TOKENS["primary"], fill="none"))
dwg.add(curve_group)
```

### 점근선 렌더링

곡선의 `stroke-width`를 고려하여 점근선과 시각적 여백을 유지한다.

```python
sw = 2  # 곡선 stroke-width
margin = sw + 1  # 점근선과의 최소 시각 여백
# y값이 점근선 +/- margin 이내인 구간은 건너뛴다
if abs(scale_y(y_val) - asymptote_py) < margin:
    continue
```

### 축 생략 기호

히스토그램 등에서 0과 첫 데이터 값 사이 빈 구간에 표시하는 한국 교과서식 물결 기호.
세로 방향 S자 물결 두 개가 나란히 붙은 형태다.

```python
def draw_axis_break(dwg, x, y, color, size=8, gap=6, stroke_width=1.5):
    for dx in [0, gap]:
        d = (
            f"M {x+dx},{y-size} "
            f"C {x+dx+4},{y-size//2} {x+dx-4},{y+size//2} {x+dx},{y+size}"
        )
        dwg.add(dwg.path(d=d, stroke=color, stroke_width=stroke_width, fill="none"))
```

---

## 6. 구현 전 체크리스트

| 항목 | 질문 |
|------|------|
| 요소 완전성 | 설계 문서의 요소가 빠짐없이 들어갔는가 |
| 데이터 정확성 | 수치, 개수, 비율, 단위를 바꾸지 않았는가 |
| 좌표 계산 | 주요 위치와 크기를 계산식으로 만들었는가 |
| 표기 기본값 | 눈금 라벨, 축 라벨, 선 종류별 화살표를 빠뜨리지 않았는가 |
| 경계 처리 | 클리핑, 점근선 여백을 처리했는가 |
| 실행 안정성 | 단독 실행 시 `output.svg`가 정상 생성되는가 |
