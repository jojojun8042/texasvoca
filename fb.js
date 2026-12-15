// Firebase 연결 모듈 (로그인 · 저장 · 사진 단어 추출 AI)
// 화면 코드(index.html)는 window.FBX 하나만 쓴다. 준비되면 'fbx-ready' 이벤트를 보낸다.
const V = '13.5.1';
const base = `https://www.gstatic.com/firebasejs/${V}/`;

async function boot() {
  const cfg = window.FB_CONFIG;
  if (!cfg || String(cfg.apiKey).includes('REPLACE')) throw new Error('config');
  const [{ initializeApp }, A, F] = await Promise.all([
    import(base + 'firebase-app.js'),
    import(base + 'firebase-auth.js'),
    import(base + 'firebase-firestore.js'),
  ]);
  const app = initializeApp(cfg);
  const auth = A.getAuth(app);
  let db;
  try {
    db = F.initializeFirestore(app, {
      ignoreUndefinedProperties: true,
      localCache: F.persistentLocalCache({ tabManager: F.persistentMultipleTabManager() }),
    });
  } catch (e) {
    db = F.initializeFirestore(app, { ignoreUndefinedProperties: true });
  }

  // 앱 체크: AI 기능을 이 사이트에서만 쓸 수 있게 막아 준다
  let appCheckOk = false;
  if (window.RECAPTCHA_SITE_KEY) {
    try {
      const C = await import(base + 'firebase-app-check.js');
      C.initializeAppCheck(app, { provider: new C.ReCaptchaEnterpriseProvider(window.RECAPTCHA_SITE_KEY), isTokenAutoRefreshEnabled: true });
      appCheckOk = true;
    } catch (e) {}
  }

  const google = () => {
    const p = new A.GoogleAuthProvider();
    p.setCustomParameters({ prompt: 'select_account' });
    return p;
  };

  const marks = (d) => {
    if (!d || typeof d !== 'object' || Array.isArray(d)) return d;
    if ('$inc' in d) return F.increment(d.$inc);
    if ('$add' in d) return F.arrayUnion(...d.$add);
    return Object.fromEntries(Object.entries(d).map(([k, v]) => [k, marks(v)]));
  };
  const docRef = (path) => {
    const r = F.doc(db, path);
    return {
      get: async () => {
        const s = await F.getDoc(r);
        return { exists: s.exists(), data: () => s.data() };
      },
      set: (d) => F.setDoc(r, d),
      // 바뀐 만큼만 더한다. {$inc: 숫자}는 더하기, {$add: [항목]}은 목록에 없는 것만 넣기
      merge: (d) => F.setDoc(r, marks(d), { merge: true }),
      onSnapshot: (ok, err) => F.onSnapshot(r, (s) => ok({ exists: s.exists(), data: () => s.data() }), err),
      delete: () => F.deleteDoc(r),
    };
  };

  // 사진에서 영어 단어와 뜻 뽑기
  let model = null;
  async function getModel() {
    if (model) return model;
    const AI = await import(base + 'firebase-ai.js');
    const ai = AI.getAI(app, { backend: new AI.GoogleAIBackend() });
    model = AI.getGenerativeModel(ai, {
      model: 'gemini-3.8-flash',
      generationConfig: { responseMimeType: 'application/json' },
    });
    return model;
  }

  const PROMPT = `이 사진은 영어 단어장이나 교재, 시험지, 손으로 쓴 단어 목록이야.
사진에 있는 영어 단어(또는 숙어)와 한국어 뜻을 모두 찾아서 JSON으로만 답해.
형식: {"words":[{"en":"영어","ko":"한국어 뜻","ex":"예문","guess":false}]}
규칙:
- 사진에 나온 순서대로 적어.
- 뜻이 여러 개면 "/"로 나눠서 한 칸에 적어. 예: "달리다/운영하다"
- 품사 표시(n. v. adj. 등)와 번호, 발음기호는 빼.
- 예문이 같이 있으면 ex에 적고, 없으면 빈 문자열로 둬.
- 사진에 한국어 뜻이 없는 단어는 가장 흔한 뜻을 짧게 적고 guess를 true로 해.
- 영어 단어가 하나도 없으면 {"words":[]}로 답해.`;

  async function extractWords(base64, mimeType) {
    const m = await getModel();
    const res = await m.generateContent([PROMPT, { inlineData: { data: base64, mimeType } }]);
    let t = res.response.text().trim();
    t = t.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
    const j = JSON.parse(t);
    const list = Array.isArray(j) ? j : j.words || [];
    return list
      .map((w) => ({
        en: String(w.en || '').trim(),
        ko: String(w.ko || '').trim(),
        ex: String(w.ex || '').trim(),
        guess: !!w.guess,
      }))
      .filter((w) => w.en);
  }

  window.FBX = {
    appCheckOk,
    auth: {
      onAuthStateChanged: (cb) => A.onAuthStateChanged(auth, cb),
      signInWithPopup: () => A.signInWithPopup(auth, google()),
      signInWithRedirect: () => A.signInWithRedirect(auth, google()),
      getRedirectResult: () => A.getRedirectResult(auth),
      signOut: () => A.signOut(auth),
      // 계정 삭제: 본인 확인 → 단어장과 학습 기록 → 로그인 계정 → 이 기기에 남은 저장본 순서로 지운다
      deleteAccount: async () => {
        const user = auth.currentUser;
        await A.reauthenticateWithPopup(user, google());
        const root = `users/${user.uid}`;
        const sets = await F.getDocsFromServer(F.collection(db, `${root}/sets`));
        await Promise.all(sets.docs.map((d) => F.deleteDoc(d.ref)));
        await F.deleteDoc(F.doc(db, `${root}/meta/progress`));
        await A.deleteUser(user);
        await F.terminate(db).then(() => F.clearIndexedDbPersistence(db)).catch(() => {});
      },
    },
    db: {
      doc: docRef,
      collection: (path) => ({
        onSnapshot: (ok, err) => F.onSnapshot(F.collection(db, path), (snap) => ok({ docs: snap.docs }), err),
      }),
    },
    extractWords,
  };
}

boot()
  .then(() => window.dispatchEvent(new Event('fbx-ready')))
  .catch((e) => {
    window.FBX_ERR = e && e.message === 'config' ? 'config' : 'load';
    window.dispatchEvent(new Event('fbx-ready'));
  });
