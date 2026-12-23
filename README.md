# 너 지금 무슨말을 하는거야? (5인용)

## 1. Supabase
1. supabase.com 에서 New project
2. SQL Editor → `schema.sql` 전체 붙여넣기 → Run
3. Authentication → Sign In / Providers → **Allow anonymous sign-ins** 켜기
4. Project Settings → API Keys 에서 Project URL, anon(publishable) 키를 `config.js` 에 입력
   - service_role / secret 키는 절대 넣지 마세요.

## 2. GitHub Pages
1. 새 저장소(Public) 만들기
2. `index.html` `style.css` `app.js` `config.js` `schema.sql` `README.md` 업로드 (최상위에)
3. Settings → Pages → Branch: `main` / `(root)` → Save
4. `https://아이디.github.io/저장소이름/` 접속

## 3. 테스트
주소 뒤에 `?test` 를 붙이면 탭마다 다른 플레이어가 되어 혼자 5탭으로 해볼 수 있어요.

## 수정
- 단어 카드 / 상황 문장: `schema.sql` 의 insert 부분 (또는 Table Editor 의 wg_words, wg_situations)
- 다시 Run 하면 진행 중인 방은 삭제됩니다.
