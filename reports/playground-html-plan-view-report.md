# 손잡이로 고르는 화면 결정(playground)과 HTML 기획서 보기 — 보고

main 871266c 위 커밋 넷: 1e42cc4(feat), a4f125b(CHANGELOG), 29db6c6(fix: 있는 것만·질문 꼴·시제품 검사 안내), 2cb5c04(CHANGELOG 해시). main 에 푸시함.

## 쉬운 요약
- 간격·색·글자 크기처럼 손잡이로 정할 수 있는 화면 결정은, 이제 시제품(작업자 셋) 대신 HTML 한 장(playground)으로 먼저 고르라고 레일이 안내합니다. 주인은 손잡이를 움직여 보고, 아래에 적힌 문장을 복사해 답합니다.
- 기획 승인을 물을 때마다 리더가 지금 기획서로 보기용 HTML 한 장(`.rail/view/plan.html`)을 다시 만들어 경로를 알리라고 안내합니다. 원본은 여전히 `docs/PLAN.md` 이고, 기획서에 없는 것은 지어내지 않습니다.
- 둘 다 지침 문장만 고쳤습니다. 변환 코드는 없고, 실행 코드·스킬·설치 도구의 줄 수는 그대로입니다.
- `npm test` 는 373개 중 370개 통과, 실패 0 입니다(건너뜀 3개는 원래부터 Windows 전용, 맥에서 직접 실행 확인). main CI 는 ubuntu·windows 모두 성공했습니다.

## 1. 바꾼 문장
| 자리 | 바뀐 것 |
|---|---|
| `scripts/lib/status.mjs:22` `approveHint` (첫 승인·다시 승인 둘 다 씀) | `--kind approve 로 묻고 턴을 끝내기` 뒤에 아래 괄호를 더함 |
| `scripts/lib/status.mjs:46` `cardHint` (착수 전 결정 안내) | "봐야 아는 결정이면 먼저 … 시제품 카드" 를 playground 갈래와 시제품 갈래로 나눔 |
| `scripts/lib/proto.mjs:12, 42` | 시제품 카드 검사 안내의 "화면·배치·속도처럼 봐야 아는 결정" 을 같은 갈래로 맞춤 |
| `skills/rail-plan/SKILL.md:36` | 시제품 줄을 playground 꼴과 갈래로 고침(같은 줄 안) |
| `skills/rail-plan/SKILL.md:35` | 결정 후보 꼴 괄호를 "꼴은 status 가 알려 준다" 로 줄임(같은 때에 `cardHint` 가 알려 주는 겹침) |
| `templates/.gitignore` | 설명 줄과 `.rail/view/` 두 줄 더함 |
| `README.md`, `HOW-IT-WORKS.md`(5·6번 줄, 파일 표), `templates/docs/RAIL.md` | 한두 마디씩 맞춤 |
| `tests/rail-plan.test.mjs:20` | 승인 안내에 `.rail/view/plan.html` 이 나오는지 한 줄 확인 |

넣은 문장 그대로:
- 승인 안내(status.mjs:22): "(물을 때마다 지금 기획서로 .rail/view/plan.html 한 장을 다시 만들어 경로를 함께 알린다: 기획서에 있는 장면·마일스톤 지도·착수 전 결정(후보·추천·감수할 점이 있으면 함께)·첫날 실패 장면과 깨지면 안 되는 것·화면 초안을 눈으로 훑게 하고, 정한 것과 미정·시험 전인 것을 나눠 보이고, 폰 폭에서도 읽히게. 원본은 docs/PLAN.md 라 약속·순서·낱말을 빼거나 부풀리지 않고 없는 후보·진행률·일정을 지어내지 않으며, 주인 화면·개인 정보를 넣지 않고 바깥에 올리지 않는다)"
- 결정 안내(status.mjs:46): "간격·색·글자 크기·모서리·배치 비율·카드 밀도처럼 손잡이로 정할 수 있는 화면 결정이면 후보 줄 대신 playground 한 장(.rail/view/<D-xx>.html, 꼴은 rail-plan 스킬)을 만들어 경로를 보이고 ask "<D-xx>: playground 에서 고른 뒤 아래 문장을 복사해 붙여 주세요" --kind decide 로 묻는다(고른 것은 그 문장). 동작·속도·실제 자료가 있어야 아는 결정이면 먼저 … 시제품 카드 …"
- 스킬(rail-plan:36): "손잡이로 정할 수 있는 화면 결정은 playground 한 장(HTML 파일 하나: 왼쪽 손잡이(슬라이더·색 고르기·보기 3~5개), 오른쪽 실시간 미리보기, 아래 고른 값을 적은 문장과 복사 버튼)으로 고른다. 미리보기는 예시 자료로 채운다(주인 화면·개인 정보를 넣지 않는다). playground 스킬이 있으면 쓰고 없으면 같은 꼴로 직접 만든다. 시제품은 동작·속도·실제 자료가 있어야 아는 결정에만 붙인다. 이유: 시제품 한 벌에 …"
- 시제품 검사(proto.mjs:42): "(동작·속도·실제 자료가 있어야 아는 결정만 시제품을 붙입니다. 손잡이로 정할 화면 결정은 playground 한 장)"

원본과 어긋나지 않게 하는 장치는 "물을 때마다 다시 만든다" 하나입니다. 승인 줄을 둘 때까지 이 안내가 계속 나오므로, 기획서를 고쳐 다시 물으면 HTML 도 새로 만들어집니다. 만든 시각·커밋 줄은 더하지 않았습니다(더 작은 쪽을 골랐습니다).

## 2. 파일 자리: `.rail/view/`, git 에 넣지 않음
- `.rail/view/plan.html`(기획서 보기), `.rail/view/D-xx.html`(playground).
- `docs/plan/refs/` 는 주인이 준 참고 서랍이라 만든 보기와 섞지 않았습니다. `.rail/plan/` 은 설치가 틀을 새로 쓰는 자리라 피했습니다. `.rail/proto/D-xx/` 는 이미 무시되지만 시제품 코드(`proto.mjs`)가 읽는 자리라 피했습니다.
- 두 파일 모두 시제품처럼 버리는 보기이고, 남는 원본은 기획서와 결정 줄(복사해 준 문장)입니다. 그래서 `templates/.gitignore` 에 `.rail/view/` 를 더했습니다. 설치는 빠진 줄만 덧붙이므로 이미 설치한 레포도 다시 설치하면 받습니다. 무시되므로 마무리 검사 훅(`stop-check`)의 바뀐 파일 판단에도 걸리지 않습니다.
- 주인 화면·개인 정보: 승인 안내와 스킬 문장에 "넣지 않는다" 를 적었습니다. git 에도 들어가지 않습니다.

## 3. 크기 (전 → 후)
- 실행 코드(`scripts/rail.mjs`·`scripts/lib`·`hooks`): 3,502 → 3,502줄 (status.mjs 두 줄과 proto.mjs 두 줄을 줄 안에서 고침. 글자 수는 늘었습니다).
- 스킬(`skills/*/*.md`): 145 → 145줄. `rail-plan/SKILL.md` 글자 수는 7,553 → 7,957바이트(+404). 후보 꼴 괄호를 줄여 40바이트를 뺐습니다.
- install.mjs: 167 → 167줄.
- 더 뺄 후보: `rail-plan` "필요할 때만" 의 와이어프레임 문장은 이제 기획서 HTML 보기의 "화면 초안" 과 겹칠 수 있습니다. 쓰임을 본 뒤 합칠 수 있습니다.

## 4. 시험과 CI
- `npm test`: tests 373, pass 370, fail 0, skipped 3 (맥, 직접 실행).
- 문구를 바꾼 승인 안내를 보는 시험(`rail-plan.test.mjs:19`, `rail-v2-1.test.mjs:22·23`)은 끼워 넣은 자리를 `ask … --kind approve` 뒤로 두어 그대로 통과합니다. `cardHint` 와 `proto.mjs` 문구를 보는 시험은 없었습니다.
- main CI: https://github.com/bjw202/rail/actions/runs/48442955428 — test (ubuntu-latest) 성공, test (windows-latest) 성공. 이 저장소 CI 에는 맥 작업이 없어 맥은 위 로컬 실행으로 확인했습니다.

## 5. 남은 문제
- 실제 리더가 이 안내로 playground 와 HTML 보기를 만드는 것은 아직 돌려 보지 않았습니다(다른 레포 설치 금지). 첫 사용 때 HTML 이 원본 낱말을 그대로 두는지 주인이 한 번 봐 주면 좋습니다.
- 실수로 작업 브랜치(`bjw202/playground-html-spec-view`)도 origin 에 올렸다가 바로 지웠고, 그 CI 실행은 취소했습니다. main 에는 영향이 없습니다.
