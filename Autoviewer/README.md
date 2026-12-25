# 🖼️ 이미지 섹션 뷰어

이미지 한 장을 여러 섹션으로 나누고 한 칸씩 넘겨 보는 웹앱입니다. 설정해 **공개**하면, 주소로 접속한 사람은 그 설정대로 섹션만 볼 수 있습니다. (Cloudflare Worker + KV)

## 기능
- **나누기**: 여백 자동 감지, 균등(행×열), 직접 선 긋기. 선은 끌어서 옮기고 ×로 삭제
- **설정 완료·공개**: 이미지와 선 위치를 서버에 저장 → 방문자는 보기 화면만 열림
- **보기**: 썸네일, 이전/다음(←/→, Home/End), 스와이프, 맞춤 모드, 전체 화면, 레이저 포인터(`L`), 섹션/ZIP 저장

## 배포 (Cloudflare)
```
cd Autoviewer
npm install
npx wrangler login      # 처음 한 번
npx wrangler deploy
```
첫 배포 때 KV 저장소(`VIEWER`)가 자동으로 만들어져 연결됩니다. 배포 후 나오는 `https://image-section-viewer.<계정>.workers.dev` 주소를 공유하면 됩니다.

## 편집과 공개
- 암호는 없습니다. 화면 왼쪽 아래 **편집하기**를 누르면 이미지 올리기·나누기·공개를 할 수 있고, 누르지 않은 방문자는 보기 화면만 봅니다.
- 주소를 아는 사람은 누구나 편집·공개할 수 있으니, 주소는 믿는 사람에게만 공유하세요.
- 새 이미지를 공개하면 이전 이미지는 자동으로 지워집니다. 이미지는 24MB 이하(PNG·JPG·WebP·GIF)

## 로컬 실행
- 서버 포함: `npx wrangler dev` → http://localhost:8787
- 서버 없이 화면만: `public/index.html`을 브라우저로 열면 혼자 쓰는 편집기로 동작합니다(공개 기능 없음)

## 구성
- `public/index.html` 화면 전체(파일 하나)
- `src/index.js` API(`/api/config`, `/api/image`, `/api/auth`)
- `wrangler.jsonc` 설정
