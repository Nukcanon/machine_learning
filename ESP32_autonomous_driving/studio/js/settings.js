// 설정 항목과 값. 이름·범위·설명은 exe의 practice_ui.py(SCHEMA)와 같다.
const number = (label, value, low, high, step = 1, more = {}) => ({ kind: 'number', label, value, low, high, step, unit: '', tip: '', digits: 0, ...more });
const check = (label, value, tip = '', more = {}) => ({ kind: 'check', label, value, tip, ...more });
const choice = (label, value, options, tip = '') => ({ kind: 'choice', label, value, options, tip });

const DEVICE = choice('계산 장치', 'auto', [['auto', '자동'], ['webgpu', '그래픽(WebGPU)'], ['webgl', '그래픽(WebGL)'], ['cpu', 'CPU']],
  '학습이 멈추거나 결과가 이상하면 다른 장치로 바꾸세요. 다음 실행부터 적용됩니다.');

const train = (prefix, epochs, rate, target, patience) => ({
  [`${prefix}_epochs`]: number('에폭 수', epochs, 1, 500, 1, { unit: '회', tip: '사진 전체를 학습하는 횟수입니다.' }),
  [`${prefix}_target`]: number('목표 정확도', target, 50, 100, 1, { unit: '%', tip: '검증 정확도가 목표에 도달하면 학습을 끝냅니다.' }),
  [`${prefix}_patience`]: number('기다릴 에폭 수', patience, 1, 100, 1, { unit: '회', tip: '이 횟수 동안 나아지지 않으면 학습을 끝냅니다.' }),
  [`${prefix}_rate`]: number('학습률', rate, 0.000001, 0.1, 0.0001, { digits: 6, tip: '한 번에 조정하는 크기입니다. 크면 빠르지만 불안정합니다.' }),
  [`${prefix}_batch`]: number('묶음 크기', 32, 4, 128, 4, { unit: '장', tip: '한 번에 학습하는 사진 수입니다.' }),
  device: DEVICE,
});

const STICK = {
  stick_flip_x: check('좌우 뒤집기', false, '왼쪽으로 밀 때 오른쪽으로 가면 켜세요.'),
  stick_flip_y: check('앞뒤 뒤집기', false, '앞으로 밀 때 뒤로 가면 켜세요.'),
  stick_turn: choice('회전', '0', [['0', '없음'], ['90', '왼쪽 90°'], ['180', '180°'], ['270', '오른쪽 90°']], '앞으로 밀 때 옆으로 가면 바꾸세요.'),
};
const slider = { slider: true };
const LEARN_STOP = check('정지도 배우기', false, '[정지]로 모은 사진도 학습합니다. 서 있는 동안 화면이 그대로라 표시 앞에서는 계속 서 있고, 사람이 비키면 다시 출발합니다. 학습을 시작할 때 적용됩니다.', { start: true }); // start: 실행할 때만 읽으므로 실행 중에는 회색

export const GROUPS = {
  car: ['자동차 연결', {
    car_type: choice('연결 대상', 'real', [['real', '내 자동차'], ['virtual', '가상 자동차']], '자동차가 없으면 가상 자동차로 실습할 수 있습니다.'),
    ip: { kind: 'text', label: '카메라 주소(IP)', value: '192.168.0.60', tip: '[펌웨어 업로드]에서 와이파이에 연결하면 자동으로 입력됩니다.' },
  }],
  view: ['카메라 화면', {
    flip_h: check('좌우 뒤집기', true),
    flip_v: check('위아래 뒤집기', true),
    top: number('위 가리기', 0, 0, 240, 1, slider),
    bottom: number('아래 가리기', 0, 0, 240, 1, slider),
    left: number('왼쪽 가리기', 0, 0, 320, 1, slider),
    right: number('오른쪽 가리기', 0, 0, 320, 1, slider),
  }],
  drive: ['자율주행', {
    min_confidence: number('최소 확신', 0, 0, 95, 5, { unit: '%', zero: '끔', tip: '확신이 이보다 낮으면 자동차를 세웁니다.', ...slider }),
  }],
  manual: ['조이스틱', {
    min_speed: number('최저 속도', 250, 0, 767, 10, { tip: '조이스틱을 살짝 밀었을 때의 모터 세기입니다. 0이면 살짝 밀 때는 서 있습니다.', ...slider }),
    max_speed: number('최고 속도', 767, 0, 767, 10, { tip: '조이스틱을 끝까지 밀었을 때의 모터 세기입니다. 자동차는 767일 때 가장 빠릅니다.', ...slider }),
    ...STICK,
  }],
  range: ['조이스틱', {
    dead_zone: number('가운데 무시 범위', 15, 0, 50, 1, { unit: '%', tip: '이보다 적게 밀면 움직이지 않습니다.', ...slider }),
    speed_limit: number('속도', 100, 20, 100, 5, { unit: '%', tip: '조이스틱을 끝까지 밀었을 때의 속도입니다.', ...slider }),
    steer_limit: number('꺾는 정도', 100, 20, 100, 5, { unit: '%', tip: '옆으로 끝까지 밀었을 때 꺾는 정도입니다.', ...slider }),
    ...STICK,
  }],
  drive_speed: ['자율주행', {
    speed_scale: number('속도', 100, 20, 200, 5, { unit: '%', tip: '모델이 정한 속도에 곱합니다. 길을 벗어나면 줄이세요.', ...slider }),
    steer_scale: number('꺾는 정도', 100, 20, 200, 5, { unit: '%', tip: '모델이 정한 방향에 곱합니다. 덜 꺾으면 늘리고, 좌우로 흔들리면 줄이세요.', ...slider }),
  }],
  collect: ['사진 저장', {
    save_every: number('저장 간격', 1, 1, 10, 1, { unit: '장마다', tip: '1이면 모든 사진을 저장합니다. 비슷한 사진이 많으면 늘리세요.' }),
  }],
  train_cnn: ['학습', {
    ...train('cnn', 20, 0.0003, 90, 10),
    cnn_target: number('목표 정확도', 0, 0, 100, 1, { unit: '%', zero: '끔', tip: '검증 정확도가 목표에 도달하면 학습을 끝냅니다.' }),
    learn_stop: LEARN_STOP,
  }],
  train_speed: ['학습', {
    ...train('speed', 40, 0.001, 90, 10),
    speed_target: number('목표 차이', 0, 0, 30, 1, { unit: '%', zero: '끔', tip: '조이스틱 값과의 차이가 여기까지 줄면 학습을 끝냅니다.' }),
    speed_mirror: check('좌우로 뒤집은 사진도 학습', true, '좌우를 뒤집은 사진을 더해 두 배로 학습합니다. 다음 에폭부터 적용됩니다.'),
    learn_stop: LEARN_STOP,
  }],
  screen: ['화면 표시', {
    theme: choice('테마', 'system', [['system', '시스템 설정'], ['light', '밝게'], ['dark', '어둡게']]),
    ui_font: number('글자 크기', 10, 8, 18, 1, { unit: 'pt' }),
  }],
  editor: ['코드 편집기', {
    code_font: number('글자 크기', 14, 10, 32, 1, { unit: 'px' }),
    line_numbers: check('줄 번호 표시', true),
  }],
};

export const SCHEMA = Object.assign({}, ...Object.values(GROUPS).map(([, items]) => items), {
  folded: { kind: 'text', label: '접어 둔 설정 묶음', value: 'screen,editor', empty: true },
  target_off: check('목표 정확도를 끔으로 바꿈', true), // 설정과 함께 저장되는 표시
});
export const MASK_KEYS = ['top', 'bottom', 'left', 'right', 'flip_h', 'flip_v'];

const KEY = 'ai_driving_settings';

export function clean(key, value) {
  const item = SCHEMA[key];
  if (item.kind === 'number') {
    const n = Number(value);
    if (value === '' || value === null || !Number.isFinite(n)) return item.value;
    return Number(Math.min(Math.max(n, item.low), item.high).toFixed(item.digits));
  }
  if (item.kind === 'check') return Boolean(value);
  if (item.kind === 'choice') return item.options.some(([v]) => v === value) ? value : item.value;
  return String(value ?? '').trim() || (item.empty ? '' : item.value);
}

class Settings extends EventTarget {
  constructor() {
    super();
    this.values = Object.fromEntries(Object.entries(SCHEMA).map(([k, v]) => [k, v.value]));
    this.read(localStorage.getItem(KEY));
    addEventListener('storage', (e) => { if (e.key === KEY && this.read(e.newValue)) this.tell(); }); // 다른 탭에서 바꿈
  }

  read(text) {
    try {
      const saved = JSON.parse(text) ?? {};
      if (!('target_off' in saved) && saved.cnn_target === 90) saved.cnn_target = 0; // 0.2.6까지의 처음 값 90을 끔으로
      for (const key in SCHEMA) if (key in saved) this.values[key] = clean(key, saved[key]);
      return true;
    } catch { return false; }
  }

  update(changes) {
    const changed = [];
    for (const [key, value] of Object.entries(changes)) {
      if (!(key in SCHEMA)) continue;
      const v = clean(key, value);
      if (v !== this.values[key]) { this.values[key] = v; changed.push(key); }
    }
    if (!changed.length) return;
    try { localStorage.setItem(KEY, JSON.stringify(this.values)); } catch { /* 저장 공간이 없어도 이번 실행에는 적용 */ }
    this.tell(changed);
  }

  tell(keys = Object.keys(SCHEMA)) { this.dispatchEvent(new CustomEvent('change', { detail: keys })); }

  mask() { return Object.fromEntries(MASK_KEYS.map((k) => [k, this.values[k]])); }
}

export const settings = new Settings();
export const cfg = settings.values;
