// 단계 → 묶음 → 실습. 이름과 순서는 exe의 시작 창(start.pyw)과 같다.
export const STEPS = [
  { title: '조종하기', groups: [
    { title: '방향 조종', works: [
      { name: 'video_keyboard_telnet_driving', title: '키보드로 조종', text: '방향키로 조종하며 카메라 화면을 확인합니다.', screen: 'control', settings: ['car', 'view'] },
      { name: 'video_joystick_telnet_driving', title: '조이스틱으로 조종', text: '화면 속 조이스틱으로 방향과 속도를 조절합니다.', screen: 'control', joystick: true, settings: ['car', 'manual', 'view'] },
    ] },
    { title: '속도·방향 조종', works: [
      { name: 'video_joystick_speed_telnet_driving', title: '조이스틱으로 속도·방향 조종', text: '미는 만큼 빨라지고 기울인 만큼 꺾입니다.', screen: 'control', joystick: true, settings: ['car', 'range', 'view'] },
    ] },
  ] },
  { title: '사진 모으기', groups: [
    { title: '방향 학습용', works: [
      { name: 'video_keyboard_data_collection', title: '키보드로 사진 모으기', text: '키보드로 트랙을 주행하면 사진이 방향별 폴더에 저장됩니다.', screen: 'control', collect: 'direction', settings: ['car', 'collect', 'view'] },
      { name: 'video_joystick_data_collection', title: '조이스틱으로 사진 모으기', text: '조이스틱으로 트랙을 주행하면 사진이 방향별 폴더에 저장됩니다.', screen: 'control', joystick: true, collect: 'direction', settings: ['car', 'collect', 'manual', 'view'] },
    ] },
    { title: '속도·방향 학습용', works: [
      { name: 'video_joystick_speed_data_collection', title: '속도·방향 사진 모으기', text: '조이스틱으로 트랙을 주행하면 사진마다 속도와 꺾는 정도가 함께 저장됩니다.', screen: 'control', joystick: true, collect: 'speed', settings: ['car', 'collect', 'range', 'view'] },
    ] },
  ] },
  { title: '학습하기', groups: [
    { title: '방향 학습', works: [
      { name: 'cnn_training', title: 'CNN 학습', text: '직접 구성한 CNN을 처음부터 학습합니다.', screen: 'train', settings: ['train_cnn'], prefix: 'cnn' },
    ] },
    { title: '속도·방향 학습', works: [
      { name: 'cnn_speed_training', title: '속도·방향 CNN 학습', text: '사진에서 속도와 꺾는 정도를 숫자로 예측하도록 학습합니다.', screen: 'train', speed: true, settings: ['train_speed'], prefix: 'speed' },
    ] },
    { title: '단독 주행용 학습', works: [
      { name: 'cnn_esp32_training', title: '단독 주행용 CNN 학습', text: 'ESP32-CAM에 넣을 작은 흑백 CNN을 학습합니다. 세 방향 사진을 고루 모으세요.', screen: 'train', settings: ['train_cnn'], prefix: 'cnn' },
    ] },
  ] },
  { title: '자율주행', groups: [
    { title: '방향 주행', works: [
      { name: 'ai_driving_cnn', title: 'CNN 주행', text: '학습한 CNN이 사진을 보고 방향을 정합니다.', screen: 'drive', settings: ['car', 'drive', 'view'] },
    ] },
    { title: '속도·방향 주행', works: [
      { name: 'ai_driving_speed_cnn', title: '속도·방향 주행', text: '모델이 속도와 꺾는 정도를 함께 정합니다.', screen: 'drive', speed: true, settings: ['car', 'drive_speed', 'view'] },
    ] },
    { title: '단독 주행', works: [
      { name: 'esp32_self_driving', title: 'ESP32 단독 주행', text: 'PC 없이 주행하는 시험판입니다. 급한 모서리에서 길을 벗어날 수 있습니다.', screen: 'drive', upload: true, settings: ['car', 'drive', 'view'] },
    ] },
  ] },
];

export const WORKS = STEPS.flatMap((step, index) => step.groups.flatMap((group) => group.works.map((work) => ({ ...work, step: index }))));
