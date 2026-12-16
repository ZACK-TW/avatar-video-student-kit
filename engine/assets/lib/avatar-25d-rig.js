/**
 * avatar-25d-rig.js (v6.6)
 * 零依賴確定性 Live2D / 2.5D 階層式骨骼變形與 VTuber 動作引擎（支援 file:// 與 CommonJS）
 *
 * v6.6 骨骼與對齊設計（自然微幅講解動線，零皮影戲感）：
 *   1. 真實 12 關節階層式正向運動學（Forward Kinematics）骨骼樹：
 *        Hip（骨盆根節點）→ Spine（軀幹）→ Chest（胸腔）→ NeckBase（頸根）→ NeckTop（下顎樞軸）→ HeadTop
 *                                          ├── ShoulderL → ElbowL → WristL（左臂自然微幅擺動）
 *                                          └── ShoulderR → ElbowR → WristR（右臂自然微幅擺動）
 *      所有子部位嚴格繼承父骨骼矩陣：頭絕不脫離脖子、肩膀絕不脫開外套、衣袖皺褶與手腕透視維持原畫自然度。
 *   2. 零錯位五官對齊：同組眼部（eyewhite / irides / eyelash / eye_close）與同組嘴部（mouth / mouth_open）
 *      嚴格共用完全一致的 Z 深度與視差矩陣；長髮上半部頭皮區鎖死、僅下垂髮尾柔順微擺。
 *   3. 8 款 VTuber 講解動作以胸上／半身主播自然肢體律動為主（呼吸、點頭、歪頭、視線引導、重心微傾）。
 */
(function (root) {
  'use strict';

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const smoothstep = (e0, e1, x) => {
    const t = clamp((x - e0) / Math.max(1e-5, e1 - e0), 0, 1);
    return t * t * (3 - 2 * t);
  };

  const EXPRESSIONS = ['neutral', 'happy', 'surprised', 'serious', 'wink', 'thinking'];
  const ACTIONS = [
    'idle', 'greet', 'present-right', 'present-left', 'emphasize',
    'compare', 'nod', 'bow', 'thumbs-up', 'warning',
    'cross-arms', 'think', 'shock', 'cheer', 'endure',
    'count-1', 'count-2', 'count-3', 'count-4', 'count-5',
  ];

  const DEFAULT_PARAMS = {
    mouthOpen: 0,
    mouthForm: 0,
    headYaw: 0,
    headPitch: 0,
    headRoll: 0,
    eyeBlinkL: 0,
    eyeBlinkR: 0,
    eyeBallX: 0,
    eyeBallY: 0,
    browY: 0,
    breath: 0.5,
    hairPhysicsX: 0,
    hairPhysicsY: 0,
    spineRoll: 0,
    bodyYaw: 0,
    bodyBounceY: 0,
    bodyScale: 1.0,
    armUpperL: 0,
    armElbowL: 0,
    armWristL: 0,
    armUpperR: 0,
    armElbowR: 0,
    armWristR: 0,
    poseArmL: null,
    poseBlendL: 0,
    poseSwingL: 0,
    poseArmR: null,
    poseBlendR: 0,
    poseSwingR: 0,
    poseTorso: null,
    poseTorsoBlend: 0,
    chestY: 0,
    chestPhysics: null,
    trembleX: 0,
    emote: null,
    expression: 'neutral',
    action: 'idle',
  };

  function getDefaultChestPhysics(rig) {
    if (rig && typeof rig.chestPhysics === 'number') return clamp(rig.chestPhysics, 0, 1);
    const tag = `${(rig && rig.id) || ''} ${(rig && rig.name) || ''}`;
    // 女講者預設胸搖上下物理拉到最大 (1.0)，男講者維持正常自然呼吸起伏 (0.22)
    return /(woman|female|girl|lady|女)/i.test(tag) ? 1.0 : 0.22;
  }

  /**
   * 20 款 VTuber 知識講解動作預設（自然微幅骨骼＋原畫差分腕／上半身 Pose Swap＋條列 1~5）
   */
  function evalActionOverlay(action, frame, fps = 30) {
    const t = frame / fps;
    const cyc = (t % 3.0) / 3.0;
    const env = Math.sin(clamp(cyc * 1.25, 0, 1) * Math.PI);
    const envLag = Math.sin(clamp(((t - 0.08 + 3.0) % 3.0) / 3.0 * 1.25, 0, 1) * Math.PI);
    // Crisp Live2D Pose Swap envelope: smooth 0.35s rise -> hold 100% for ~2.1s -> smooth 0.35s lower
    const poseEnv = smoothstep(0.0, 0.12, cyc) * (1 - smoothstep(0.84, 0.96, cyc));
    const breathWave = Math.sin(t * 1.75);

    const out = {
      dYaw: 0, dPitch: 0, dRoll: 0, dEyeX: 0, dEyeY: 0, dBrow: 0,
      spineRoll: breathWave * 0.014,
      bodyYaw: 0,
      bodyBounceY: 0,
      bodyScale: 1.0,
      armUpperL: 0.015 + breathWave * 0.012,
      armElbowL: -0.015 - breathWave * 0.012,
      armWristL: 0,
      armUpperR: -0.015 - breathWave * 0.012,
      armElbowR: 0.015 + breathWave * 0.012,
      armWristR: 0,
      poseArmL: null,
      poseBlendL: 0,
      poseSwingL: 0,
      poseArmR: null,
      poseBlendR: 0,
      poseSwingR: 0,
      poseTorso: null,
      poseTorsoBlend: 0,
      trembleX: 0,
      emote: null,
      forceExpr: null,
    };

    if (!action || action === 'idle') return out;

    if (action === 'greet') {
      const wave = Math.sin(t * 6.5);
      out.spineRoll = 0.036 * Math.sin(t * 3.0) * poseEnv;
      out.dPitch = -0.18 * env;
      out.dRoll = 0.10 * Math.sin(t * 2.6) * env;
      out.dBrow = 0.28 * env;
      out.bodyBounceY = -Math.abs(Math.sin(t * 4.2)) * 7 * envLag;
      out.armUpperR = -0.08 * envLag - 0.025 * wave * env;
      out.armElbowR = -0.06 * envLag - 0.03 * wave * env;
      out.armUpperL = 0.08 * envLag + 0.025 * wave * env;
      out.armElbowL = 0.06 * envLag + 0.03 * wave * env;
      out.poseTorso = 'greet';
      out.poseTorsoBlend = poseEnv;
      out.poseArmL = 'greet';
      out.poseBlendL = poseEnv;
      out.poseSwingL = (0.055 * wave) * poseEnv;
      out.poseArmR = 'greet|present-right';
      out.poseBlendR = poseEnv;
      out.poseSwingR = (-0.055 * wave) * poseEnv;
      out.forceExpr = 'happy';
    } else if (action === 'present-right') {
      const pulse = Math.sin(t * 3.8);
      out.dEyeX = 0.65 * poseEnv;
      out.dYaw = 0.45 * envLag;
      out.dRoll = 0.09 * envLag;
      out.spineRoll = 0.052 * envLag;
      out.bodyYaw = 0.36 * envLag;
      out.armUpperR = -0.10 * envLag - 0.02 * pulse;
      out.armElbowR = -0.06 * envLag;
      out.armUpperL = -0.02 * envLag;
      out.armElbowL = 0.04 * envLag;
      out.poseTorso = 'present-right';
      out.poseTorsoBlend = poseEnv;
      out.poseArmR = 'present-right';
      out.poseBlendR = poseEnv;
      out.poseSwingR = (-0.038 * pulse) * poseEnv;
    } else if (action === 'present-left') {
      const pulse = Math.sin(t * 3.8);
      out.dEyeX = -0.65 * poseEnv;
      out.dYaw = -0.45 * envLag;
      out.dRoll = -0.09 * envLag;
      out.spineRoll = -0.052 * envLag;
      out.bodyYaw = -0.36 * envLag;
      out.armUpperL = 0.10 * envLag + 0.02 * pulse;
      out.armElbowL = 0.06 * envLag;
      out.armUpperR = 0.02 * envLag;
      out.armElbowR = -0.04 * envLag;
      out.poseTorso = 'present-left';
      out.poseTorsoBlend = poseEnv;
      out.poseArmL = 'present-left';
      out.poseBlendL = poseEnv;
      out.poseSwingL = (0.038 * pulse) * poseEnv;
    } else if (action === 'emphasize') {
      const pulse = Math.pow(Math.max(0, Math.sin(t * 4.2)), 1.6);
      out.dPitch = -0.30 * pulse;
      out.dBrow = 0.42 * pulse;
      out.spineRoll = 0.024 * Math.sin(t * 2.1);
      out.bodyScale = 1.0 + 0.035 * envLag;
      out.bodyBounceY = -7 * pulse;
      out.armUpperL = 0.06 * pulse;
      out.armElbowL = 0.06 * pulse;
      out.armUpperR = -0.06 * pulse;
      out.armElbowR = -0.06 * pulse;
      out.poseTorso = 'emphasize';
      out.poseTorsoBlend = poseEnv;
      out.poseArmL = 'emphasize|present-left';
      out.poseBlendL = poseEnv;
      out.poseSwingL = (0.045 * pulse) * poseEnv;
      out.poseArmR = 'emphasize|present-right';
      out.poseBlendR = poseEnv;
      out.poseSwingR = (-0.045 * pulse) * poseEnv;
      out.emote = pulse > 0.45 ? '!' : null;
    } else if (action === 'compare') {
      // 免生新圖：同時展開左右原畫差分腕，像雙手權衡 A vs B 方案！
      const weigh = Math.sin(t * 2.6);
      out.spineRoll = 0.042 * weigh * poseEnv;
      out.dRoll = 0.24 * weigh * poseEnv;
      out.dYaw = 0.22 * weigh * poseEnv;
      out.dEyeX = 0.35 * weigh * poseEnv;
      out.dBrow = 0.22 * poseEnv;
      out.poseArmL = 'present-left';
      out.poseBlendL = poseEnv;
      out.poseSwingL = (0.05 * weigh) * poseEnv;
      out.poseArmR = 'present-right';
      out.poseBlendR = poseEnv;
      out.poseSwingR = (0.05 * weigh) * poseEnv;
    } else if (action === 'nod') {
      // 免生新圖：自然連續點頭認同
      const nodPulse = Math.pow(Math.max(0, Math.sin(t * 5.4)), 1.5);
      out.dPitch = 0.42 * nodPulse * env;
      out.dBrow = 0.24 * nodPulse * env;
      out.spineRoll = 0.018 * Math.sin(t * 2.7) * env;
      out.bodyBounceY = 4 * nodPulse * env;
      out.bodyScale = 1.0 + 0.015 * nodPulse * env;
      out.forceExpr = 'happy';
    } else if (action === 'bow') {
      // 免生新圖：影片結尾禮貌微鞠躬致謝
      const bowEnv = smoothstep(0.08, 0.32, cyc) * (1 - smoothstep(0.68, 0.94, cyc));
      out.dPitch = 0.72 * bowEnv;
      out.bodyBounceY = 14 * bowEnv;
      out.bodyScale = 1.0 + 0.025 * bowEnv;
      out.spineRoll = 0.012 * bowEnv;
      out.dBrow = 0.18 * bowEnv;
      out.forceExpr = 'happy';
    } else if (action === 'thumbs-up') {
      const beat = Math.pow(Math.max(0, Math.sin(t * 3.8)), 1.6);
      out.spineRoll = -0.032 * poseEnv;
      out.dPitch = -0.22 * beat * poseEnv;
      out.dRoll = -0.10 * poseEnv;
      out.dBrow = 0.32 * poseEnv;
      out.bodyBounceY = -6 * beat * poseEnv;
      out.poseTorso = 'thumbs-up';
      out.poseTorsoBlend = poseEnv;
      out.poseArmL = 'thumbs-up';
      out.poseBlendL = poseEnv;
      out.poseSwingL = 0.035 * beat * poseEnv;
      out.poseArmR = 'thumbs-up';
      out.poseBlendR = poseEnv;
      out.poseSwingR = -0.035 * beat * poseEnv;
      out.forceExpr = 'happy';
    } else if (action === 'warning') {
      const pulse = Math.pow(Math.max(0, Math.sin(t * 4.0)), 1.4);
      out.spineRoll = -0.028 * poseEnv;
      out.dYaw = 0.14 * poseEnv;
      out.dPitch = 0.12 * pulse * poseEnv;
      out.dBrow = -0.35 * poseEnv;
      out.bodyScale = 1.0 - 0.018 * poseEnv;
      out.poseTorso = 'warning';
      out.poseTorsoBlend = poseEnv;
      out.poseArmL = 'warning';
      out.poseBlendL = poseEnv;
      out.poseSwingL = 0.032 * pulse * poseEnv;
      out.poseArmR = 'warning';
      out.poseBlendR = poseEnv;
      out.poseSwingR = -0.032 * pulse * poseEnv;
      out.emote = poseEnv > 0.35 ? '!' : null;
      out.forceExpr = 'serious';
    } else if (action === 'cross-arms') {
      const nod = Math.pow(Math.max(0, Math.sin(t * 2.8)), 1.8);
      out.spineRoll = 0.018 * Math.sin(t * 1.6) * poseEnv;
      out.dPitch = 0.16 * nod * poseEnv;
      out.dYaw = -0.12 * poseEnv;
      out.dBrow = -0.22 * poseEnv;
      out.poseTorso = 'cross-arms';
      out.poseTorsoBlend = poseEnv;
      out.poseArmL = 'cross-arms';
      out.poseBlendL = poseEnv;
      out.poseArmR = 'cross-arms';
      out.poseBlendR = poseEnv;
      out.forceExpr = 'serious';
    } else if (action === 'think') {
      // 托腮思考：頭部與托腮手部隨軀幹同步微傾（絕不滑脫下巴！），眼神靈動看向右上方＋自然眨眼對嘴
      out.spineRoll = -0.042 * poseEnv;
      out.dRoll = 0;
      out.dPitch = 0;
      out.dYaw = 0;
      out.dEyeX = 0.48 * poseEnv;
      out.dEyeY = -0.48 * poseEnv;
      out.dBrow = 0.22 * poseEnv;
      out.bodyYaw = -0.06 * poseEnv;
      out.poseTorso = 'think';
      out.poseTorsoBlend = poseEnv;
      out.poseArmL = 'think';
      out.poseBlendL = poseEnv;
      out.poseArmR = 'think';
      out.poseBlendR = poseEnv;
      out.lockHeadToSpine = poseEnv;
      out.emote = poseEnv > 0.35 ? '?' : null;
      out.forceExpr = 'thinking';
    } else if (action === 'shock') {
      const recoil = smoothstep(0.0, 0.15, cyc) * (1 - smoothstep(0.55, 0.95, cyc));
      out.spineRoll = -0.04 * recoil;
      out.dPitch = 0.25 * recoil;
      out.dBrow = 0.72 * recoil;
      out.bodyScale = 1.0 - 0.032 * recoil;
      out.bodyBounceY = -12 * Math.sin(clamp(cyc * 5, 0, 1) * Math.PI);
      out.armUpperL = 0.09 * recoil;
      out.armElbowL = 0.05 * recoil;
      out.armUpperR = -0.09 * recoil;
      out.armElbowR = -0.05 * recoil;
      out.poseTorso = 'shock';
      out.poseTorsoBlend = recoil;
      out.poseArmL = 'shock';
      out.poseBlendL = recoil;
      out.poseArmR = 'shock';
      out.poseBlendR = recoil;
      out.emote = recoil > 0.25 ? '!' : null;
      out.forceExpr = 'surprised';
    } else if (action === 'cheer') {
      const hop = Math.abs(Math.sin(t * 6.0));
      out.spineRoll = 0.045 * Math.sin(t * 3.0) * poseEnv;
      out.dRoll = 0.14 * Math.sin(t * 3.0) * poseEnv;
      out.dBrow = 0.35 * poseEnv;
      out.bodyBounceY = -hop * 14 * poseEnv;
      out.poseTorso = 'cheer';
      out.poseTorsoBlend = poseEnv;
      out.poseArmL = 'cheer';
      out.poseBlendL = poseEnv;
      out.poseSwingL = 0.055 * Math.sin(t * 6.0) * poseEnv;
      out.poseArmR = 'cheer';
      out.poseBlendR = poseEnv;
      out.poseSwingR = -0.055 * Math.sin(t * 6.0) * poseEnv;
      out.emote = hop > 0.55 && poseEnv > 0.3 ? '★' : null;
      out.forceExpr = 'happy';
    } else if (action === 'endure') {
      // 雙手緊握拳＋高頻微顫忍耐！
      const shake = Math.sin(t * 34.0) * poseEnv;
      out.spineRoll = 0.008 * shake;
      out.trembleX = 2.2 * shake;
      out.dPitch = 0.18 * poseEnv;
      out.dBrow = -0.48 * poseEnv;
      out.bodyBounceY = 4 * poseEnv + Math.abs(shake) * 1.5;
      out.poseTorso = 'endure';
      out.poseTorsoBlend = poseEnv;
      out.poseArmL = 'endure';
      out.poseBlendL = poseEnv;
      out.poseSwingL = 0.015 * shake;
      out.poseArmR = 'endure';
      out.poseBlendR = poseEnv;
      out.poseSwingR = -0.015 * shake;
      out.forceExpr = 'serious';
    } else if (action === 'count-1' || action === 'count-2' || action === 'count-3' || action === 'count-4' || action === 'count-5') {
      const pulse = Math.pow(Math.max(0, Math.sin(t * 4.0)), 1.6);
      const isRightSide = action === 'count-3' || action === 'count-5';
      const dir = isRightSide ? 1 : -1;
      out.spineRoll = dir * 0.032 * poseEnv;
      out.dYaw = dir * 0.18 * poseEnv;
      out.dPitch = -0.20 * pulse * poseEnv;
      out.dBrow = 0.32 * pulse * poseEnv;
      out.bodyBounceY = -5 * pulse * poseEnv;
      out.poseTorso = action;
      out.poseTorsoBlend = poseEnv;
      out.poseArmL = action;
      out.poseBlendL = poseEnv;
      out.poseSwingL = (0.035 * pulse) * poseEnv;
      out.poseArmR = action;
      out.poseBlendR = poseEnv;
      out.poseSwingR = (-0.035 * pulse) * poseEnv;
    }
    return out;
  }

  function evalDemoParams(frame, fps = 30, expression = 'neutral', action = 'idle') {
    const t = frame / fps;
    const phraseGate = Math.sin(t * 1.15) > -0.68 ? 1 : 0;
    const rawSpeech = phraseGate * Math.max(0, 0.52 + 0.48 * Math.sin(t * 13.5) * Math.cos(t * 5.2 + 0.7));
    const mouthOpen = clamp(rawSpeech * 0.92, 0, 1);
    const mouthForm = clamp(Math.sin(t * 6.4) * 0.75 * (mouthOpen > 0.1 ? 1 : 0.15), -1, 1);

    const act = evalActionOverlay(action, frame, fps);
    const effExpr = expression !== 'neutral' ? expression : (act.forceExpr || 'neutral');

    const headLock = clamp(act.lockHeadToSpine || 0, 0, 1);
    const headFree = 1 - headLock * 0.92;
    const headYaw = clamp((0.20 * Math.sin(t * 0.85 + 0.3) + 0.06 * Math.sin(t * 1.9) * mouthOpen + act.dYaw) * headFree, -1, 1);
    const headPitch = clamp((-0.04 + 0.08 * Math.sin(t * 0.62) - 0.12 * Math.max(0, Math.sin(t * 3.1)) * phraseGate + act.dPitch) * headFree, -1, 1);
    const headRoll = clamp((0.10 * Math.sin(t * 0.68 + 1.2) + (effExpr === 'thinking' ? 0.10 : effExpr === 'wink' ? -0.14 : 0) + act.dRoll) * headFree, -1, 1);

    const bc = (t * 0.295 + 0.18) % 1;
    const blink = bc > 0.93 ? Math.pow(Math.sin(((bc - 0.93) / 0.07) * Math.PI), 1.2) : 0;
    // Keep eyes OPEN for neutral, happy, greet, and cheer (only natural brief periodic blinks; wink closes right eye)
    const eyeBlinkL = blink;
    const eyeBlinkR = effExpr === 'wink' ? 1.0 : blink;

    const eyeBallX = clamp(0.18 * Math.sin(t * 0.52) - headYaw * 0.18 + act.dEyeX, -1, 1);
    const eyeBallY = clamp(0.06 * Math.sin(t * 0.7) + (effExpr === 'thinking' ? -0.25 : 0) + act.dEyeY, -1, 1);
    const browY = clamp(mouthOpen * 0.26 + (effExpr === 'surprised' ? 0.55 : effExpr === 'serious' ? -0.45 : effExpr === 'happy' ? 0.25 : 0) + act.dBrow, -1, 1);
    const breath = 0.5 + 0.5 * Math.sin(t * Math.PI * 2 * 0.28);

    const hairPhysicsX = clamp(-0.48 * Math.cos(t * 0.85 + 0.3) - 0.30 * headRoll - act.spineRoll * 3.0, -1, 1);
    const hairPhysicsY = clamp(-0.25 * Math.cos(t * 0.62) - act.bodyBounceY * 0.025, -1, 1);

    // Deterministic phase-lagged secondary chest vertical physics (-1..+1; scaled by character chestPhysics in render!)
    let actionChest = 0;
    if (action === 'cheer') actionChest = 0.88 * Math.sin(t * 12.0 - 0.75);
    else if (action === 'greet') actionChest = 0.65 * Math.sin(t * 8.4 - 0.6);
    else if (action === 'emphasize' || action === 'nod' || action === 'thumbs-up' || (action && action.startsWith('count-'))) {
      actionChest = 0.62 * Math.sin(t * 8.0 - 0.55);
    } else if (action === 'shock') actionChest = 0.85 * Math.sin(t * 13.0 - 0.4) * Math.exp(-((t % 3.0) * 1.4));
    else if (action === 'bow') actionChest = 0.35 * Math.sin(t * 2.1 - 0.4);
    const chestY = clamp(
      0.42 * Math.sin(t * Math.PI * 2 * 0.28 - 0.55)
      + 0.24 * Math.sin(t * 6.8 - 0.45) * mouthOpen
      + actionChest,
      -1, 1
    );

    return {
      mouthOpen, mouthForm, headYaw, headPitch, headRoll,
      eyeBlinkL, eyeBlinkR, eyeBallX, eyeBallY, browY,
      breath, hairPhysicsX, hairPhysicsY, chestY,
      spineRoll: act.spineRoll,
      bodyYaw: act.bodyYaw,
      bodyBounceY: act.bodyBounceY,
      bodyScale: act.bodyScale,
      armUpperL: act.armUpperL,
      armElbowL: act.armElbowL,
      armWristL: act.armWristL,
      armUpperR: act.armUpperR,
      armElbowR: act.armElbowR,
      armWristR: act.armWristR,
      poseArmL: act.poseArmL,
      poseBlendL: act.poseBlendL,
      poseSwingL: act.poseSwingL,
      poseArmR: act.poseArmR,
      poseBlendR: act.poseBlendR,
      poseSwingR: act.poseSwingR,
      poseTorso: act.poseTorso,
      poseTorsoBlend: act.poseTorsoBlend,
      trembleX: act.trembleX,
      emote: act.emote,
      expression: effExpr,
      action,
    };
  }

  function sampleTrack(track, frame, overrides = {}) {
    const fps = (track && track.fps) || 30;
    const action = overrides.action || 'idle';
    let base;
    if (track && Array.isArray(track.frames) && track.frames.length > 0) {
      const idx = clamp(Math.floor(frame), 0, track.frames.length - 1);
      const fr = { ...DEFAULT_PARAMS, ...track.frames[idx] };
      const act = evalActionOverlay(action, frame, fps);
      const t = frame / fps;
      const chestY = clamp(
        0.42 * Math.sin(t * Math.PI * 2 * 0.28 - 0.55)
        + 0.28 * Math.sin(t * 6.8 - 0.45) * (fr.mouthOpen || 0)
        - (act.bodyBounceY || 0) * 0.045,
        -1, 1
      );
      const headFree = 1 - clamp(act.lockHeadToSpine || 0, 0, 1) * 0.92;
      base = {
        ...fr,
        chestY,
        headYaw: clamp((fr.headYaw + act.dYaw) * headFree, -1, 1),
        headPitch: clamp((fr.headPitch + act.dPitch) * headFree, -1, 1),
        headRoll: clamp((fr.headRoll + act.dRoll) * headFree, -1, 1),
        eyeBallX: clamp(fr.eyeBallX + act.dEyeX, -1, 1),
        eyeBallY: clamp(fr.eyeBallY + act.dEyeY, -1, 1),
        browY: clamp(fr.browY + act.dBrow, -1, 1),
        spineRoll: act.spineRoll,
        bodyYaw: act.bodyYaw,
        bodyBounceY: act.bodyBounceY,
        bodyScale: act.bodyScale,
        armUpperL: act.armUpperL,
        armElbowL: act.armElbowL,
        armWristL: act.armWristL,
        armUpperR: act.armUpperR,
        armElbowR: act.armElbowR,
        armWristR: act.armWristR,
        poseArmL: act.poseArmL,
        poseBlendL: act.poseBlendL,
        poseSwingL: act.poseSwingL,
        poseArmR: act.poseArmR,
        poseBlendR: act.poseBlendR,
        poseSwingR: act.poseSwingR,
        poseTorso: act.poseTorso,
        poseTorsoBlend: act.poseTorsoBlend,
        trembleX: act.trembleX,
        emote: act.emote,
        action,
      };
    } else {
      base = evalDemoParams(frame, fps, overrides.expression || 'neutral', action);
    }
    return { ...base, ...overrides };
  }

  // ---- 2D Forward Kinematics Skeleton Math ----

  function getSkeleton(rig) {
    if (rig.skeleton) return rig.skeleton;
    const W = rig.width || 640, H = rig.height || 720;
    const anc = rig.anchors || {};
    const headC = anc.headCenter || [W * 0.5, H * 0.36];
    const neckTop = anc.neckPivot || [W * 0.5, H * 0.54];
    const neckBase = [neckTop[0], neckTop[1] + H * 0.08];
    const hip = [W * 0.5, H * 0.88];
    const chest = [W * 0.5, lerp(neckBase[1], hip[1], 0.25)];
    const spine = [W * 0.5, lerp(neckBase[1], hip[1], 0.62)];
    return {
      hip, spine, chest, neckBase, neckTop,
      headTop: [headC[0], Math.max(20, headC[1] - H * 0.14)],
      shoulderL: [W * 0.34, chest[1]], elbowL: [W * 0.28, spine[1]], wristL: [W * 0.28, hip[1]],
      shoulderR: [W * 0.66, chest[1]], elbowR: [W * 0.72, spine[1]], wristR: [W * 0.72, hip[1]],
    };
  }

  function computeBoneState(rig, p) {
    const W = rig.width || 640;
    const scaleRatio = W / 640;
    return {
      hipShiftX: (p.bodyYaw * 12 + p.headYaw * 3 + (p.trembleX || 0)) * scaleRatio,
      bodyBounceY: (p.bodyBounceY || 0) * scaleRatio,
      bodyScale: p.bodyScale || 1.0,
      // Upper body & trousers share 78% of lean at Hip + subtle 22% waist flex pivoted AT Hip -> ZERO waist gap!
      hipRot: (p.spineRoll || 0) * 0.78,
      spineRot: (p.spineRoll || 0) * 0.22 + p.headRoll * 0.015,
      // Breathing expands chest/shoulders UPWARD via scaleY anchored at Hip (0.0px vertical separation at waist!)
      breathScaleY: 1 + (p.breath - 0.5) * 0.026,
      torsoScaleX: 1 - Math.abs(p.bodyYaw || 0) * 0.016,
      neckRot: p.headRoll * 0.038,
      headRot: p.headRoll * 0.105,
      headPitchY: p.headPitch * 3.5 * scaleRatio,
      armUpperL: p.armUpperL || 0,
      armElbowL: p.armElbowL || 0,
      armWristL: p.armWristL || 0,
      armUpperR: p.armUpperR || 0,
      armElbowR: p.armElbowR || 0,
      armWristR: p.armWristR || 0,
      scaleRatio,
    };
  }

  // Matrix stack functions: EVERY child strictly inherits its parent's exact transform!
  function applyHip(ctx, sk, bs) {
    const [hx, hy] = sk.hip;
    ctx.translate(hx + bs.hipShiftX, hy + bs.bodyBounceY);
    if (bs.bodyScale !== 1.0) ctx.scale(bs.bodyScale, bs.bodyScale);
    if (bs.hipRot) ctx.rotate(bs.hipRot);
    if (bs.torsoScaleX !== 1.0) ctx.scale(bs.torsoScaleX, 1);
    ctx.translate(-hx, -hy);
  }

  function applySpine(ctx, sk, bs) {
    applyHip(ctx, sk, bs);
    // Anchor upper-body flex & breathing strictly at Hip/Waist so upper & lower body NEVER separate!
    const [hx, hy] = sk.hip;
    ctx.translate(hx, hy);
    if (bs.spineRot) ctx.rotate(bs.spineRot);
    if (bs.breathScaleY !== 1.0) ctx.scale(1, bs.breathScaleY);
    ctx.translate(-hx, -hy);
  }

  function applyNeck(ctx, sk, bs) {
    applySpine(ctx, sk, bs);
    const [nx, ny] = sk.neckBase;
    ctx.translate(nx, ny);
    if (bs.neckRot) ctx.rotate(bs.neckRot);
    ctx.translate(-nx, -ny);
  }

  function applyHead(ctx, sk, bs) {
    applyNeck(ctx, sk, bs);
    const [tx, ty] = sk.neckTop;
    ctx.translate(tx, ty + bs.headPitchY);
    if (bs.headRot) ctx.rotate(bs.headRot);
    ctx.translate(-tx, -ty);
  }

  /** 2D 座標點套用單一步驟變換（供即時動畫骨架線精準計算世界座標） */
  function xformPt(pt, pivot, rot, tx = 0, ty = 0, sx = 1, sy = 1) {
    let x = (pt[0] - pivot[0]) * sx;
    let y = (pt[1] - pivot[1]) * sy;
    if (rot) {
      const c = Math.cos(rot), s = Math.sin(rot);
      const rx = x * c - y * s;
      const ry = x * s + y * c;
      x = rx; y = ry;
    }
    return [x + pivot[0] + tx, y + pivot[1] + ty];
  }

  function evalWorldSkeleton(sk, bs) {
    const toHip = (pt) => xformPt(pt, sk.hip, bs.hipRot, bs.hipShiftX, bs.bodyBounceY, bs.bodyScale * bs.torsoScaleX, bs.bodyScale);
    const toSpine = (pt) => toHip(xformPt(pt, sk.hip, bs.spineRot, 0, 0, 1, bs.breathScaleY));
    const toNeck = (pt) => toSpine(xformPt(pt, sk.neckBase, bs.neckRot));
    const toHead = (pt) => toNeck(xformPt(pt, sk.neckTop, bs.headRot, 0, bs.headPitchY));
    const toArmL = (pt, useElbow) => {
      let q = useElbow ? xformPt(pt, sk.elbowL, bs.armElbowL) : pt;
      q = xformPt(q, sk.shoulderL, bs.armUpperL);
      return toSpine(q);
    };
    const toArmR = (pt, useElbow) => {
      let q = useElbow ? xformPt(pt, sk.elbowR, bs.armElbowR) : pt;
      q = xformPt(q, sk.shoulderR, bs.armUpperR);
      return toSpine(q);
    };
    return {
      hip: toHip(sk.hip),
      spine: toSpine(sk.spine),
      chest: toSpine(sk.chest),
      neckBase: toNeck(sk.neckBase),
      neckTop: toHead(sk.neckTop),
      headTop: toHead(sk.headTop),
      shoulderL: toArmL(sk.shoulderL, false),
      elbowL: toArmL(sk.elbowL, false),
      wristL: toArmL(sk.wristL, true),
      shoulderR: toArmR(sk.shoulderR, false),
      elbowR: toArmR(sk.elbowR, false),
      wristR: toArmR(sk.wristR, true),
    };
  }

  /**
   * 三關節球窩手臂渲染器（肩 Shoulder → 肘 Elbow → 腕 Wrist → 手掌）
   * 支援高達 145° 大角度舉手、揮手、指圖與托腮思考，採圓弧球窩遮罩銜接關節，絕不斷手或百葉窗裂開！
   * partMode: 'both'（垂放完整繪製） | 'upper'（僅上臂，畫於衣身後） | 'lower'（前臂＋手掌，舉手時畫於衣身與長髮前）
   */
  function drawArticulatedArm(ctx, dr, lyr, shoulder, elbow, wrist, upperAngle, elbowAngle, wristAngle, partMode = 'both') {
    const sw = dr.naturalWidth || dr.width;
    const sh = dr.naturalHeight || dr.height;
    if (!sw || !sh) return;

    const sx = shoulder[0], sy = shoulder[1];
    const ex = elbow[0], ey = elbow[1];
    const wx = wrist[0], wy = wrist[1];
    const er = (lyr.elbowRadius || lyr.w * 0.34) * 0.96;
    const wr = (lyr.wristRadius || lyr.w * 0.24) * 0.92;
    const xL = lyr.x - 24;
    const xR = lyr.x + lyr.w + 24;
    const yTop = lyr.y - 24;
    const yBot = lyr.y + lyr.h + 24;

    // Transform into Upper Arm space (anchored at Shoulder ball-joint)
    ctx.translate(sx, sy);
    ctx.rotate(upperAngle);
    ctx.translate(-sx, -sy);

    // Fast path when arm is nearly straight & drawing both parts together
    if (partMode === 'both' && Math.abs(elbowAngle) < 0.005 && Math.abs(wristAngle) < 0.005) {
      ctx.drawImage(dr, lyr.x, lyr.y, lyr.w, lyr.h);
      return;
    }

    // 1. Upper Arm (Shoulder -> Elbow with circular elbow ball-cap at bottom)
    if (partMode === 'both' || partMode === 'upper') {
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(xL, yTop);
      ctx.lineTo(xR, yTop);
      ctx.lineTo(xR, ey);
      ctx.lineTo(ex + er, ey);
      ctx.arc(ex, ey, er, 0, Math.PI, false);
      ctx.lineTo(xL, ey);
      ctx.closePath();
      ctx.clip();
      ctx.drawImage(dr, lyr.x, lyr.y, lyr.w, lyr.h);
      ctx.restore();
    }

    // 2. Forearm + Hand (rotated around Elbow ball-joint; Hand further rotated around Wrist)
    if (partMode === 'both' || partMode === 'lower') {
      ctx.save();
      ctx.translate(ex, ey);
      ctx.rotate(elbowAngle);
      ctx.translate(-ex, -ey);

      if (Math.abs(wristAngle) < 0.008) {
        // Forearm + Hand unified under Elbow top ball-cap
        ctx.beginPath();
        ctx.moveTo(ex - er, ey);
        ctx.arc(ex, ey, er, Math.PI, 0, false);
        ctx.lineTo(xR, ey);
        ctx.lineTo(xR, yBot);
        ctx.lineTo(xL, yBot);
        ctx.lineTo(xL, ey);
        ctx.closePath();
        ctx.clip();
        ctx.drawImage(dr, lyr.x, lyr.y, lyr.w, lyr.h);
      } else {
        // 2a. Forearm segment (Elbow top ball-cap -> Wrist bottom ball-cap)
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(ex - er, ey);
        ctx.arc(ex, ey, er, Math.PI, 0, false);
        ctx.lineTo(xR, ey);
        ctx.lineTo(xR, wy);
        ctx.lineTo(wx + wr, wy);
        ctx.arc(wx, wy, wr, 0, Math.PI, false);
        ctx.lineTo(xL, wy);
        ctx.lineTo(xL, ey);
        ctx.closePath();
        ctx.clip();
        ctx.drawImage(dr, lyr.x, lyr.y, lyr.w, lyr.h);
        ctx.restore();

        // 2b. Hand segment (rotated smoothly around Wrist ball-joint)
        ctx.save();
        ctx.translate(wx, wy);
        ctx.rotate(wristAngle);
        ctx.translate(-wx, -wy);
        ctx.beginPath();
        ctx.moveTo(wx - wr, wy);
        ctx.arc(wx, wy, wr, Math.PI, 0, false);
        ctx.lineTo(xR, wy);
        ctx.lineTo(xR, yBot);
        ctx.lineTo(xL, yBot);
        ctx.lineTo(xL, wy);
        ctx.closePath();
        ctx.clip();
        ctx.drawImage(dr, lyr.x, lyr.y, lyr.w, lyr.h);
        ctx.restore();
      }
      ctx.restore();
    }
  }

  // Reusable offscreen buffer so 2D chest mesh warp ALWAYS renders at alpha=1.0 internally (ZERO grid squares during alpha crossfades!)
  let _chestBuf = null;
  let _chestCtx = null;

  /**
   * 胸位置上下柔順 2D 網格變形（採離屏 alpha=1.0 緩衝繪製，杜絕漸變過渡出現方格；鎖死領口、肩線、手臂與腰部）
   */
  function drawTorsoWithChestBounce(ctx, drawable, x, y, w, h, sk, chestShiftPx, bodyRect = null) {
    const sw = drawable.naturalWidth || drawable.width;
    const sh = drawable.naturalHeight || drawable.height;
    if (!sw || !sh) return;
    if (Math.abs(chestShiftPx) < 0.35) {
      ctx.drawImage(drawable, x, y, w, h);
      return;
    }

    // Restrict horizontal chest warp strictly to base torso width (never warp outstretched arms on torso-pose layers!)
    const bx = bodyRect ? bodyRect.x : x;
    const by = bodyRect ? bodyRect.y : y;
    const bw = bodyRect ? bodyRect.w : w;
    const bh = bodyRect ? bodyRect.h : h;

    const neckBaseY = (sk && sk.neckBase) ? sk.neckBase[1] : (by + bh * 0.14);
    const spineY = (sk && sk.spine) ? sk.spine[1] : (by + bh * 0.56);
    const yTop = clamp(Math.max(by + bh * 0.12, neckBaseY + 18), y + 8, y + h - 48);
    const yBot = clamp(Math.min(by + bh * 0.68, spineY + 60), yTop + 40, y + h - 10);
    const x0 = clamp(bx + bw * 0.10, x + 2, x + w - 24);
    const x1 = clamp(bx + bw * 0.90, x0 + 20, x + w - 2);

    // Ensure reusable offscreen buffer fits this layer at fixed >=1024x1024 (and ALWAYS clear full buffer for bit-identical determinism!)
    const bwPx = Math.ceil(w);
    const bhPx = Math.ceil(h);
    if (typeof document !== 'undefined') {
      if (!_chestBuf) {
        _chestBuf = document.createElement('canvas');
        _chestBuf.width = Math.max(1024, bwPx);
        _chestBuf.height = Math.max(1024, bhPx);
        _chestCtx = _chestBuf.getContext('2d');
      }
      if (_chestBuf.width < bwPx || _chestBuf.height < bhPx) {
        _chestBuf.width = Math.max(_chestBuf.width, bwPx);
        _chestBuf.height = Math.max(_chestBuf.height, bhPx);
      }
    }

    const useOffscreen = !!_chestCtx;
    const g = useOffscreen ? _chestCtx : ctx;
    const ox = useOffscreen ? 0 : x;
    const oy = useOffscreen ? 0 : y;
    if (useOffscreen) {
      g.clearRect(0, 0, _chestBuf.width, _chestBuf.height);
      g.globalAlpha = 1.0;
    }

    const sx0 = ((x0 - x) / w) * sw;
    const sx1 = ((x1 - x) / w) * sw;
    const syTop = ((yTop - y) / h) * sh;
    const syBot = ((yBot - y) / h) * sh;

    // 1. Draw rigid surrounding bands (collar, shoulders, arms, waist hem) at 100% alpha
    g.drawImage(drawable, 0, 0, sw, syTop + 1, ox, oy, w, (yTop - y) + 1);
    g.drawImage(drawable, 0, syBot - 1, sw, sh - syBot + 1, ox, oy + (yBot - y) - 1, w, (y + h - yBot) + 1);
    g.drawImage(drawable, 0, syTop, sx0 + 1, syBot - syTop, ox, oy + (yTop - y), (x0 - x) + 1, yBot - yTop);
    g.drawImage(drawable, sx1 - 1, syTop, sw - sx1 + 1, syBot - syTop, ox + (x1 - x) - 1, oy + (yTop - y), (x + w - x1) + 1, yBot - yTop);

    // 2. Smooth 28x20 bilinear vertical mesh warp inside chest zone at alpha=1.0 (zero grid seams!)
    const nCols = 28;
    const nRows = 20;
    const zoneW = x1 - x0;
    const zoneH = yBot - yTop;
    const srcZoneW = sx1 - sx0;
    const srcZoneH = syBot - syTop;

    for (let c = 0; c < nCols; c++) {
      const uMid = (c + 0.5) / nCols;
      const wx = Math.pow(Math.sin(Math.PI * uMid), 1.15);
      const colShift = chestShiftPx * wx;
      const cSx = sx0 + (c / nCols) * srcZoneW;
      const cSw = srcZoneW / nCols;
      const cDx = ox + (x0 - x) + (c / nCols) * zoneW;
      const cDw = zoneW / nCols;

      for (let r = 0; r < nRows; r++) {
        const v0 = r / nRows;
        const v1 = (r + 1) / nRows;
        const wy0 = Math.pow(Math.sin(Math.PI * v0), 1.35);
        const wy1 = Math.pow(Math.sin(Math.PI * v1), 1.35);
        const dY0 = oy + (yTop - y) + v0 * zoneH + colShift * wy0;
        const dY1 = oy + (yTop - y) + v1 * zoneH + colShift * wy1;
        const cellH = Math.max(0.5, dY1 - dY0);
        const cSy = syTop + v0 * srcZoneH;
        const cSh = srcZoneH / nRows;
        g.drawImage(drawable, cSx, cSy, cSw + 0.5, cSh + 0.5, cDx, dY0, cDw + 0.6, cellH + 0.6);
      }
    }

    if (useOffscreen) {
      ctx.drawImage(_chestBuf, 0, 0, bwPx, bhPx, x, y, w, h);
    }
  }

  /**
   * 頭皮鎖定式髮絲彎曲（上半部 pinRatio 完全鎖死於頭骨不漂移，僅下垂髮尾柔順微擺）
   */
  function drawHairStripBend(ctx, drawable, x, y, w, h, swayX, swayY, pinRatio = 0.45, slices = 8) {
    const sw = drawable.naturalWidth || drawable.width;
    const sh = drawable.naturalHeight || drawable.height;
    if (!sw || !sh) return;
    if (Math.abs(swayX) < 0.3 && Math.abs(swayY) < 0.3) {
      ctx.drawImage(drawable, x, y, w, h);
      return;
    }
    const n = Math.max(3, slices);
    const srcSliceH = sh / n;
    const dstSliceH = h / n;
    for (let i = 0; i < n; i++) {
      const u = (i + 0.5) / n;
      const t = clamp((u - pinRatio) / Math.max(0.05, 1 - pinRatio), 0, 1);
      const bend = t * t;
      ctx.drawImage(
        drawable,
        0, i * srcSliceH, sw, srcSliceH,
        x + swayX * bend, y + i * dstSliceH + swayY * bend, w, dstSliceH + 1.4
      );
    }
  }

  // ---- Built-in Demo Rig & Preset Loaders ----

  function createDemoRig(theme = {}) {
    const W = 640, H = 720;
    const accent = theme.accent || '#5b8cff';
    const accent2 = theme.accent2 || '#3ee6d0';
    const hairMain = theme.dark === false ? '#2c3244' : '#252d46';
    const hairDark = theme.dark === false ? '#1d2230' : '#181e30';
    const jacket = theme.dark === false ? '#344156' : '#222b3e';
    const shirt = theme.dark === false ? '#fbf8f2' : '#eef2fa';
    const skin = '#fae0cc';
    const skinShade = '#e8bca0';

    const layers = [];
    let order = 0;
    function addLayer(id, role, side, group, z, physics, drawFn) {
      const c = document.createElement('canvas');
      c.width = W; c.height = H;
      const g = c.getContext('2d');
      drawFn(g, W, H);
      const img = g.getImageData(0, 0, W, H).data;
      let minX = W, minY = H, maxX = -1, maxY = -1;
      for (let py = 0; py < H; py += 2) {
        for (let px = 0; px < W; px += 2) {
          if (img[(py * W + px) * 4 + 3] > 6) {
            if (px < minX) minX = px; if (px > maxX) maxX = px;
            if (py < minY) minY = py; if (py > maxY) maxY = py;
          }
        }
      }
      if (maxX < 0) return;
      minX = Math.max(0, minX - 4); minY = Math.max(0, minY - 4);
      maxX = Math.min(W, maxX + 5); maxY = Math.min(H, maxY + 5);
      const cw = maxX - minX, ch = maxY - minY;
      const crop = document.createElement('canvas');
      crop.width = cw; crop.height = ch;
      crop.getContext('2d').drawImage(c, minX, minY, cw, ch, 0, 0, cw, ch);
      order += 1;
      layers.push({ id, name: id, role, side, group, z, physics, order, x: minX, y: minY, w: cw, h: ch, pivot: [minX + cw * 0.5, minY + ch * 0.5], drawable: crop });
    }

    addLayer('01_back_hair', 'back_hair', 'center', 'head', 0.24, 0.65, (g) => {
      const grad = g.createLinearGradient(320, 96, 320, 560);
      grad.addColorStop(0, hairMain); grad.addColorStop(1, hairDark);
      g.fillStyle = grad;
      g.beginPath(); g.moveTo(186, 178); g.quadraticCurveTo(320, 62, 454, 178); g.quadraticCurveTo(498, 355, 470, 520); g.quadraticCurveTo(395, 558, 320, 540); g.quadraticCurveTo(245, 558, 170, 520); g.quadraticCurveTo(142, 355, 186, 178); g.closePath(); g.fill();
    });
    addLayer('02_body', 'body', 'center', 'body', 0.02, 0.0, (g) => {
      g.fillStyle = jacket;
      g.beginPath(); g.moveTo(118, 720); g.quadraticCurveTo(132, 495, 232, 466); g.lineTo(408, 466); g.quadraticCurveTo(508, 495, 522, 720); g.closePath(); g.fill();
      g.fillStyle = shirt;
      g.beginPath(); g.moveTo(260, 468); g.lineTo(320, 618); g.lineTo(380, 468); g.closePath(); g.fill();
    });
    addLayer('03_neckwear', 'neckwear', 'center', 'body', 0.06, 0.25, (g) => {
      g.fillStyle = accent; g.beginPath(); g.moveTo(306, 496); g.lineTo(334, 496); g.lineTo(344, 606); g.lineTo(320, 634); g.lineTo(296, 606); g.closePath(); g.fill();
      g.fillStyle = accent2; g.beginPath(); g.roundRect(304, 488, 32, 20, 6); g.fill();
    });
    addLayer('04_neck', 'neck', 'center', 'neck', 0.12, 0.0, (g) => {
      g.fillStyle = skin; g.beginPath(); g.roundRect(288, 384, 64, 108, 22); g.fill();
      g.fillStyle = skinShade; g.beginPath(); g.ellipse(320, 412, 32, 16, 0, 0, Math.PI); g.fill();
    });
    addLayer('05_ears', 'ears', 'center', 'head', 0.28, 0.0, (g) => {
      g.fillStyle = skin; g.beginPath(); g.ellipse(208, 294, 18, 28, -0.15, 0, Math.PI * 2); g.fill(); g.beginPath(); g.ellipse(432, 294, 18, 28, 0.15, 0, Math.PI * 2); g.fill();
    });
    addLayer('06_face', 'face', 'center', 'head', 0.32, 0.0, (g) => {
      g.fillStyle = skin; g.beginPath(); g.moveTo(212, 250); g.quadraticCurveTo(212, 152, 320, 152); g.quadraticCurveTo(428, 152, 428, 250); g.quadraticCurveTo(428, 362, 368, 404); g.quadraticCurveTo(320, 428, 272, 404); g.quadraticCurveTo(212, 362, 212, 250); g.closePath(); g.fill();
      g.strokeStyle = 'rgba(130,86,66,0.28)'; g.lineWidth = 2.5; g.stroke();
    });
    addLayer('07_blush', 'blush', 'center', 'head', 0.34, 0.0, (g) => {
      [256, 384].forEach((cx) => { const rg = g.createRadialGradient(cx, 324, 2, cx, 324, 28); rg.addColorStop(0, 'rgba(244,122,126,0.34)'); rg.addColorStop(1, 'rgba(244,122,126,0)'); g.fillStyle = rg; g.beginPath(); g.ellipse(cx, 324, 28, 16, 0, 0, Math.PI * 2); g.fill(); });
    });
    [{ side: 'left', cx: 268, cy: 282 }, { side: 'right', cx: 372, cy: 282 }].forEach((es) => {
      addLayer(`08_eyewhite_${es.side}`, 'eyewhite', es.side, 'eye', 0.36, 0.0, (g) => { g.fillStyle = '#ffffff'; g.beginPath(); g.ellipse(es.cx, es.cy, 27, 22, 0, 0, Math.PI * 2); g.fill(); });
      addLayer(`09_irides_${es.side}`, 'irides', es.side, 'eye', 0.36, 0.0, (g) => {
        const ig = g.createLinearGradient(es.cx, es.cy - 18, es.cx, es.cy + 18); ig.addColorStop(0, hairDark); ig.addColorStop(0.55, accent); ig.addColorStop(1, accent2);
        g.fillStyle = ig; g.beginPath(); g.ellipse(es.cx, es.cy + 1, 15, 18, 0, 0, Math.PI * 2); g.fill();
        g.fillStyle = '#121521'; g.beginPath(); g.ellipse(es.cx, es.cy + 2, 7.5, 9, 0, 0, Math.PI * 2); g.fill();
        g.fillStyle = '#ffffff'; g.beginPath(); g.arc(es.cx - 5, es.cy - 6, 4.5, 0, Math.PI * 2); g.fill();
      });
      addLayer(`10_eyelash_${es.side}`, 'eyelash', es.side, 'eye', 0.36, 0.0, (g) => { g.strokeStyle = '#191d2b'; g.lineWidth = 6; g.lineCap = 'round'; g.beginPath(); g.moveTo(es.cx - 28, es.cy - 4); g.quadraticCurveTo(es.cx, es.cy - 28, es.cx + 28, es.cy - 4); g.stroke(); });
      addLayer(`11_eyebrow_${es.side}`, 'eyebrow', es.side, 'brow', 0.37, 0.0, (g) => { g.strokeStyle = hairMain; g.lineWidth = 5; g.lineCap = 'round'; const d = es.side === 'left' ? -1 : 1; g.beginPath(); g.moveTo(es.cx - 22, es.cy - 34 + d * 2); g.quadraticCurveTo(es.cx, es.cy - 42, es.cx + 22, es.cy - 34 - d * 2); g.stroke(); });
    });
    addLayer('12_nose', 'nose', 'center', 'head', 0.37, 0.0, (g) => { g.strokeStyle = 'rgba(145,96,74,0.55)'; g.lineWidth = 2.5; g.lineCap = 'round'; g.beginPath(); g.moveTo(321, 305); g.lineTo(317, 322); g.lineTo(323, 325); g.stroke(); });
    addLayer('13_mouth', 'mouth', 'center', 'mouth', 0.36, 0.0, (g) => { g.fillStyle = '#8b2f3f'; g.beginPath(); g.moveTo(298, 352); g.quadraticCurveTo(320, 346, 342, 352); g.quadraticCurveTo(338, 378, 320, 378); g.quadraticCurveTo(302, 378, 298, 352); g.closePath(); g.fill(); g.fillStyle = '#fff9f5'; g.fillRect(305, 351, 30, 6); });
    addLayer('14_front_hair', 'front_hair', 'center', 'head', 0.38, 0.35, (g) => { g.fillStyle = hairMain; g.beginPath(); g.moveTo(192, 230); g.quadraticCurveTo(205, 102, 320, 98); g.quadraticCurveTo(435, 102, 448, 230); g.quadraticCurveTo(416, 208, 398, 252); g.quadraticCurveTo(376, 196, 344, 258); g.quadraticCurveTo(318, 198, 286, 256); g.quadraticCurveTo(256, 202, 232, 248); g.quadraticCurveTo(212, 210, 192, 230); g.closePath(); g.fill(); });

    return {
      version: '6.6.0', id: 'demo', name: '內建 16 層示意角色', sourceType: 'demo-procedural',
      width: W, height: H, hasRealEyeClose: false, hasRealMouthOpen: false,
      anchors: { headCenter: [320, 285], neckPivot: [320, 412], faceRect: [212, 152, 216, 268], eyeLeft: [268, 282], eyeRight: [372, 282], mouthCenter: [320, 360] },
      skeleton: { hip: [320, 700], spine: [320, 600], chest: [320, 515], neckBase: [320, 472], neckTop: [320, 412], headTop: [320, 152], shoulderL: [200, 515], elbowL: [165, 620], wristL: [155, 705], shoulderR: [440, 515], elbowR: [475, 620], wristR: [485, 705] },
      layerCount: layers.length, layers,
    };
  }

  function preloadRigImages(rig, baseDir) {
    const cleanBase = baseDir.endsWith('/') ? baseDir : baseDir + '/';
    const allItems = [...(rig.layers || []), ...(rig.poseLayers || [])];
    return Promise.all(allItems.map((lyr) => {
      if (lyr.drawable) return Promise.resolve();
      return new Promise((res, rej) => {
        const img = new Image();
        img.onload = () => { lyr.drawable = img; res(); };
        img.onerror = () => rej(new Error(`無法載入圖層圖片: ${cleanBase + lyr.file}`));
        img.src = cleanBase + lyr.file;
      });
    })).then(() => rig);
  }

  function findPoseLayer(rig, poseSpec, side, placement = 'arm') {
    if (!poseSpec || !Array.isArray(rig.poseLayers) || rig.poseLayers.length === 0) return null;
    const keys = String(poseSpec).split('|').map((s) => s.trim()).filter(Boolean);
    for (const k of keys) {
      const hit = rig.poseLayers.find((pl) => pl.pose === k && pl.side === side && (pl.placement || 'arm') === placement && pl.drawable);
      if (hit) return hit;
    }
    return null;
  }

  function loadPreset(id, avatarsBaseUrl = '../avatars') {
    const base = avatarsBaseUrl.replace(/\/$/, '');
    const rigDir = `${base}/${id}`;
    const existing = root.AVATAR_PRESETS && root.AVATAR_PRESETS[id];
    if (existing) return preloadRigImages(existing, rigDir);
    return new Promise((resolve, reject) => {
      const sc = document.createElement('script');
      sc.src = `${rigDir}/rig.js`;
      sc.onload = () => {
        const rig = root.AVATAR_PRESETS && root.AVATAR_PRESETS[id];
        if (!rig) return reject(new Error(`載入 ${rigDir}/rig.js 後找不到預設角色 ${id}`));
        preloadRigImages(rig, rigDir).then(resolve, reject);
      };
      sc.onerror = () => reject(new Error(`無法載入預設角色腳本 ${rigDir}/rig.js`));
      document.head.appendChild(sc);
    });
  }

  async function loadRigFromUrl(rigJsonUrl) {
    const resp = await fetch(rigJsonUrl);
    if (!resp.ok) throw new Error(`無法載入 rig.json (${resp.status})`);
    const rig = await resp.json();
    const baseDir = rigJsonUrl.slice(0, rigJsonUrl.lastIndexOf('/') + 1);
    return preloadRigImages(rig, baseDir);
  }

  // ---- Main Deterministic FK Renderer ----

  function render(ctx, rig, params = {}, opts = {}) {
    if (!rig || !Array.isArray(rig.layers)) return;
    const p = { ...DEFAULT_PARAMS, ...params };
    const W = rig.width || 640;
    const H = rig.height || 720;
    const dstX = opts.x ?? 0;
    const dstY = opts.y ?? 0;
    const dstW = opts.w ?? W;
    const dstH = opts.h ?? H;
    const scale = Math.min(dstW / W, dstH / H);
    // 大腿以上半身角色預設向下位移出血（4.5% 高度），避免動作上下起伏或縮放時底部露白
    const bottomBleed = opts.bottomBleed ?? Math.round(H * 0.045);
    const offX = dstX + (dstW - W * scale) * 0.5;
    const offY = dstY + (dstH - H * scale) * 0.5 + bottomBleed * scale;

    const anc = rig.anchors || {};
    const sk = getSkeleton(rig);
    const bs = computeBoneState(rig, p);
    const headC = anc.headCenter || [W * 0.5, H * 0.20];
    const faceZ = 0.32;
    const parallaxX = (opts.parallaxX ?? 14) * bs.scaleRatio;
    const parallaxY = (opts.parallaxY ?? 10) * bs.scaleRatio;

    const expr = p.expression || 'neutral';
    const hasRealEyeClose = !!rig.hasRealEyeClose;
    const hasRealMouthOpen = !!rig.hasRealMouthOpen;
    const smileCurve = expr === 'happy' ? 1.0 : (expr === 'wink' ? 0.6 : 0);

    const sortedLayers = rig.layers.slice().sort((a, b) => (a.order || 0) - (b.order || 0));
    const raisedForearms = [];
    const poseFrontOverlays = [];

    // Compute chest vertical bounce pixel shift: female defaults to 1.0 (max ±16px @ 1024px), male to 0.22 (subtle ±3.5px)
    const chestGain = (typeof p.chestPhysics === 'number') ? clamp(p.chestPhysics, 0, 1) : getDefaultChestPhysics(rig);
    const chestShiftPx = clamp(p.chestY || 0, -1, 1) * chestGain * 10.5 * bs.scaleRatio;

    // Check if active action uses a full Upper-Body Torso+Arms Pose Swap (e.g. cross-arms, think, thumbs-up, warning, cheer)
    const torsoBlend = clamp(p.poseTorsoBlend || 0, 0, 1);
    const activeTorsoPose = torsoBlend > 0.005 ? findPoseLayer(rig, p.poseTorso || p.action, 'center', 'torso') : null;
    const activeOverHeadPose = activeTorsoPose ? findPoseLayer(rig, p.poseTorso || p.action, 'center', 'over_head') : null;
    const baseBodyLayer = sortedLayers.find((l) => l.role === 'body') || null;
    const baseBodyRect = baseBodyLayer ? { x: baseBodyLayer.x, y: baseBodyLayer.y, w: baseBodyLayer.w, h: baseBodyLayer.h } : null;
    let torsoPoseDrawn = false;
    let overHeadDrawn = false;

    ctx.save();
    ctx.translate(offX, offY);
    ctx.scale(scale, scale);

    for (const lyr of sortedLayers) {
      const dr = lyr.drawable;
      if (!dr) continue;

      const role = lyr.role || 'body';
      const side = lyr.side || 'center';
      const group = lyr.group || 'body';
      const z = lyr.z ?? 0;
      const phys = lyr.physics ?? 0;

      ctx.save();

      // 1. Hips / Bottomwear (Child of Root Hip Bone)
      if (group === 'hips' || role === 'bottomwear') {
        applyHip(ctx, sk, bs);
        ctx.drawImage(dr, lyr.x, lyr.y, lyr.w, lyr.h);
        ctx.restore();
        continue;
      }

      // 2. Arms / Sleeves (Children of Spine Bone -> Live2D Pose Swap 差分腕 OR 3-Joint Subtle Motion!)
      if (group === 'arm' || role === 'sleeves') {
        if (activeTorsoPose) {
          if (torsoBlend >= 0.995) { ctx.restore(); continue; }
          ctx.globalAlpha = 1 - torsoBlend;
        }
        applySpine(ctx, sk, bs);
        const isL = side === 'left';
        const shoulder = isL ? sk.shoulderL : sk.shoulderR;
        const elbow = isL ? sk.elbowL : sk.elbowR;
        const wrist = isL ? sk.wristL : sk.wristR;
        const upAng = isL ? bs.armUpperL : bs.armUpperR;
        const elAng = isL ? bs.armElbowL : bs.armElbowR;
        const wrAng = isL ? bs.armWristL : bs.armWristR;

        const poseSpec = isL ? p.poseArmL : p.poseArmR;
        const poseBlend = activeTorsoPose ? 0 : clamp(isL ? (p.poseBlendL || 0) : (p.poseBlendR || 0), 0, 1);
        const poseSwing = isL ? (p.poseSwingL || 0) : (p.poseSwingR || 0);
        const poseArm = poseBlend > 0.005 ? findPoseLayer(rig, poseSpec, side, 'arm') : null;

        if (poseArm) {
          if (poseBlend < 0.995) {
            ctx.save();
            ctx.globalAlpha = 1 - poseBlend;
            const dropIn = poseBlend * (isL ? 0.08 : -0.08);
            drawArticulatedArm(ctx, dr, lyr, shoulder, elbow, wrist, upAng + dropIn, elAng, wrAng, 'both');
            ctx.restore();
          }
          const pv = poseArm.pivot || shoulder;
          const liftIn = (1 - poseBlend) * (isL ? -0.10 : 0.10);
          ctx.save();
          ctx.globalAlpha = poseBlend;
          ctx.translate(pv[0], pv[1]);
          ctx.rotate(liftIn + poseSwing);
          ctx.translate(-pv[0], -pv[1]);
          ctx.drawImage(poseArm.drawable, poseArm.x, poseArm.y, poseArm.w, poseArm.h);
          ctx.restore();

          const poseFront = findPoseLayer(rig, poseSpec, side, 'front');
          if (poseFront) {
            poseFrontOverlays.push({ layer: poseFront, blend: poseBlend, rot: liftIn + poseSwing, pivot: pv });
          }
          ctx.restore();
          continue;
        }

        const isRaised = Math.abs(upAng) > 0.22 || Math.abs(elAng) > 0.28;
        if (isRaised) {
          drawArticulatedArm(ctx, dr, lyr, shoulder, elbow, wrist, upAng, elAng, wrAng, 'upper');
          raisedForearms.push({ dr, lyr, shoulder, elbow, wrist, upAng, elAng, wrAng });
        } else {
          drawArticulatedArm(ctx, dr, lyr, shoulder, elbow, wrist, upAng, elAng, wrAng, 'both');
        }
        ctx.restore();
        continue;
      }

      // 3. Upper Body / Torso / Neckwear (Child of Spine Bone + Smooth Zero-Grid Chest Vertical Bounce!)
      if (group === 'body') {
        applySpine(ctx, sk, bs);
        if (activeTorsoPose && role === 'body') {
          // Keep base torso 100% opaque underneath during crossfade so dark trousers / back_hair NEVER bleed through at blend=0.5!
          if (torsoBlend < 0.995) {
            ctx.save();
            ctx.globalAlpha = 1.0;
            drawTorsoWithChestBounce(ctx, dr, lyr.x, lyr.y, lyr.w, lyr.h, sk, chestShiftPx, baseBodyRect);
            ctx.restore();
          }
          if (!torsoPoseDrawn) {
            ctx.save();
            ctx.globalAlpha = torsoBlend;
            drawTorsoWithChestBounce(ctx, activeTorsoPose.drawable, activeTorsoPose.x, activeTorsoPose.y, activeTorsoPose.w, activeTorsoPose.h, sk, chestShiftPx * 0.72, baseBodyRect);
            ctx.restore();
            torsoPoseDrawn = true;
          }
          ctx.restore();
          continue;
        }
        if (phys >= 0.25) {
          drawHairStripBend(ctx, dr, lyr.x, lyr.y, lyr.w, lyr.h, p.hairPhysicsX * 6 * phys * bs.scaleRatio, p.hairPhysicsY * 3 * phys * bs.scaleRatio, 0.35, 5);
        } else if (role === 'body') {
          drawTorsoWithChestBounce(ctx, dr, lyr.x, lyr.y, lyr.w, lyr.h, sk, chestShiftPx, baseBodyRect);
        } else {
          ctx.drawImage(dr, lyr.x, lyr.y, lyr.w, lyr.h);
        }
        ctx.restore();
        continue;
      }

      // 4. Neck (Child of Spine Bone, rotates subtly at NeckBase!)
      if (group === 'neck') {
        applyNeck(ctx, sk, bs);
        ctx.drawImage(dr, lyr.x, lyr.y, lyr.w, lyr.h);
        ctx.restore();
        continue;
      }

      // 5. Head & All Facial Features (Children of Head → Neck → Spine → Hip!)
      // Before drawing mouth/eyes, insert chin-resting hand ('over_head', e.g. think pose) cleanly ABOVE face/neck & BELOW mouth!
      if (activeOverHeadPose && !overHeadDrawn && (group === 'mouth' || group === 'eye' || role === 'front_hair')) {
        ctx.save();
        applySpine(ctx, sk, bs);
        ctx.globalAlpha = torsoBlend;
        ctx.drawImage(activeOverHeadPose.drawable, activeOverHeadPose.x, activeOverHeadPose.y, activeOverHeadPose.w, activeOverHeadPose.h);
        ctx.restore();
        overHeadDrawn = true;
      }
      applyHead(ctx, sk, bs);

      // Cohesive subtle Z parallax: all eye layers share exact z=0.36; mouth & mouth_open share exact z=0.36!
      const dz = clamp(z - faceZ, -0.08, 0.08);
      const px = dz * p.headYaw * parallaxX + p.headYaw * 3.0 * bs.scaleRatio;
      const py = dz * p.headPitch * parallaxY + p.headPitch * 2.2 * bs.scaleRatio;
      const perspX = 1 - Math.abs(p.headYaw) * 0.032;

      ctx.translate(headC[0] + px, headC[1] + py);
      ctx.scale(perspX, 1);
      ctx.translate(-headC[0], -headC[1]);

      // --- Eyes ---
      if (group === 'eye') {
        const blink = clamp(side === 'right' ? p.eyeBlinkR : p.eyeBlinkL, 0, 1);
        const ec = side === 'right' ? (anc.eyeRight || lyr.pivot) : (anc.eyeLeft || lyr.pivot);

        if (role === 'eye_close') {
          const closeAlpha = smoothstep(0.28, 0.72, blink);
          if (closeAlpha > 0.01) {
            ctx.globalAlpha = closeAlpha;
            ctx.drawImage(dr, lyr.x, lyr.y, lyr.w, lyr.h);
          }
          ctx.restore();
          continue;
        }

        if (hasRealEyeClose) {
          const openAlpha = 1 - smoothstep(0.32, 0.72, blink);
          if (openAlpha <= 0.01) { ctx.restore(); continue; }
          ctx.globalAlpha = openAlpha;
          ctx.translate(ec[0], ec[1]);
          ctx.scale(1, lerp(1, 0.68, blink));
          ctx.translate(-ec[0], -ec[1]);
          if (role === 'irides') {
            ctx.drawImage(dr, lyr.x + p.eyeBallX * 3.2 * bs.scaleRatio, lyr.y + p.eyeBallY * 2.0 * bs.scaleRatio, lyr.w, lyr.h);
          } else {
            ctx.drawImage(dr, lyr.x, lyr.y, lyr.w, lyr.h);
          }
          ctx.restore();
          continue;
        }

        // Procedural fallback
        const eyeOpen = clamp(1 - blink, 0.04, 1.12) * (expr === 'surprised' ? 1.12 : 1.0);
        if (blink > 0.78 && (role === 'eyewhite' || role === 'irides')) { ctx.restore(); continue; }
        if (blink > 0.72 && role === 'eyelash') {
          const halfW = Math.max(14, lyr.w * 0.44);
          ctx.strokeStyle = '#191d2b'; ctx.lineWidth = Math.max(3, 4.5 * bs.scaleRatio); ctx.lineCap = 'round';
          ctx.beginPath();
          if (smileCurve > 0.4) { ctx.moveTo(ec[0] - halfW, ec[1] + 4); ctx.quadraticCurveTo(ec[0], ec[1] - 10, ec[0] + halfW, ec[1] + 4); }
          else { ctx.moveTo(ec[0] - halfW, ec[1] - 2); ctx.quadraticCurveTo(ec[0], ec[1] + 8, ec[0] + halfW, ec[1] - 2); }
          ctx.stroke();
          ctx.restore();
          continue;
        }
        ctx.translate(ec[0], ec[1]);
        ctx.scale(1, role === 'eyelash' ? lerp(1, 0.35, blink) : eyeOpen);
        ctx.translate(-ec[0], -ec[1]);
        if (role === 'irides') ctx.drawImage(dr, lyr.x + p.eyeBallX * 4.0 * bs.scaleRatio, lyr.y + p.eyeBallY * 2.5 * bs.scaleRatio, lyr.w, lyr.h);
        else if (role === 'eyelash') ctx.drawImage(dr, lyr.x, lyr.y + blink * 8 * bs.scaleRatio, lyr.w, lyr.h);
        else ctx.drawImage(dr, lyr.x, lyr.y, lyr.w, lyr.h);
        ctx.restore();
        continue;
      }

      // --- Eyebrows ---
      if (group === 'brow') {
        const browShiftY = -p.browY * 5.5 * bs.scaleRatio;
        const browTilt = expr === 'serious' ? (side === 'left' ? 0.12 : -0.12) : (expr === 'thinking' && side === 'right' ? -0.10 : 0);
        ctx.translate(lyr.pivot[0], lyr.pivot[1] + browShiftY);
        ctx.rotate(browTilt);
        ctx.translate(-lyr.pivot[0], -lyr.pivot[1]);
        ctx.drawImage(dr, lyr.x, lyr.y, lyr.w, lyr.h);
        ctx.restore();
        continue;
      }

      // --- Mouth ---
      if (group === 'mouth') {
        const mc = anc.mouthCenter || lyr.pivot;
        const open = clamp(p.mouthOpen, 0, 1);
        const form = clamp(p.mouthForm, -1, 1);

        if (hasRealMouthOpen) {
          if (role === 'mouth_open') {
            const openAlpha = smoothstep(0.06, 0.38, open);
            if (openAlpha > 0.01) {
              const sx = clamp(1.0 + form * 0.10 - open * 0.03, 0.88, 1.14);
              const sy = clamp(0.76 + open * 0.34 + (expr === 'surprised' ? 0.12 : 0), 0.72, 1.18);
              ctx.globalAlpha = openAlpha;
              ctx.translate(mc[0], mc[1]);
              ctx.scale(sx, sy);
              ctx.translate(-mc[0], -mc[1]);
              ctx.drawImage(dr, lyr.x, lyr.y, lyr.w, lyr.h);
            }
          } else {
            const closedAlpha = 1 - smoothstep(0.16, 0.44, open);
            if (closedAlpha > 0.01) {
              ctx.globalAlpha = closedAlpha;
              ctx.drawImage(dr, lyr.x, lyr.y, lyr.w, lyr.h);
            }
          }
          ctx.restore();
          continue;
        }

        if (role === 'mouth_close') { if (open < 0.12) ctx.drawImage(dr, lyr.x, lyr.y, lyr.w, lyr.h); ctx.restore(); continue; }
        if (open < 0.08) {
          const mw = Math.max(16, lyr.w * 0.44);
          const curve = expr === 'happy' || expr === 'wink' ? 7 : (expr === 'serious' ? -3 : 3);
          ctx.strokeStyle = '#6b2532'; ctx.lineWidth = 3; ctx.lineCap = 'round';
          ctx.beginPath(); ctx.moveTo(mc[0] - mw, mc[1] - curve * 0.25); ctx.quadraticCurveTo(mc[0], mc[1] + curve, mc[0] + mw, mc[1] - curve * 0.25); ctx.stroke();
        } else {
          const sx = clamp(1.0 + form * 0.22, 0.72, 1.28);
          const sy = clamp(0.26 + open * 1.02, 0.26, 1.32);
          ctx.translate(mc[0], mc[1]); ctx.scale(sx, sy); ctx.translate(-mc[0], -mc[1]);
          ctx.drawImage(dr, lyr.x, lyr.y, lyr.w, lyr.h);
        }
        ctx.restore();
        continue;
      }

      if (role === 'blush') {
        ctx.globalAlpha = clamp(expr === 'happy' || expr === 'wink' ? 1.0 : 0.85, 0, 1);
        ctx.drawImage(dr, lyr.x, lyr.y, lyr.w, lyr.h);
        ctx.restore();
        continue;
      }

      // --- Hair (scalp locked rigidly at top 50%, ONLY lower hanging tips bend smoothly!) ---
      if (phys >= 0.30) {
        const isLong = lyr.h > (anc.faceRect ? anc.faceRect[3] * 1.15 : 240);
        const pinRatio = role === 'front_hair' ? (isLong ? 0.42 : 0.65) : 0.45;
        const amp = isLong ? 10 : 5;
        const swayX = p.hairPhysicsX * amp * phys * bs.scaleRatio;
        const swayY = p.hairPhysicsY * (amp * 0.35) * phys * bs.scaleRatio;
        drawHairStripBend(ctx, dr, lyr.x, lyr.y, lyr.w, lyr.h, swayX, swayY, pinRatio, 8);
      } else {
        ctx.drawImage(dr, lyr.x, lyr.y, lyr.w, lyr.h);
      }

      ctx.restore();
    }

    // Dynamic Z-Order Foreground Pass: Raised Forearms + Pose Swap front overlays render cleanly IN FRONT of torso & hair!
    for (const rf of raisedForearms) {
      ctx.save();
      applySpine(ctx, sk, bs);
      drawArticulatedArm(ctx, rf.dr, rf.lyr, rf.shoulder, rf.elbow, rf.wrist, rf.upAng, rf.elAng, rf.wrAng, 'lower');
      ctx.restore();
    }
    for (const pf of poseFrontOverlays) {
      ctx.save();
      applySpine(ctx, sk, bs);
      ctx.globalAlpha = pf.blend;
      ctx.translate(pf.pivot[0], pf.pivot[1]);
      ctx.rotate(pf.rot);
      ctx.translate(-pf.pivot[0], -pf.pivot[1]);
      ctx.drawImage(pf.layer.drawable, pf.layer.x, pf.layer.y, pf.layer.w, pf.layer.h);
      ctx.restore();
    }
    // Fallback if rig had no mouth/eye/front_hair trigger for over_head
    if (activeOverHeadPose && !overHeadDrawn && torsoBlend > 0.005) {
      ctx.save();
      applySpine(ctx, sk, bs);
      ctx.globalAlpha = torsoBlend;
      ctx.drawImage(activeOverHeadPose.drawable, activeOverHeadPose.x, activeOverHeadPose.y, activeOverHeadPose.w, activeOverHeadPose.h);
      ctx.restore();
    }

    // Minimal VTuber Emote symbol attached cleanly to Head Bone!
    if (p.emote && opts.showEmotes !== false) {
      ctx.save();
      applyHead(ctx, sk, bs);
      const fx = anc.faceRect ? anc.faceRect[0] + anc.faceRect[2] + 24 * bs.scaleRatio : headC[0] + 95 * bs.scaleRatio;
      const fy = anc.faceRect ? anc.faceRect[1] + 24 * bs.scaleRatio : headC[1] - 50 * bs.scaleRatio;
      ctx.fillStyle = (opts.accentColor || '#b02e22');
      ctx.font = `900 ${Math.round(40 * bs.scaleRatio)}px "Noto Sans TC", sans-serif`;
      ctx.fillText(p.emote, fx, fy);
      ctx.restore();
    }

    if (opts.debugAnchors) {
      drawAnimatedSkeleton(ctx, sk, bs, anc);
    }

    ctx.restore();
  }

  /** 即時動畫骨骼視覺化（以同一組 FK 矩陣畫出移動中的 12 關節全身骨架！） */
  function drawAnimatedSkeleton(ctx, sk, bs, anc) {
    const w = evalWorldSkeleton(sk, bs);
    const bones = [
      [w.hip, w.spine, '#38bdf8'],
      [w.spine, w.chest, '#38bdf8'],
      [w.chest, w.neckBase, '#38bdf8'],
      [w.neckBase, w.neckTop, '#fbbf24'],
      [w.neckTop, w.headTop, '#34d399'],
      [w.chest, w.shoulderL, '#f472b6'],
      [w.shoulderL, w.elbowL, '#f472b6'],
      [w.elbowL, w.wristL, '#fb7185'],
      [w.chest, w.shoulderR, '#a78bfa'],
      [w.shoulderR, w.elbowR, '#a78bfa'],
      [w.elbowR, w.wristR, '#c084fc'],
    ];

    ctx.save();
    ctx.lineCap = 'round';
    for (const [a, b, col] of bones) {
      ctx.strokeStyle = 'rgba(0,0,0,0.45)';
      ctx.lineWidth = 7 * bs.scaleRatio;
      ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();

      ctx.strokeStyle = col;
      ctx.lineWidth = 3.5 * bs.scaleRatio;
      ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
    }

    const joints = [
      ['HIP', w.hip, '#38bdf8'],
      ['SPINE', w.spine, '#38bdf8'],
      ['CHEST', w.chest, '#38bdf8'],
      ['NECK', w.neckTop, '#fbbf24'],
      ['SH_L', w.shoulderL, '#f472b6'],
      ['EL_L', w.elbowL, '#fb7185'],
      ['WR_L', w.wristL, '#fb7185'],
      ['SH_R', w.shoulderR, '#a78bfa'],
      ['EL_R', w.elbowR, '#c084fc'],
      ['WR_R', w.wristR, '#c084fc'],
    ];
    ctx.font = `700 ${Math.round(11 * bs.scaleRatio)}px monospace`;
    for (const [label, pt, col] of joints) {
      ctx.fillStyle = '#0f1218';
      ctx.beginPath(); ctx.arc(pt[0], pt[1], 6.5 * bs.scaleRatio, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = col;
      ctx.beginPath(); ctx.arc(pt[0], pt[1], 4.2 * bs.scaleRatio, 0, Math.PI * 2); ctx.fill();
      ctx.fillText(label, pt[0] + 9 * bs.scaleRatio, pt[1] + 4 * bs.scaleRatio);
    }
    ctx.restore();
  }

  const api = {
    version: '6.7.0',
    EXPRESSIONS,
    ACTIONS,
    DEFAULT_PARAMS,
    evalActionOverlay,
    evalDemoParams,
    sampleTrack,
    getSkeleton,
    getDefaultChestPhysics,
    evalWorldSkeleton,
    createDemoRig,
    loadPreset,
    loadRigFromUrl,
    render,
    drawAnimatedSkeleton,
  };

  root.Avatar25DRig = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
