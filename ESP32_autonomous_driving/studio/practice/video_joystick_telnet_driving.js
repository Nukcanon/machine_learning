// 조이스틱으로 조종

// ---------------------------------------------------------
// 1. 카메라 화면 맞추기
// ---------------------------------------------------------
function adjust(photo) {
  if (cfg.flip_h) photo = flipLeftRight(photo);
  if (cfg.flip_v) photo = flipUpDown(photo);
  return cover(photo, cfg.top, cfg.bottom, cfg.left, cfg.right);
}

// ---------------------------------------------------------
// 2. 모터 제어
// ---------------------------------------------------------
function mapSpeed(value) {
  const ratio = (Math.max(Math.abs(value), 0.15) - 0.15) / (1 - 0.15);
  return Math.round(cfg.min_speed + (cfg.max_speed - cfg.min_speed) * Math.min(ratio, 1));
}

async function drive() {
  while (true) {
    const { x, y } = controls.joystick; // 오른쪽 +, 앞 +
    let command, name, speed;

    // 1. 전진과 회전 (위로 밈)
    if (y > 0.15) {
      if (x < -0.3) [command, name, speed] = ['L', '왼쪽', mapSpeed(x)];
      else if (x > 0.3) [command, name, speed] = ['R', '오른쪽', mapSpeed(x)];
      else [command, name, speed] = ['F', '직진', mapSpeed(y)];
    }
    // 2. 후진 (아래로 당김)
    else if (y < -0.15) [command, name, speed] = ['B', '후진', mapSpeed(y)];
    // 3. 정지 (가운데)
    else [command, name, speed] = ['stop', '정지', 0];

    car.send(speed ? `${command},${speed}` : 'stop');
    screen.status(speed ? `${name} ${speed}` : name);
    await sleep(50);
  }
}

// ---------------------------------------------------------
// 3. 조종하기
// ---------------------------------------------------------
async function watch() {
  while (true) {
    const photo = await car.photo(); // 가장 최근 사진 한 장
    screen.show(adjust(photo));
  }
}

await car.connect();
await Promise.all([drive(), watch()]); // 조종과 사진 받기를 함께
