# 구조 평가 다섯 고침 보고 (2026-11-29, 브랜치 bjw202/rudderfish, 커밋 ad6ff25 와 이 보고서)

## 쉬운 말 요약

두 평가가 짚은 "막지 않는 안내는 안 지켜진다"를 코드가 막는 쪽으로 옮겼습니다. 마지막 리뷰가 낸 꼭 고칠 것은 하나하나 "고침" 또는 "미룸(까닭)"이 적혀야 장면 확인으로 넘어가고, 미룬 것은 주인이 보는 장면 질문에 까닭과 함께 나옵니다. 시험 고치기를 허락받은 작업자는 허락에 든 파일만 고칠 수 있고, 마일스톤을 닫을 때 `CLAUDE.md` 와 "살아 있는 세 줄"이 크기 한도를 넘으면 닫히지 않습니다. 한 번도 멈춘 적 없는 예산 규칙을 빼서 실행 코드는 오히려 58줄 줄었습니다. 막힌 것은 없고, worktree 와 옛 역할은 session-viewer 가 실제로 써서 코디네이터 결정대로 남겼습니다.

시험: `npm test` 322개 중 321개 통과, 1개 건너뜀(Windows 전용), 실패 0개 (맥에서 직접 돌려 확인). Windows 는 CI 에서 돕니다(직접 확인 못 함).

## 다섯 고침

### 1. 마지막 리뷰의 must 처리 확인
- 무엇: 표의 마지막 "마지막 리뷰" 줄의 `.rail/review/<step>.json` 에서 must 마다 `"fixed": "<고친 step> <커밋>"`(그 step 이 ✅ 이거나 그 이름의 작업자가 닫혔고, 커밋이 저장소에 있음) 또는 `"deferred": "<까닭 한 줄>"` 이 있어야 `advance check`(장면 확인으로 가기)가 통과합니다. 기록이 없거나 깨져도 막습니다. 다음 할 일이 모든 step ✅ 직후 이것을 먼저 알립니다. 미룬 must 는 장면 질문(`ask --scene`)과 판정 대기 글에 "미룬 까닭"과 함께 실립니다. 부품 `review-must` 로 세고 끌 수 있습니다.
- 자리: `scripts/lib/check.mjs:57`(`finalReview`), `:66`(`reviewProblems`), `:75`(`deferredText`), `scripts/lib/gates.mjs:32`(ORDER.check), `scripts/lib/status.mjs:154`(다음 할 일), `scripts/lib/scene.mjs`(sceneQuestion), `scripts/lib/queue.mjs`(pendingText), `scripts/lib/parts.mjs:21`, 리뷰 줄 닫은 뒤 안내 `status.mjs` 의 `finish`.
- 시험: `tests/rail-structure.test.mjs` ① 다섯 개 — "처리 안 된 must 가 있으면 advance check 가 막고…(hbo-tube M5)", "고침은 끝난 step 과 있는 커밋, 미룸은 까닭…", "고침 작업자(<step>-fix)를 닫았으면…", "리뷰 기록이 없거나 깨졌으면 막는다…", "미룬 must 는 장면 질문과 판정 대기 글에…".

### 2. 시험 고치기 허락을 허락받은 파일로
- 무엇: `RAIL_ALLOW_TEST_EDIT` 가 `1` 이면 예전처럼 모두 통과(사람이 손으로 띄울 때), 쉼표로 가른 파일 목록이면 훅이 그 파일만 통과시키고 다른 잠긴 시험은 막습니다(파일 도구·Bash·PowerShell, 폴더째 지우기도 허락 밖 파일이 있으면 막음). `worker start` 는 허락마다 파일 목록만 붙입니다: 판정(stale 줄의 파일), 이번 마일스톤에 생긴 시험(must 가 가리킨 파일), 사람 허락(질문에 적힌 시험 파일 — 여러 step 을 묶은 표 승인 질문이면 그 step 뒤의 파일만, 파일이 없으면 허락하지 않고 파일을 넣어 다시 물으라고 함). 사람 허락에도 명세 끝에 "고쳐도 되는 시험" 절이 붙습니다. `worker_start` 기록에 `test_files`.
- 자리: `hooks/guard-tests.mjs:10-11, 199`(허락 목록), `scripts/lib/workers.mjs:75`(`agentCommand`, sh·PowerShell 따옴표), `:84`(`testPaths`), `:100`(파일 없는 허락 거절), `scripts/lib/stale.mjs`(판정 허락에 `files`).
- 줄 단위 검토: 넣지 않았습니다. 훅은 줄을 모르고, step-done 에서 diff 로 판정 줄과 대 보려면 고치는 동안 줄 번호가 움직여 거짓 막힘이 나기 쉽습니다. 판정으로 고친 줄 목록은 지금처럼 장면 질문과 마지막 리뷰가 봅니다(HOW-IT-WORKS 11절에 적음).
- 시험: ② 세 개 — "파일 목록이면 그 파일만 지나가고…", "작업자 명령: 파일 목록을 셸에 맞게 따옴표로(sh·PowerShell)", "사람 허락은 질문에 적힌 시험 파일만…". 옛 시험(`rail-61`, `rail-stale`, `rail-v2-6`, `rail-tiny-fixes`)은 새 꼴(파일 목록)로 고침.

### 3. CLAUDE.md 크기를 코드가 확인
- 무엇: `advance close` 가 `CLAUDE.md` 와 기획서 "## 살아 있는 세 줄" 절의 바이트를 재고, 한도(config `sizeKB`, 기본 6KB·2KB)를 넘으면 막습니다. `advance close --size-ok "<까닭>"` 이면 경고로 넘기고 까닭이 `gate_warning` 사건에 남습니다. 결정과 시험(15KB)·장면 하나당(1.5KB)은 안내만. 크기 줄 머리가 "(CLAUDE.md·살아 있는 세 줄은 한도를 넘으면 닫기가 막힘)"으로 바뀌었습니다. 보험 부품 `gate:close` 안이라 따로 부품을 늘리지 않았습니다.
- 자리: `scripts/lib/docs.mjs:110-115`(`sizeKB`, `sizeOf`, `sizeOver`), `scripts/lib/gates.mjs:38`(closeNeeds), `scripts/lib/advance.mjs`(`--size-ok`), `scripts/lib/status.mjs:53`(크기 줄), `templates/.rail/config.json`(`sizeKB`).
- 시험: ③ 두 개 — "살아 있는 세 줄이 한도(기본 2KB)를 넘으면 닫기가 막히고, 까닭을 남기면…", "한도는 config 의 sizeKB 로 바꾼다…". `rail-61` ④ 는 CLAUDE.md 6.2KB 면 막히고 `--size-ok` 로 넘는 것으로 고침.

### 4. 안 쓰인 부품 빼기 (레포별 기록)

| 레포 | worktree 사건 | isolation | 예산 | 쓰인 역할 |
|---|---|---|---|---|
| hbo-tube (1,100줄) | 0 | 없음 | costCommand 빈칸, 예산 멈춤 0 | feature 32·check 31·fix 36·final-review 9·rehearsal 14·proto 5·stale 1 |
| session-viewer (2,007줄, 옛 레일 2.x 자기 사본, 마지막 기록 11-26) | created·merged·removed 각 30 (M14~M16) | `worktree` | costCommand `node .rail/bin/cost.mjs` 로 재기는 했으나 예산 멈춤 0·돈 알림 0 | impl 47·test 18·review 2·feature 22·check 18·fix 14·final-review 18·rehearsal 18·proto 12·stale 6 |
| tiny-2026-11-27 (125) | 0 | 없음 | 빈칸 | feature·check·fix·final-review·rehearsal |
| tiny-2026-11-27-2 (115) | 0 | 없음 | 빈칸 | 위와 같음 |
| tiny-61 (151) | 0 | 없음 | 빈칸 | 위와 같음 + stale |
| tiny-kinds (41) | 0 | 없음 | 빈칸 | feature·check·final-review·rehearsal |

- 뺀 것(코디네이터 답 A): `scripts/lib/budget.mjs`(91줄), 예산 멈춤(`stop:budget`, 종료 코드 12, `next --budget`), 돈 폭주 알림, config 의 `autonomy.budget` 읽기, `status` 의 비용 명령 경고, 그것만 쓰던 마무리 검사의 시험 통과 수 기억(`passCount`·`passUpAt`)과 `core.mjs` 의 `median`. 설치 도구는 `autonomy.budget` 이 남은 레포에 "[알림] 이 판에서 예산 규칙(autonomy.budget)은 빠졌습니다…" 한 줄을 냅니다(`scripts/install.mjs:145`, 시험 `install.test.mjs` "예산 설정(autonomy.budget)이 있는 레포에는…"). 작업자 시간 폭주 알림은 남김.
- 남긴 것: `scripts/lib/worktree.mjs`(session-viewer 가 30 step 에 씀, 큰 제품 병렬용), 옛 역할 시험·구현·리뷰(session-viewer 가 67번 씀, 다음 판에서 따로 봄).
- 같은 실패 세기 합치기: `hooks/stop-check.mjs` 의 `MAX_HOLDS=2` 를 없애고 훅이 `autonomy.maxSameFailure` 를 읽습니다(`hooks/stop-check.mjs:14` `readConfig`). 기본은 2(훅이 실제로 붙잡던 수)로 맞췄고, 자율 모드 `same_failure` 도 같은 값에 닿으면 멈춥니다(전에는 3). 시험: ④ "마무리 검사 훅은 autonomy.maxSameFailure(기본 2)번 붙잡고…", `rail-autonomy` same_failure 시험을 2 로 고침.

### 5. 기획서와 CLAUDE.md 를 "목차 + 필요할 때 읽는 파일"로
- 기획서: 틀(`templates/.rail/plan/template.md`)의 성공 장면에 "장면마다 지금 사실만, 상세는 `docs/scenes/Sx.md`, `- 상세:` 한 줄로 가리킴" 주석, 살아 있는 세 줄 주석을 "덧붙이지 않고 다시 쓴다"로. 닫기 안내(`status.mjs:61` 둘레 `beforeClose`)가 상세 파일을 가리키지 않는 1.5KB 넘는 장면을 "장면 접기(S…)"로 짚고, 세 줄은 "덧붙이지 않고 세 줄로 다시 쓴다"고 말합니다. 레일이 읽는 머리 줄(자동 확인·진짜 자료·착수 전·이어지는 step·걸리는 시험)은 기획서에 남깁니다(코드가 읽으므로).
- CLAUDE.md: 틀(`templates/CLAUDE.md`)의 `@` 줄을 "늘 읽힐 것만, 파일별 규칙은 `.claude/rules/<이름>.md`(머리말 `paths:`)나 그 폴더 `CLAUDE.md`, `@` 는 시작 때 다 읽혀 쓰지 않음"으로 바꿈(줄 수 그대로). 닫기 안내에도 같은 한 마디.
- Codex: 새 모듈 `scripts/lib/rules.mjs`(34줄)가 마일스톤 시작(`advance milestone`) 때 커밋부터 지금까지 바뀐 파일을 구하고, 그 파일에 걸리는 `.claude/rules/**/*.md`(paths glob: `**`, `*`, `?`, `{a,b}`), paths 없는 규칙, 바뀐 파일이 든 폴더의 `CLAUDE.md` 를 머리말을 걷어 글로 냅니다. `worker start --agent codex --role final-review` 가 명세 끝에 "## 이 변경에 걸리는 규칙" 절로 한 번 붙입니다(`workers.mjs:178`). Claude 작업자에는 붙이지 않습니다.
- 옮기기: hbo-tube 파일은 건드리지 않았습니다. 다음 닫기 때 크기 관문(CLAUDE.md 10.9KB, 세 줄 9.7KB 라 막힘)과 장면 접기 안내가 제품 리더에게 옮기기를 시킵니다.
- 시험: ⑤ 세 개 — "닫기 안내: 상세 파일을 가리키지 않는 긴 장면은…", "규칙 고르기: paths 가 이번 변경에 닿는 규칙…", "worker start: Codex 마지막 리뷰 지시서에만 규칙을 한 번 붙인다".

## 크기 전과 후 (wc -l, 직접 셈)

| 묶음 | 전 (104b621) | 후 |
|---|---|---|
| 실행 코드(`scripts/rail.mjs`·`lib`·`hooks` .mjs) | 3,500 | 3,442 (−58) |
| 스킬(`skills/*/*.md`) | 147 | 147 (낱말만 바뀜) |
| 사람 문서(README·HOW-IT-WORKS·`templates/docs/RAIL.md`) | 364 + 475 + 46 = 885 | 360 + 477 + 46 = 883 |
| 시작 틀 전체 | 247 | 244 |
| 설치 도구 | 149 | 150 |
| 시험 | 5,089 (28 파일) | 5,217 (29 파일), 322개 |

## 고정 물음

**(a) 마일스톤을 열 번 더 돈 뒤.** `docs/PLAN.md` 는 목차로 머뭅니다: 맨 위 네 줄, 장면마다 제목·지금 사실 한두 줄·레일이 읽는 머리 줄·"상세:" 한 줄, 결정마다 번호·상태 말·고른 것·다시 볼 조건·"상세:" 한 줄, 지도, 세 줄(2KB 안, 닫을 때마다 다시 씀). 장면이 늘어나는 만큼만 몇 줄씩 길어지고, 고침 이력이 쌓이는 곳은 `docs/scenes/Sx.md`(장면마다 하나, 그 장면을 건드린 마일스톤마다 덧붙음)와 `docs/decisions/D-xx-*.md`(결정마다 하나, 바뀌면 끝에 덧붙음)입니다. `CLAUDE.md` 는 6KB 안에서 무엇·명령·코드 지도·꼭 지킬 몇 줄로 머물고, 파일별 규칙은 `.claude/rules/` 에 경로마다 몇 개씩 늘어납니다. 다만 장면 접기와 결정 접기는 안내라서 코드가 막지 않으므로, 성공 장면 절 전체 크기는 관문이 아니라 크기 줄로만 보입니다(다음에 관문이 필요하면 `sizeKB` 의 GATED 에 넣으면 됨).

**(b) 새로 생긴 기록·파일마다 누가 언제 읽나.** 리뷰 기록의 `fixed`/`deferred` — 리더가 쓰고, `advance check` 와 다음 할 일(`reviewProblems`)이 장면 확인 앞에서 읽고, 장면 질문·판정 대기 글(`deferredText`)이 주인에게 보일 때 읽습니다. `RAIL_ALLOW_TEST_EDIT` 파일 목록 — `worker start` 가 허락을 판정할 때 만들고, 그 작업자 세션의 시험 잠금 훅이 파일 도구·셸 명령 직전마다 읽습니다. `worker_start` 의 `test_files` — 사람이 기록을 볼 때만(코드는 허락이 쓰였는지 볼 때 `test_edit` 만 봄). config `sizeKB` — `advance close` 관문과 닫기 안내의 크기 줄이 읽습니다. `gate_warning` 의 크기 넘김 까닭 — 사람이나 coach 가 기록을 볼 때만. `docs/scenes/Sx.md` — 레일 코드는 읽지 않고, 그 장면을 다시 건드리는 기획·고침 때 리더와 작업자가 필요할 때 엽니다. `.claude/rules/*.md` — Claude Code 가 그 경로 파일을 Read/Write/Edit 할 때(paths 없으면 세션 시작 때) 읽고, Codex 마지막 리뷰 때는 `worker start` 가 읽어 명세에 붙입니다. 하위 폴더 `CLAUDE.md` — 같음. 설치 알림 한 줄 — 레일을 올리는 사람이 그때 한 번.

## 다음에 coach 가 tiny 리허설로 볼 곳
1. 마지막 리뷰가 must 를 낸 뒤 리더가 `fixed`/`deferred` 를 적지 않고 `advance check` 를 부르면 막히는지, 하나를 미루면 장면 질문에 "미룬 까닭"이 보이는지.
2. 잠긴 시험을 건드리는 기능에서 표 승인 질문("M0-1 에서 시험 고치기도 허락할까요? (걸리는 시험: …)")에 허락한 뒤, 작업자가 그 파일은 고치고 다른 잠긴 시험은 막히는지(작업자 창 명령 앞 `RAIL_ALLOW_TEST_EDIT='…'`, 명세 끝 "고쳐도 되는 시험" 절). 파일 없이 물은 허락은 `[시험 고치기] … 경로가 없어 허락하지 않습니다` 가 나오는지.
3. 닫기 때 세 줄을 길게 덧붙이면 `advance close` 가 막히고, 줄이거나 `--size-ok` 로 넘길 때 `gate_warning` 에 까닭이 남는지.
4. `.claude/rules/x.md`(paths: 바뀐 파일)를 두고 Codex 마지막 리뷰를 띄우면 명세에 그 규칙이 붙는지(Codex 가 없으면 Claude 로 대신 떠서 안 붙는 것이 맞음).
5. `rail-install` 을 예산 칸이 있는 레포(session-viewer 사본 등)에 돌리면 알림 한 줄이 나오는지, Windows 에서 작업자 명령의 `$env:RAIL_ALLOW_TEST_EDIT='…'` 가 PowerShell 에서 먹는지.
