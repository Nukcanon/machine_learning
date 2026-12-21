// 조이스틱으로 사진 모으기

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
let way = -1; // 저장할 방향 (-1이면 저장하지 않음)

function mapSpeed(value) {
  const ratio = (Math.max(Math.abs(value), 0.15) - 0.15) / (1 - 0.15);
  return Math.round(cfg.min_speed + (cfg.max_speed - cfg.min_speed) * Math.min(ratio, 1));
}

async function drive() {
  while (true) {
    const { x, y } = controls.joystick; // 오른쪽 +, 앞 +
    let command, name, speed;

    // 0. 정지 ([정지] 단추나 스페이스 바를 누르는 동안): 정지 사진으로 저장
    if (controls.stop) [command, name, speed, way] = ['stop', '정지', 0, 3];
    // 1. 전진과 회전 (위로 밈)
    else if (y > 0.15) {
      if (x < -0.3) [command, name, speed, way] = ['L', '왼쪽', mapSpeed(x), 2];
      else if (x > 0.3) [command, name, speed, way] = ['R', '오른쪽', mapSpeed(x), 1];
      else [command, name, speed, way] = ['F', '직진', mapSpeed(y), 0];
    }
    // 2. 후진 (아래로 당김)
    else if (y < -0.15) [command, name, speed, way] = ['B', '후진', mapSpeed(y), -1];
    // 3. 멈춤 (가운데): 저장하지 않음
    else [command, name, speed, way] = ['stop', '정지', 0, -1];

    if (speed === 0 && way !== 3) way = -1; // 살짝 밀어 서 있는 사진은 저장하지 않음 (최저 속도가 0일 때)

    car.send(speed ? `${command},${speed}` : 'stop');
    screen.status(speed ? `${name} ${speed}` : name);
    await sleep(50);
  }
}

// ---------------------------------------------------------
// 3. 사진 모으기
// ---------------------------------------------------------
async function watch() {
  let count = 0;
  while (true) {
    const photo = adjust(await car.photo()); // 가장 최근 사진 한 장
    screen.show(photo);

    const label = way;
    count++;
    if (controls.saving && label !== -1 && count % cfg.save_every === 0) {
      await photos.save(photo, { label }); // 방향별 폴더에 저장
    }
  }
}

await car.connect();
await Promise.all([drive(), watch()]); // 조종과 사진 받기를 함께
