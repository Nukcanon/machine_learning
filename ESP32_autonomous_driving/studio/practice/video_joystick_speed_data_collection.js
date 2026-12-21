// 속도·방향 사진 모으기

// ---------------------------------------------------------
// 1. 카메라 화면 맞추기
// ---------------------------------------------------------
function adjust(photo) {
  if (cfg.flip_h) photo = flipLeftRight(photo);
  if (cfg.flip_v) photo = flipUpDown(photo);
  return cover(photo, cfg.top, cfg.bottom, cfg.left, cfg.right);
}

// ---------------------------------------------------------
// 2. 자동차 명령
// ---------------------------------------------------------
// 꺾기: 왼쪽 -1 ~ 오른쪽 1, 속도: 뒤 -1 ~ 앞 1
function carCommand(steer, speed) {
  const x = Math.round(Math.min(Math.max(steer, -1), 1) * 100);
  const y = Math.round(Math.min(Math.max(speed, -1), 1) * 100);
  if (x === 0 && y === 0) return 'stop';

  // 앞의 방향과 속도는 예전 펌웨어용, 뒤의 x와 y는 새 펌웨어가 사용
  if (Math.abs(x) > 30 && y >= 0) return `${x > 0 ? 'R' : 'L'},${Math.abs(x) * 7},${x},${y}`;
  return `${y < 0 ? 'B' : 'F'},${Math.abs(y) * 7},${x},${y}`;
}

// ---------------------------------------------------------
// 3. 모터 제어
// ---------------------------------------------------------
let steer = 0, speed = 0; // 자동차에 보내는 값

// 가운데 근처는 0으로, 나머지는 0부터 1까지 고르게
function cutCenter(value) {
  const dead = cfg.dead_zone / 100;
  if (Math.abs(value) <= dead) return 0;
  return Math.sign(value) * Math.min((Math.abs(value) - dead) / (1 - dead), 1);
}

async function drive() {
  while (true) {
    steer = cutCenter(controls.joystick.x) * cfg.steer_limit / 100;
    speed = cutCenter(controls.joystick.y) * cfg.speed_limit / 100;
    if (controls.stop) [steer, speed] = [0, 0]; // [정지] 단추나 스페이스 바를 누르는 동안
    car.send(carCommand(steer, speed));
    screen.status(controls.stop ? '정지' : `꺾기 ${Math.round(steer * 100)}%   속도 ${Math.round(speed * 100)}%`);
    await sleep(50);
  }
}

// ---------------------------------------------------------
// 4. 사진 모으기
// ---------------------------------------------------------
async function watch() {
  let count = 0;
  while (true) {
    const stop = controls.stop; // [정지]를 누르고 있으면 속도 0, 꺾기 0인 정지 사진
    const now = stop ? { steer: 0, speed: 0 } : { steer, speed }; // 사진을 요청한 순간의 값
    const photo = adjust(await car.photo());
    screen.show(photo);

    // 그냥 멈춤과 후진은 저장하지 않음
    const moving = now.speed > 0 || (now.speed === 0 && now.steer !== 0);
    count++;
    if (controls.saving && (moving || stop) && count % cfg.save_every === 0) {
      await photos.save(photo, now);
    }
  }
}

await car.connect();
await Promise.all([drive(), watch()]); // 조종과 사진 받기를 함께
