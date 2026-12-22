/**
 * hzsun.top — Industrial Realism × Geometric Minimalism Robot Core (industrial-robot.js)
 *
 * Pure classic browser JS (NO ES module import/export).
 * Works 100% offline over file:// when loaded after ./vendor/three.min.js.
 * Attaches cleanly to window.IndustrialRobot.
 * Built for Three.js r147 (sRGBEncoding, ACESFilmicToneMapping, PCFSoftShadowMap).
 */
(function (global) {
  'use strict';

  var STORAGE_MODE_KEY = 'hzsun-geo3d-mode';


  // ---------------------------------------------------------------------------
  // 1. Spatial 4-DOF 2-Section PCC Kinematics & Dynamics
  // ---------------------------------------------------------------------------

  var L1 = 0.54;
  var L2 = 0.46;
  var L = L1 + L2; // 1.00
  var MAX_THETA1 = 1.65;
  var MAX_THETA2 = 1.88;
  var MAX_K1 = MAX_THETA1 / L1;
  var MAX_K2 = MAX_THETA2 / L2;

  var TIP_FRAME_S = 0.955;
  var JEWEL_OFFSET_T = 0.036;
  var NEEDLE_OFFSET_T = 0.068;

  var DEG = Math.PI / 180;
  var SEC1_ANGLES = [20 * DEG, 140 * DEG, 260 * DEG];
  var SEC2_ANGLES = [80 * DEG, 200 * DEG, 320 * DEG];
  var TENDON_ANGLES = [20 * DEG, 140 * DEG, 260 * DEG];
  // 6 flange bolts offset 30 deg from the 3 collets/tendon anchors so every bolt clears cleanly
  var PLINTH_BOLT_ANGLES = [50 * DEG, 110 * DEG, 170 * DEG, 230 * DEG, 290 * DEG, 350 * DEG];

  var YOKE_S_SEC1 = [0.095, 0.195, 0.295, 0.395, 0.485];
  var YOKE_S_SEC2 = [0.605, 0.690, 0.775, 0.855, 0.922];

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function smoothstep(t) {
    var c = clamp(t, 0, 1);
    return c * c * (3 - 2 * c);
  }

  function sec1BundleRadius(s) {
    return lerp(0.044, 0.027, clamp(s / L1, 0, 1));
  }

  function sec1RodRadius(s) {
    return lerp(0.0054, 0.0040, clamp(s / L1, 0, 1));
  }

  function sec2BundleRadius(s) {
    var t = clamp((s - L1) / L2, 0, 1);
    var r = lerp(0.0235, 0.0115, t);
    if (s > 0.91) {
      r = lerp(r, 0.0072, smoothstep((s - 0.91) / 0.09));
    }
    return r;
  }

  function sec2RodRadius(s) {
    return lerp(0.0038, 0.0023, clamp((s - L1) / L2, 0, 1));
  }

  function tendonOffsetRadius(s) {
    if (s <= L1) {
      return sec1BundleRadius(s) * 1.29;
    }
    var r2 = sec2BundleRadius(s);
    var bridge = lerp(sec1BundleRadius(L1) * 1.29, r2 * 1.38, smoothstep((s - L1) / 0.06));
    if (s > 0.91) {
      bridge = lerp(bridge, 0.0096, smoothstep((s - 0.91) / 0.09));
    }
    return bridge;
  }

  function clampCurvature(ux, uz, maxK) {
    var k = Math.hypot(ux, uz);
    if (k > maxK && k > 0) {
      var sc = maxK / k;
      return [ux * sc, uz * sc];
    }
    return [ux, uz];
  }

  /**
   * Exact singularity-free circular arc propagation + Bishop parallel transport.
   * Right-handed base frame: N x T = B, T x B = N, B x N = T.
   */
  function propagateArc(p0, T0, N0, B0, ux, uz, ds, out) {
    var k = Math.hypot(ux, uz);
    var theta = k * ds;
    var cosT, sinc, versinc;

    if (theta < 1e-3) {
      var t2 = theta * theta;
      var t4 = t2 * t2;
      sinc = 1 - t2 / 6 + t4 / 120;
      versinc = 0.5 - t2 / 24 + t4 / 720;
      cosT = 1 - t2 * versinc;
    } else {
      cosT = Math.cos(theta);
      sinc = Math.sin(theta) / theta;
      versinc = (1 - cosT) / (theta * theta);
    }

    var dsSinc = ds * sinc;
    var ds2V = ds * ds * versinc;

    var cT = dsSinc;
    var cN = ux * ds2V;
    var cB = uz * ds2V;

    var px = p0[0] + T0[0] * cT + N0[0] * cN + B0[0] * cB;
    var py = p0[1] + T0[1] * cT + N0[1] * cN + B0[1] * cB;
    var pz = p0[2] + T0[2] * cT + N0[2] * cN + B0[2] * cB;

    var tN = ux * dsSinc;
    var tB = uz * dsSinc;
    var Tx = T0[0] * cosT + N0[0] * tN + B0[0] * tB;
    var Ty = T0[1] * cosT + N0[1] * tN + B0[1] * tB;
    var Tz = T0[2] * cosT + N0[2] * tN + B0[2] * tB;

    var nN = 1 - ux * ux * ds2V;
    var nB = -ux * uz * ds2V;
    var nT = -ux * dsSinc;
    var Nx = N0[0] * nN + B0[0] * nB + T0[0] * nT;
    var Ny = N0[1] * nN + B0[1] * nB + T0[1] * nT;
    var Nz = N0[2] * nN + B0[2] * nB + T0[2] * nT;

    var bB = 1 - uz * uz * ds2V;
    var bN = nB;
    var bT = -uz * dsSinc;
    var Bx = B0[0] * bB + N0[0] * bN + T0[0] * bT;
    var By = B0[1] * bB + N0[1] * bN + T0[1] * bT;
    var Bz = B0[2] * bB + N0[2] * bN + T0[2] * bT;

    if (out) {
      out.p[0] = px; out.p[1] = py; out.p[2] = pz;
      out.T[0] = Tx; out.T[1] = Ty; out.T[2] = Tz;
      out.N[0] = Nx; out.N[1] = Ny; out.N[2] = Nz;
      out.B[0] = Bx; out.B[1] = By; out.B[2] = Bz;
      return out;
    }

    return {
      p: [px, py, pz],
      T: [Tx, Ty, Tz],
      N: [Nx, Ny, Nz],
      B: [Bx, By, Bz]
    };
  }

  var BASE_P = [0, 0, 0];
  var BASE_T = [0, 1, 0];
  var BASE_N = [1, 0, 0];
  var BASE_B = [0, 0, 1];

  function createFrameSlot(s) {
    return {
      s: s || 0,
      section: 1,
      p: [0, 0, 0],
      T: [0, 1, 0],
      N: [1, 0, 0],
      B: [0, 0, 1]
    };
  }

  function normalizeOrthonormal(fr) {
    var tl = Math.hypot(fr.T[0], fr.T[1], fr.T[2]) || 1;
    fr.T[0] /= tl; fr.T[1] /= tl; fr.T[2] /= tl;
    var nt = fr.N[0] * fr.T[0] + fr.N[1] * fr.T[1] + fr.N[2] * fr.T[2];
    fr.N[0] -= nt * fr.T[0];
    fr.N[1] -= nt * fr.T[1];
    fr.N[2] -= nt * fr.T[2];
    var nl = Math.hypot(fr.N[0], fr.N[1], fr.N[2]) || 1;
    fr.N[0] /= nl; fr.N[1] /= nl; fr.N[2] /= nl;
    fr.B[0] = fr.N[1] * fr.T[2] - fr.N[2] * fr.T[1];
    fr.B[1] = fr.N[2] * fr.T[0] - fr.N[0] * fr.T[2];
    fr.B[2] = fr.N[0] * fr.T[1] - fr.N[1] * fr.T[0];
  }

  function evalSpatialFrameAt(u1x, u1z, u2x, u2z, s, out) {
    var sc = clamp(s, 0, L);
    if (sc <= L1) {
      var f1 = propagateArc(BASE_P, BASE_T, BASE_N, BASE_B, u1x, u1z, sc, out);
      f1.s = sc;
      f1.section = 1;
      return f1;
    }
    var mid = propagateArc(BASE_P, BASE_T, BASE_N, BASE_B, u1x, u1z, L1);
    var f2 = propagateArc(mid.p, mid.T, mid.N, mid.B, u2x, u2z, sc - L1, out);
    f2.s = sc;
    f2.section = 2;
    return f2;
  }

  var _scratchMid = createFrameSlot(L1);
  var _scratchTip = createFrameSlot(L);
  var _scratchNeedleFrame = createFrameSlot(TIP_FRAME_S);

  function evalSpatialTip(u1x, u1z, u2x, u2z, out) {
    propagateArc(BASE_P, BASE_T, BASE_N, BASE_B, u1x, u1z, L1, _scratchMid);
    propagateArc(_scratchMid.p, _scratchMid.T, _scratchMid.N, _scratchMid.B, u2x, u2z, L2, _scratchTip);
    if (out) {
      out[0] = _scratchTip.p[0];
      out[1] = _scratchTip.p[1];
      out[2] = _scratchTip.p[2];
      return out;
    }
    return [_scratchTip.p[0], _scratchTip.p[1], _scratchTip.p[2]];
  }

  /**
   * World-space optical prism tip, micro-needle apex, and distal tangent vector.
   */
  function evalTipNeedleWorld(u1x, u1z, u2x, u2z, baseX, baseY, baseZ) {
    var bx = Number.isFinite(baseX) ? baseX : 0;
    var by = Number.isFinite(baseY) ? baseY : 0;
    var bz = Number.isFinite(baseZ) ? baseZ : 0;
    propagateArc(BASE_P, BASE_T, BASE_N, BASE_B, u1x, u1z, L1, _scratchMid);
    normalizeOrthonormal(_scratchMid);
    propagateArc(
      _scratchMid.p, _scratchMid.T, _scratchMid.N, _scratchMid.B,
      u2x, u2z, TIP_FRAME_S - L1, _scratchNeedleFrame
    );
    var p = _scratchNeedleFrame.p;
    var T = _scratchNeedleFrame.T;
    return {
      tip: [
        bx + p[0] + T[0] * JEWEL_OFFSET_T,
        by + p[1] + T[1] * JEWEL_OFFSET_T,
        bz + p[2] + T[2] * JEWEL_OFFSET_T
      ],
      needle: [
        bx + p[0] + T[0] * NEEDLE_OFFSET_T,
        by + p[1] + T[1] * NEEDLE_OFFSET_T,
        bz + p[2] + T[2] * NEEDLE_OFFSET_T
      ],
      tangent: [T[0], T[1], T[2]]
    };
  }

  function evalSpatialPCC(u1x, u1z, u2x, u2z, numSamples) {
    var n = Math.max(8, numSamples || 64);
    var n1 = Math.max(4, Math.round(n * L1));
    var n2 = Math.max(4, n - n1);
    var frames = new Array(n1 + n2 + 1);

    for (var i = 0; i <= n1; i++) {
      var s1 = (i / n1) * L1;
      var fr1 = propagateArc(BASE_P, BASE_T, BASE_N, BASE_B, u1x, u1z, s1);
      fr1.s = s1;
      fr1.section = 1;
      frames[i] = fr1;
    }

    var mid = frames[n1];
    normalizeOrthonormal(mid);

    for (var j = 1; j <= n2; j++) {
      var ds2 = (j / n2) * L2;
      var fr2 = propagateArc(mid.p, mid.T, mid.N, mid.B, u2x, u2z, ds2);
      fr2.s = L1 + ds2;
      fr2.section = 2;
      frames[n1 + j] = fr2;
    }

    return frames;
  }

  function solve4x4(A, b, x) {
    var M = [
      [A[0], A[1], A[2], A[3], b[0]],
      [A[4], A[5], A[6], A[7], b[1]],
      [A[8], A[9], A[10], A[11], b[2]],
      [A[12], A[13], A[14], A[15], b[3]]
    ];
    for (var col = 0; col < 4; col++) {
      var piv = col;
      var maxAbs = Math.abs(M[col][col]);
      for (var r = col + 1; r < 4; r++) {
        var av = Math.abs(M[r][col]);
        if (av > maxAbs) { maxAbs = av; piv = r; }
      }
      if (maxAbs < 1e-12) return false;
      if (piv !== col) {
        var tmp = M[col]; M[col] = M[piv]; M[piv] = tmp;
      }
      var diag = M[col][col];
      for (var r2 = col + 1; r2 < 4; r2++) {
        var factor = M[r2][col] / diag;
        for (var c2 = col; c2 < 5; c2++) {
          M[r2][c2] -= factor * M[col][c2];
        }
      }
    }
    for (var i = 3; i >= 0; i--) {
      var sum = M[i][4];
      for (var j = i + 1; j < 4; j++) sum -= M[i][j] * x[j];
      x[i] = sum / M[i][i];
    }
    return true;
  }

  function sanitizeIKTarget(tx, ty, tz) {
    var x = Number.isFinite(tx) ? tx : 0;
    var y = Number.isFinite(ty) ? ty : 0.88;
    var z = Number.isFinite(tz) ? tz : 0;

    if (y < 0.08) {
      var excess = 0.08 - y;
      y = 0.08 - 0.025 * Math.tanh(excess * 3.0);
    }

    var r = Math.hypot(x, y, z);
    if (r > 0.985) {
      var sc = 0.985 / r;
      x *= sc; y *= sc; z *= sc;
    } else if (r < 0.24) {
      if (r < 1e-6) { x = 0; y = 0.24; z = 0; }
      else {
        var scMin = 0.24 / r;
        x *= scMin; y *= scMin; z *= scMin;
      }
    }
    return [x, y, z];
  }

  function solveSpatialIK(tx, ty, tz, seed) {
    var tgt = sanitizeIKTarget(tx, ty, tz);
    var gx = tgt[0], gy = tgt[1], gz = tgt[2];

    var u0, u1, u2, u3;
    if (seed && Number.isFinite(seed[0]) && Number.isFinite(seed[1]) &&
        Number.isFinite(seed[2]) && Number.isFinite(seed[3])) {
      u0 = seed[0]; u1 = seed[1]; u2 = seed[2]; u3 = seed[3];
    } else if (seed && Number.isFinite(seed.u1x)) {
      u0 = seed.u1x; u1 = seed.u1z; u2 = seed.u2x; u3 = seed.u2z;
    } else {
      var lat = Math.hypot(gx, gz);
      var kGuess = clamp(lat * 2.15, 0, 2.2);
      var inv = lat > 1e-5 ? kGuess / lat : 0;
      u0 = gx * inv * 0.78;
      u1 = gz * inv * 0.78;
      u2 = gx * inv * 0.42;
      u3 = gz * inv * 0.42;
    }

    var c1 = clampCurvature(u0, u1, MAX_K1);
    var c2 = clampCurvature(u2, u3, MAX_K2);
    u0 = c1[0]; u1 = c1[1]; u2 = c2[0]; u3 = c2[1];

    var tip = [0, 0, 0];
    var tp = [0, 0, 0];
    var tm = [0, 0, 0];
    var J = new Float64Array(12);
    var JTJ = new Float64Array(16);
    var rhs = new Float64Array(4);
    var du = new Float64Array(4);

    var eps = 1e-4;
    var lambda = 0.001;
    var regW = 2.0e-6;
    var balanceW = 1.0e-6;

    evalSpatialTip(u0, u1, u2, u3, tip);
    var err = Math.hypot(gx - tip[0], gy - tip[1], gz - tip[2]);
    var cost = 0.5 * err * err;

    var maxIter = seed ? 24 : 40;
    for (var iter = 0; iter < maxIter; iter++) {
      if (err < 0.0005) break;

      var ex = gx - tip[0];
      var ey = gy - tip[1];
      var ez = gz - tip[2];

      var uArr = [u0, u1, u2, u3];
      for (var c = 0; c < 4; c++) {
        var orig = uArr[c];
        uArr[c] = orig + eps;
        evalSpatialTip(uArr[0], uArr[1], uArr[2], uArr[3], tp);
        uArr[c] = orig - eps;
        evalSpatialTip(uArr[0], uArr[1], uArr[2], uArr[3], tm);
        uArr[c] = orig;
        var inv2e = 0.5 / eps;
        J[c] = (tp[0] - tm[0]) * inv2e;
        J[4 + c] = (tp[1] - tm[1]) * inv2e;
        J[8 + c] = (tp[2] - tm[2]) * inv2e;
      }

      for (var r = 0; r < 4; r++) {
        for (var k = 0; k < 4; k++) {
          JTJ[r * 4 + k] = J[r] * J[k] + J[4 + r] * J[4 + k] + J[8 + r] * J[8 + k];
        }
        rhs[r] = J[r] * ex + J[4 + r] * ey + J[8 + r] * ez;
      }

      JTJ[0] += lambda + regW * 0.9;
      JTJ[5] += lambda + regW * 0.9;
      JTJ[10] += lambda + regW * 0.55;
      JTJ[15] += lambda + regW * 0.55;
      rhs[0] -= regW * 0.9 * u0;
      rhs[1] -= regW * 0.9 * u1;
      rhs[2] -= regW * 0.55 * u2;
      rhs[3] -= regW * 0.55 * u3;

      JTJ[0] += balanceW; JTJ[10] += balanceW; JTJ[2] -= balanceW; JTJ[8] -= balanceW;
      JTJ[5] += balanceW; JTJ[15] += balanceW; JTJ[7] -= balanceW; JTJ[13] -= balanceW;
      rhs[0] -= balanceW * (u0 - u2);
      rhs[2] += balanceW * (u0 - u2);
      rhs[1] -= balanceW * (u1 - u3);
      rhs[3] += balanceW * (u1 - u3);

      if (!solve4x4(JTJ, rhs, du)) {
        lambda *= 4;
        continue;
      }

      var stepLen = Math.hypot(du[0], du[1], du[2], du[3]);
      if (stepLen > 1.8) {
        var sLim = 1.8 / stepLen;
        du[0] *= sLim; du[1] *= sLim; du[2] *= sLim; du[3] *= sLim;
      }

      var n1 = clampCurvature(u0 + du[0], u1 + du[1], MAX_K1);
      var n2 = clampCurvature(u2 + du[2], u3 + du[3], MAX_K2);
      evalSpatialTip(n1[0], n1[1], n2[0], n2[1], tp);
      var nErr = Math.hypot(gx - tp[0], gy - tp[1], gz - tp[2]);
      var nCost = 0.5 * nErr * nErr;

      if (nCost <= cost + 1e-10) {
        u0 = n1[0]; u1 = n1[1]; u2 = n2[0]; u3 = n2[1];
        tip[0] = tp[0]; tip[1] = tp[1]; tip[2] = tp[2];
        err = nErr;
        cost = nCost;
        lambda = Math.max(1e-6, lambda * 0.35);
      } else {
        lambda = Math.min(12.0, lambda * 3.5);
      }
    }

    if (!seed && err > 0.006) {
      var latF = Math.hypot(gx, gz);
      var dx = latF > 1e-5 ? gx / latF : 1.0;
      var dz = latF > 1e-5 ? gz / latF : 0.0;
      var alts = [
        [ dx * 2.1,  dz * 2.1, -dx * 2.6, -dz * 2.6],
        [-dx * 1.9, -dz * 1.9,  dx * 3.1,  dz * 3.1],
        [ dx * 1.4,  dz * 1.4,  dx * 1.1,  dz * 1.1],
        [0.95, 0.0, -1.65, 0.0],
        [0.8, 0.35, -0.6, 0.25],
        [-0.8, -0.35, 0.6, -0.25],
        [0.1, 1.05, -0.1, -1.45],
        [-0.1, -1.05, 0.1, 1.45],
        [0.45, 0.95, 0.35, 0.75],
        [-0.45, -0.95, -0.35, -0.75]
      ];
      for (var a = 0; a < alts.length; a++) {
        var rAlt = solveSpatialIK(gx, gy, gz, alts[a]);
        if (rAlt.error < err) {
          u0 = rAlt.u1x; u1 = rAlt.u1z; u2 = rAlt.u2x; u3 = rAlt.u2z;
          tip = rAlt.tip;
          err = rAlt.error;
          if (err < 0.0015) break;
        }
      }
    }

    return {
      u1x: u0,
      u1z: u1,
      u2x: u2,
      u2z: u3,
      u: [u0, u1, u2, u3],
      tip: [tip[0], tip[1], tip[2]],
      target: [gx, gy, gz],
      error: err
    };
  }

  function createSpatialMotionState(initialU) {
    var u = initialU || [0.36, 0.24, -0.64, 0.42];
    return {
      t: 0,
      u: [u[0], u[1], u[2], u[3]],
      v: [0, 0, 0, 0],
      targetU: [u[0], u[1], u[2], u[3]],
      targetXYZ: evalSpatialTip(u[0], u[1], u[2], u[3]),
      lastIKError: 0
    };
  }

  /**
   * Advances damped 2nd-order continuum dynamics toward a 3D local target { x, y, z }.
   */
  function stepSpatialMotion(state, dt, target3D) {
    var clampedDt = clamp(Number.isFinite(dt) ? dt : 0.016, 0.001, 0.05);
    state.t += clampedDt;

    if (target3D) {
      var tx = Array.isArray(target3D) ? target3D[0] : target3D.x;
      var ty = Array.isArray(target3D) ? target3D[1] : target3D.y;
      var tz = Array.isArray(target3D) ? target3D[2] : target3D.z;
      var sol = solveSpatialIK(tx, ty, tz, state.targetU);
      state.targetU[0] = sol.u1x;
      state.targetU[1] = sol.u1z;
      state.targetU[2] = sol.u2x;
      state.targetU[3] = sol.u2z;
      state.targetXYZ = sol.tip;
      state.lastIKError = sol.error;
    }

    var subSteps = clampedDt > 0.02 ? 2 : 1;
    var h = clampedDt / subSteps;
    var w1 = 6.2, z1 = 0.87;
    var w2 = 4.9, z2 = 0.84;
    var w1sq = w1 * w1, d1 = 2 * z1 * w1;
    var w2sq = w2 * w2, d2 = 2 * z2 * w2;

    for (var s = 0; s < subSteps; s++) {
      var a0 = w1sq * (state.targetU[0] - state.u[0]) - d1 * state.v[0];
      var a1 = w1sq * (state.targetU[1] - state.u[1]) - d1 * state.v[1];
      state.v[0] += a0 * h;
      state.v[1] += a1 * h;
      state.u[0] += state.v[0] * h;
      state.u[1] += state.v[1] * h;

      var a2 = w2sq * (state.targetU[2] - state.u[2]) - d2 * state.v[2];
      var a3 = w2sq * (state.targetU[3] - state.u[3]) - d2 * state.v[3];
      state.v[2] += a2 * h;
      state.v[3] += a3 * h;
      state.u[2] += state.v[2] * h;
      state.u[3] += state.v[3] * h;

      var cl1 = clampCurvature(state.u[0], state.u[1], MAX_K1);
      var cl2 = clampCurvature(state.u[2], state.u[3], MAX_K2);
      state.u[0] = cl1[0]; state.u[1] = cl1[1];
      state.u[2] = cl2[0]; state.u[3] = cl2[1];
    }

    return state;
  }

  var _chkFrame = createFrameSlot(0);
  var SPINE_CLEARANCE_SAMPLES = [0.18, 0.30, 0.42, 0.54, 0.66, 0.78, 0.88, 0.955];

  function clampZAgainstPlanes(wx, wy, wz, planes) {
    var safeZ = wz;
    for (var i = 0; i < planes.length; i++) {
      var pl = planes[i];
      if (!pl) continue;
      var hw = Number.isFinite(pl.w) ? pl.w * 0.5 * (Number.isFinite(pl.pad) ? pl.pad : 1.08) : Infinity;
      var hh = Number.isFinite(pl.h) ? pl.h * 0.5 * (Number.isFinite(pl.pad) ? pl.pad : 1.08) : Infinity;
      if (Math.abs(wx - (pl.x || 0)) <= hw && Math.abs(wy - (pl.y || 0)) <= hh) {
        var halfT = Number.isFinite(pl.halfThickness) ? pl.halfThickness : 0.011;
        var side = pl.side || pl.layer || 'front';
        if (side === 'front') {
          var rearClear = (pl.z || 0) - halfT - (Number.isFinite(pl.goalMargin) ? pl.goalMargin : 0.085);
          if (safeZ > rearClear) safeZ = rearClear;
        } else {
          var frontClear = (pl.z || 0) + halfT + (Number.isFinite(pl.goalMargin) ? pl.goalMargin : 0.045);
          if (safeZ < frontClear) safeZ = frontClear;
        }
      }
    }
    return safeZ;
  }

  /**
   * Checks 8 spine samples + distal needle tip (tip + 0.068 * T) against plane constraints.
   * Each plane: { x, y, z, w?, h?, side|layer: 'front'|'back', halfThickness?, margin?, needleMargin?, pad? }
   * Optional baseOffset: { x, y, z } for robots whose plinth is translated from world origin.
   */
  function enforcePlaneClearance(sol, goalLocal, planes, baseOffset) {
    var gx = goalLocal && Number.isFinite(goalLocal.x) ? goalLocal.x : 0;
    var gy = goalLocal && Number.isFinite(goalLocal.y) ? goalLocal.y : 0.8;
    var gz = goalLocal && Number.isFinite(goalLocal.z) ? goalLocal.z : 0;
    if (!sol || !Array.isArray(planes) || planes.length === 0) {
      return { x: gx, y: gy, z: gz };
    }

    var bx = baseOffset && Number.isFinite(baseOffset.x) ? baseOffset.x : 0;
    var by = baseOffset && Number.isFinite(baseOffset.y) ? baseOffset.y : 0;
    var bz = baseOffset && Number.isFinite(baseOffset.z) ? baseOffset.z : 0;

    var pushBack = 0;
    var pushFwd = 0;

    for (var si = 0; si < SPINE_CLEARANCE_SAMPLES.length; si++) {
      evalSpatialFrameAt(sol.u1x, sol.u1z, sol.u2x, sol.u2z, SPINE_CLEARANCE_SAMPLES[si], _chkFrame);
      var px = _chkFrame.p[0] + bx;
      var py = _chkFrame.p[1] + by;
      var pz = _chkFrame.p[2] + bz;

      for (var ci = 0; ci < planes.length; ci++) {
        var pl = planes[ci];
        if (!pl) continue;
        var pad = Number.isFinite(pl.pad) ? pl.pad : 1.04;
        var hw = Number.isFinite(pl.w) ? pl.w * 0.5 * pad : Infinity;
        var hh = Number.isFinite(pl.h) ? pl.h * 0.5 * pad : Infinity;
        if (Math.abs(px - (pl.x || 0)) <= hw && Math.abs(py - (pl.y || 0)) <= hh) {
          var halfT = Number.isFinite(pl.halfThickness) ? pl.halfThickness : 0.011;
          var margin = Number.isFinite(pl.margin) ? pl.margin : 0.028;
          var side = pl.side || pl.layer || 'front';
          if (side === 'front') {
            var maxZ = (pl.z || 0) - halfT - margin;
            if (pz > maxZ && (pz - maxZ) > pushBack) pushBack = pz - maxZ;
          } else {
            var minZ = (pl.z || 0) + halfT + margin;
            if (pz < minZ && (minZ - pz) > pushFwd) pushFwd = minZ - pz;
          }
        }
      }
    }

    // Explicit optical caliper micro-needle tip check (tipFrame + 0.068 * T)
    evalSpatialFrameAt(sol.u1x, sol.u1z, sol.u2x, sol.u2z, TIP_FRAME_S, _chkFrame);
    var nTipX = _chkFrame.p[0] + NEEDLE_OFFSET_T * _chkFrame.T[0] + bx;
    var nTipY = _chkFrame.p[1] + NEEDLE_OFFSET_T * _chkFrame.T[1] + by;
    var nTipZ = _chkFrame.p[2] + NEEDLE_OFFSET_T * _chkFrame.T[2] + bz;

    for (var ni = 0; ni < planes.length; ni++) {
      var npl = planes[ni];
      if (!npl) continue;
      var nPad = Number.isFinite(npl.pad) ? npl.pad : 1.08;
      var nhw = Number.isFinite(npl.w) ? npl.w * 0.5 * nPad : Infinity;
      var nhh = Number.isFinite(npl.h) ? npl.h * 0.5 * nPad : Infinity;
      if (Math.abs(nTipX - (npl.x || 0)) <= nhw && Math.abs(nTipY - (npl.y || 0)) <= nhh) {
        var nHalfT = Number.isFinite(npl.halfThickness) ? npl.halfThickness : 0.011;
        var nMargin = Number.isFinite(npl.needleMargin) ? npl.needleMargin : 0.018;
        var nSide = npl.side || npl.layer || 'front';
        if (nSide === 'front') {
          var nMaxZ = (npl.z || 0) - nHalfT - nMargin;
          if (nTipZ > nMaxZ && (nTipZ - nMaxZ) > pushBack) pushBack = nTipZ - nMaxZ;
        } else {
          var nMinZ = (npl.z || 0) + nHalfT + nMargin;
          if (nTipZ < nMinZ && (nMinZ - nTipZ) > pushFwd) pushFwd = nMinZ - nTipZ;
        }
      }
    }

    if (pushBack > 0.002) {
      var pulledWorldZ = gz + bz - pushBack;
      var clampedBack = clampZAgainstPlanes(gx + bx, gy + by, pulledWorldZ, planes);
      return { x: gx, y: gy, z: Math.min(pulledWorldZ, clampedBack) - bz };
    }
    if (pushFwd > 0.002) {
      var pushedWorldZ = gz + bz + pushFwd;
      var clampedFwd = clampZAgainstPlanes(gx + bx, gy + by, pushedWorldZ, planes);
      return { x: gx, y: gy, z: clampedFwd - bz };
    }
    return { x: gx, y: gy, z: gz };
  }

  // ---------------------------------------------------------------------------
  // 2. Hyper-Real Industrial Metal Presets (Monochrome-Pure Default)
  // ---------------------------------------------------------------------------

  var PRESETS = {
    'chrome-steel': {
      id: 'chrome-steel',
      label: 'Chrome Steel',
      labelZh: '精抛铬钢',
      accentHex: '#FFFFFF',
      tendonRadius: 0.0018,
      light: {
        plinth:      { color: '#BFC4CC', metalness: 0.92, roughness: 0.22, clearcoat: 0.14, clearcoatRoughness: 0.18, envMapIntensity: 1.05 },
        collets:     { color: '#343840', metalness: 0.90, roughness: 0.24, clearcoat: 0.10, clearcoatRoughness: 0.22, envMapIntensity: 1.00 },
        boltCollars: { color: '#141518', metalness: 0.80, roughness: 0.42, clearcoat: 0.04, clearcoatRoughness: 0.36, envMapIntensity: 0.85 },
        rods:        { color: '#F4F5F7', metalness: 0.98, roughness: 0.06, clearcoat: 0.08, clearcoatRoughness: 0.06, envMapIntensity: 1.20 },
        yokes:       { color: '#BFC4CC', metalness: 0.92, roughness: 0.22, clearcoat: 0.12, clearcoatRoughness: 0.20, envMapIntensity: 1.05 },
        coupling:    { color: '#BFC4CC', metalness: 0.92, roughness: 0.21, clearcoat: 0.14, clearcoatRoughness: 0.19, envMapIntensity: 1.08 },
        accentRing:  { color: '#343840', metalness: 0.90, roughness: 0.24, clearcoat: 0.12, clearcoatRoughness: 0.20, envMapIntensity: 1.05 },
        tendons:     { color: '#E6E8EC', metalness: 0.96, roughness: 0.11, clearcoat: 0.05, clearcoatRoughness: 0.10, emissive: '#000000', emissiveIntensity: 0, envMapIntensity: 1.15 },
        petals:      { color: '#C9CDD4', metalness: 0.94, roughness: 0.16, clearcoat: 0.14, clearcoatRoughness: 0.14, envMapIntensity: 1.10 },
        sightRing:   { color: '#343840', metalness: 0.90, roughness: 0.24, clearcoat: 0.12, clearcoatRoughness: 0.18, envMapIntensity: 1.05 },
        jewel:       { color: '#F8F9FA', metalness: 0.04, roughness: 0.03, clearcoat: 1.0, clearcoatRoughness: 0.02, opacity: 0.78, transparent: true, emissive: '#D8DADE', emissiveIntensity: 0.12, envMapIntensity: 1.35 }
      },
      dark: {
        plinth:      { color: '#BFC4CC', metalness: 0.92, roughness: 0.22, clearcoat: 0.16, clearcoatRoughness: 0.16, envMapIntensity: 1.35 },
        collets:     { color: '#343840', metalness: 0.90, roughness: 0.24, clearcoat: 0.12, clearcoatRoughness: 0.18, envMapIntensity: 1.30 },
        boltCollars: { color: '#111214', metalness: 0.82, roughness: 0.38, clearcoat: 0.06, clearcoatRoughness: 0.30, envMapIntensity: 1.00 },
        rods:        { color: '#F4F5F7', metalness: 0.98, roughness: 0.06, clearcoat: 0.10, clearcoatRoughness: 0.05, envMapIntensity: 1.50 },
        yokes:       { color: '#BFC4CC', metalness: 0.92, roughness: 0.22, clearcoat: 0.14, clearcoatRoughness: 0.18, envMapIntensity: 1.35 },
        coupling:    { color: '#BFC4CC', metalness: 0.92, roughness: 0.20, clearcoat: 0.16, clearcoatRoughness: 0.16, envMapIntensity: 1.38 },
        accentRing:  { color: '#343840', metalness: 0.90, roughness: 0.24, clearcoat: 0.14, clearcoatRoughness: 0.16, envMapIntensity: 1.30 },
        tendons:     { color: '#E6E8EC', metalness: 0.96, roughness: 0.10, clearcoat: 0.06, clearcoatRoughness: 0.08, emissive: '#1A1A1A', emissiveIntensity: 0.08, envMapIntensity: 1.45 },
        petals:      { color: '#CED2D8', metalness: 0.94, roughness: 0.15, clearcoat: 0.14, clearcoatRoughness: 0.12, envMapIntensity: 1.40 },
        sightRing:   { color: '#343840', metalness: 0.90, roughness: 0.24, clearcoat: 0.14, clearcoatRoughness: 0.16, envMapIntensity: 1.30 },
        jewel:       { color: '#FFFFFF', metalness: 0.04, roughness: 0.02, clearcoat: 1.0, clearcoatRoughness: 0.02, opacity: 0.84, transparent: true, emissive: '#E5E7EB', emissiveIntensity: 0.26, envMapIntensity: 1.65 }
      }
    },

    'dark-titanium': {
      id: 'dark-titanium',
      label: 'Dark Titanium',
      labelZh: '深钛朱砂',
      accentHex: '#E62010',
      tendonRadius: 0.0021,
      light: {
        plinth:      { color: '#16191F', metalness: 0.82, roughness: 0.30, clearcoat: 0.18, clearcoatRoughness: 0.22, envMapIntensity: 0.96 },
        collets:     { color: '#242933', metalness: 0.86, roughness: 0.24, clearcoat: 0.14, clearcoatRoughness: 0.20, envMapIntensity: 1.02 },
        boltCollars: { color: '#0B0D11', metalness: 0.78, roughness: 0.42, clearcoat: 0.06, clearcoatRoughness: 0.32, envMapIntensity: 0.80 },
        rods:        { color: '#343B47', metalness: 0.92, roughness: 0.14, clearcoat: 0.12, clearcoatRoughness: 0.10, envMapIntensity: 1.12 },
        yokes:       { color: '#16191F', metalness: 0.82, roughness: 0.30, clearcoat: 0.16, clearcoatRoughness: 0.24, envMapIntensity: 0.96 },
        coupling:    { color: '#16191F', metalness: 0.82, roughness: 0.29, clearcoat: 0.18, clearcoatRoughness: 0.22, envMapIntensity: 0.98 },
        accentRing:  { color: '#E62010', metalness: 0.10, roughness: 0.24, clearcoat: 0.65, clearcoatRoughness: 0.12, emissive: '#6E0D05', emissiveIntensity: 0.34, envMapIntensity: 1.05 },
        tendons:     { color: '#E62010', metalness: 0.08, roughness: 0.30, emissive: '#6E0D05', emissiveIntensity: 0.36, envMapIntensity: 1.00 },
        petals:      { color: '#1A1E25', metalness: 0.84, roughness: 0.26, clearcoat: 0.18, clearcoatRoughness: 0.18, envMapIntensity: 1.00 },
        sightRing:   { color: '#242933', metalness: 0.88, roughness: 0.22, clearcoat: 0.14, clearcoatRoughness: 0.18, envMapIntensity: 1.04 },
        jewel:       { color: '#E62010', metalness: 0.06, roughness: 0.04, clearcoat: 1.0, clearcoatRoughness: 0.03, opacity: 0.94, transparent: true, emissive: '#7C0E06', emissiveIntensity: 0.42, envMapIntensity: 1.30 }
      },
      dark: {
        plinth:      { color: '#22262E', metalness: 0.86, roughness: 0.28, clearcoat: 0.20, clearcoatRoughness: 0.20, envMapIntensity: 1.32 },
        collets:     { color: '#373D49', metalness: 0.90, roughness: 0.21, clearcoat: 0.16, clearcoatRoughness: 0.16, envMapIntensity: 1.35 },
        boltCollars: { color: '#0E1014', metalness: 0.80, roughness: 0.40, clearcoat: 0.06, clearcoatRoughness: 0.30, envMapIntensity: 0.95 },
        rods:        { color: '#4B5362', metalness: 0.94, roughness: 0.13, clearcoat: 0.12, clearcoatRoughness: 0.09, envMapIntensity: 1.45 },
        yokes:       { color: '#22262E', metalness: 0.86, roughness: 0.28, clearcoat: 0.18, clearcoatRoughness: 0.20, envMapIntensity: 1.32 },
        coupling:    { color: '#22262E', metalness: 0.86, roughness: 0.27, clearcoat: 0.20, clearcoatRoughness: 0.19, envMapIntensity: 1.34 },
        accentRing:  { color: '#E62010', metalness: 0.10, roughness: 0.22, clearcoat: 0.72, clearcoatRoughness: 0.12, emissive: '#7C1006', emissiveIntensity: 0.48, envMapIntensity: 1.20 },
        tendons:     { color: '#E62010', metalness: 0.08, roughness: 0.28, emissive: '#8A1206', emissiveIntensity: 0.52, envMapIntensity: 1.15 },
        petals:      { color: '#2A2F3A', metalness: 0.88, roughness: 0.24, clearcoat: 0.18, clearcoatRoughness: 0.17, envMapIntensity: 1.35 },
        sightRing:   { color: '#3F4654', metalness: 0.92, roughness: 0.18, clearcoat: 0.16, clearcoatRoughness: 0.15, envMapIntensity: 1.38 },
        jewel:       { color: '#E62010', metalness: 0.06, roughness: 0.03, clearcoat: 1.0, clearcoatRoughness: 0.02, opacity: 0.96, transparent: true, emissive: '#9B1408', emissiveIntensity: 0.56, envMapIntensity: 1.55 }
      }
    },

    'horology-brass': {
      id: 'horology-brass',
      label: 'Horology Brass',
      labelZh: '制表黄铜',
      accentHex: '#CFA863',
      tendonRadius: 0.0018,
      light: {
        plinth:      { color: '#1B1D22', metalness: 0.78, roughness: 0.30, clearcoat: 0.22, clearcoatRoughness: 0.22, envMapIntensity: 0.96 },
        collets:     { color: '#CFA863', metalness: 0.94, roughness: 0.19, clearcoat: 0.10, clearcoatRoughness: 0.16, envMapIntensity: 1.10 },
        boltCollars: { color: '#0E0F12', metalness: 0.80, roughness: 0.42, clearcoat: 0.05, clearcoatRoughness: 0.34, envMapIntensity: 0.80 },
        rods:        { color: '#ECEFF3', metalness: 0.98, roughness: 0.06, clearcoat: 0.08, clearcoatRoughness: 0.06, envMapIntensity: 1.18 },
        yokes:       { color: '#1D2026', metalness: 0.80, roughness: 0.29, clearcoat: 0.20, clearcoatRoughness: 0.22, envMapIntensity: 0.98 },
        coupling:    { color: '#1E2128', metalness: 0.82, roughness: 0.27, clearcoat: 0.20, clearcoatRoughness: 0.20, envMapIntensity: 1.02 },
        accentRing:  { color: '#CFA863', metalness: 0.94, roughness: 0.18, clearcoat: 0.12, clearcoatRoughness: 0.16, envMapIntensity: 1.15 },
        tendons:     { color: '#CFA863', metalness: 0.94, roughness: 0.16, clearcoat: 0.08, clearcoatRoughness: 0.14, emissive: '#000000', emissiveIntensity: 0, envMapIntensity: 1.12 },
        petals:      { color: '#22262D', metalness: 0.84, roughness: 0.24, clearcoat: 0.18, clearcoatRoughness: 0.18, envMapIntensity: 1.02 },
        sightRing:   { color: '#CFA863', metalness: 0.94, roughness: 0.18, clearcoat: 0.12, clearcoatRoughness: 0.15, envMapIntensity: 1.14 },
        jewel:       { color: '#DCEBFC', metalness: 0.06, roughness: 0.03, clearcoat: 1.0, clearcoatRoughness: 0.02, opacity: 0.84, transparent: true, emissive: '#7FB2EE', emissiveIntensity: 0.20, envMapIntensity: 1.38 }
      },
      dark: {
        plinth:      { color: '#22252C', metalness: 0.84, roughness: 0.28, clearcoat: 0.24, clearcoatRoughness: 0.20, envMapIntensity: 1.30 },
        collets:     { color: '#D4AF6C', metalness: 0.95, roughness: 0.18, clearcoat: 0.12, clearcoatRoughness: 0.14, envMapIntensity: 1.40 },
        boltCollars: { color: '#0F1014', metalness: 0.82, roughness: 0.38, clearcoat: 0.06, clearcoatRoughness: 0.30, envMapIntensity: 0.95 },
        rods:        { color: '#F0F2F5', metalness: 0.98, roughness: 0.06, clearcoat: 0.10, clearcoatRoughness: 0.05, envMapIntensity: 1.48 },
        yokes:       { color: '#23272F', metalness: 0.85, roughness: 0.27, clearcoat: 0.22, clearcoatRoughness: 0.19, envMapIntensity: 1.30 },
        coupling:    { color: '#252932', metalness: 0.86, roughness: 0.25, clearcoat: 0.22, clearcoatRoughness: 0.18, envMapIntensity: 1.34 },
        accentRing:  { color: '#D4AF6C', metalness: 0.95, roughness: 0.17, clearcoat: 0.14, clearcoatRoughness: 0.14, envMapIntensity: 1.42 },
        tendons:     { color: '#D4AF6C', metalness: 0.95, roughness: 0.15, clearcoat: 0.10, clearcoatRoughness: 0.12, emissive: '#281C08', emissiveIntensity: 0.10, envMapIntensity: 1.40 },
        petals:      { color: '#2B303A', metalness: 0.87, roughness: 0.22, clearcoat: 0.20, clearcoatRoughness: 0.16, envMapIntensity: 1.36 },
        sightRing:   { color: '#D4AF6C', metalness: 0.95, roughness: 0.17, clearcoat: 0.14, clearcoatRoughness: 0.13, envMapIntensity: 1.44 },
        jewel:       { color: '#E4F0FF', metalness: 0.06, roughness: 0.02, clearcoat: 1.0, clearcoatRoughness: 0.02, opacity: 0.88, transparent: true, emissive: '#89C0FF', emissiveIntensity: 0.34, envMapIntensity: 1.62 }
      }
    }
  };

  function resolvePreset(key) {
    return PRESETS[key] || PRESETS['chrome-steel'];
  }

  // ---------------------------------------------------------------------------
  // 3. Monochrome Leica / Horology Studio PMREM & Dedicated Light Rig
  // ---------------------------------------------------------------------------

  function makeStudioPanel(THREE, w, h, colorHex, intensity, pos, lookAtPos) {
    var col = new THREE.Color(colorHex).multiplyScalar(intensity);
    var mat = new THREE.MeshBasicMaterial({ color: col, side: THREE.DoubleSide });
    var geo = new THREE.PlaneGeometry(w, h);
    var mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(pos[0], pos[1], pos[2]);
    mesh.lookAt(lookAtPos[0], lookAtPos[1], lookAtPos[2]);
    return mesh;
  }

  /**
   * High-contrast pure black-and-white Leica / watchmaking specular softbox studio.
   * ZERO colored reflection tint so machined stainless reads razor-pure.
   */
  function createIndustrialEnv(THREE, renderer, mode) {
    var isDark = mode === 'dark';
    var pmrem = new THREE.PMREMGenerator(renderer);
    var envScene = new THREE.Scene();

    // Neutral dark/mid studio enclosure shell (zero chromatic bias)
    envScene.add(new THREE.Mesh(
      new THREE.BoxGeometry(20, 14, 20),
      new THREE.MeshBasicMaterial({ color: isDark ? 0x040404 : 0x222222, side: THREE.BackSide })
    ));

    // Crisp pure-white overhead key strip softbox
    envScene.add(makeStudioPanel(THREE, 9.0, 2.8, 0xffffff, isDark ? 4.2 : 3.6, [0, 6.2, 1.4], [0, 0.4, 0]));
    envScene.add(makeStudioPanel(THREE, 5.2, 1.1, 0xffffff, isDark ? 2.6 : 2.2, [0, 5.4, -3.2], [0, 0.5, 0]));

    // Tall vertical watchmaking blade softboxes (carve razor-sharp specular ribbons down steel rods)
    envScene.add(makeStudioPanel(THREE, 1.4, 10.2, 0xffffff, isDark ? 4.6 : 4.0, [-6.6, 1.6, 2.6], [0, 0.5, 0]));
    envScene.add(makeStudioPanel(THREE, 1.1, 9.6, 0xffffff, isDark ? 4.0 : 3.4, [6.5, 1.4, 2.2], [0, 0.5, 0]));

    // Sharp rear kicker ribbon separating silhouette cleanly from pure #000000 / #FFFFFF backdrop
    envScene.add(makeStudioPanel(THREE, 7.2, 1.4, 0xffffff, isDark ? 3.8 : 3.2, [0, 3.6, -7.2], [0, 0.5, 0]));
    envScene.add(makeStudioPanel(THREE, 1.6, 6.8, 0xffffff, isDark ? 2.4 : 2.0, [-4.8, 2.4, -5.8], [0, 0.5, 0]));

    // Subtle front fill card (keeps chamfered collets & bolt faces legible without flattening contrast)
    envScene.add(makeStudioPanel(THREE, 4.6, 2.6, 0xe8e8e8, isDark ? 1.15 : 1.35, [-1.4, 1.8, 7.6], [0, 0.5, 0]));

    // Deep pure-black negative-fill baffles — essential for liquid-chrome edge definition!
    envScene.add(makeStudioPanel(THREE, 3.0, 10.4, 0x000000, 1.0, [-3.4, 1.0, 5.2], [0, 0.5, 0]));
    envScene.add(makeStudioPanel(THREE, 3.0, 10.4, 0x000000, 1.0, [3.6, 1.0, 4.9], [0, 0.5, 0]));
    envScene.add(makeStudioPanel(THREE, 3.8, 10.4, 0x000000, 1.0, [5.6, 1.2, -3.6], [0, 0.5, 0]));
    envScene.add(makeStudioPanel(THREE, 4.4, 10.4, 0x000000, 1.0, [-5.6, 1.2, -3.2], [0, 0.5, 0]));
    envScene.add(makeStudioPanel(THREE, 10.0, 2.6, 0x020202, 1.0, [0, 0.2, 6.4], [0, 0.5, 0]));

    // Neutral horizon/floor bounce card (brighter in light mode for natural ground reflectance)
    envScene.add(makeStudioPanel(THREE, 14, 14, isDark ? 0x161616 : 0xb8b8b8, isDark ? 0.75 : 0.95, [0, -4.6, 0], [0, 0, 0]));

    var rt = pmrem.fromScene(envScene, 0.025);
    envScene.traverse(function (obj) {
      if (obj.geometry) obj.geometry.dispose();
      if (obj.material) obj.material.dispose();
    });
    pmrem.dispose();
    return rt;
  }

  /**
   * Dedicated monochrome directional specular key / rim / kicker light rig for PBR robot.
   * Does NOT affect unlit MeshBasicMaterial / custom unlit geometric world surfaces.
   */
  function createRobotLightRig(THREE, scene, mode) {
    var group = new THREE.Group();
    group.name = 'IndustrialRobotLightRig';

    var keyLight = new THREE.DirectionalLight(0xffffff, 1.85);
    keyLight.position.set(2.8, 4.2, 3.4);
    keyLight.castShadow = true;
    if (keyLight.shadow && keyLight.shadow.mapSize) {
      keyLight.shadow.mapSize.width = 2048;
      keyLight.shadow.mapSize.height = 2048;
      keyLight.shadow.camera.near = 0.5;
      keyLight.shadow.camera.far = 12;
      keyLight.shadow.camera.left = -1.35;
      keyLight.shadow.camera.right = 1.35;
      keyLight.shadow.camera.top = 1.55;
      keyLight.shadow.camera.bottom = -0.35;
      keyLight.shadow.bias = -0.0004;
    }

    var rimLight = new THREE.DirectionalLight(0xffffff, 1.45);
    rimLight.position.set(-3.4, 2.4, -2.6);

    var kickerLight = new THREE.DirectionalLight(0xffffff, 0.95);
    kickerLight.position.set(2.6, 1.2, -3.2);

    var fillLight = new THREE.HemisphereLight(0xffffff, 0x202020, 0.35);

    group.add(keyLight);
    group.add(rimLight);
    group.add(kickerLight);
    group.add(fillLight);

    if (scene && typeof scene.add === 'function') {
      scene.add(group);
    }

    function setMode(nextMode) {
      var isDark = nextMode === 'dark';
      keyLight.intensity = isDark ? 2.15 : 1.75;
      rimLight.intensity = isDark ? 1.85 : 1.15;
      kickerLight.intensity = isDark ? 1.20 : 0.85;
      fillLight.intensity = isDark ? 0.32 : 0.48;
      if (fillLight.groundColor && typeof fillLight.groundColor.setHex === 'function') {
        fillLight.groundColor.setHex(isDark ? 0x181818 : 0x7a7a7a);
      }
      return group;
    }

    function dispose() {
      if (group.parent && typeof group.parent.remove === 'function') {
        group.parent.remove(group);
      }
      if (keyLight.shadow && keyLight.shadow.map && typeof keyLight.shadow.map.dispose === 'function') {
        keyLight.shadow.map.dispose();
      }
    }

    setMode(mode === 'dark' ? 'dark' : 'light');

    return {
      group: group,
      keyLight: keyLight,
      rimLight: rimLight,
      kickerLight: kickerLight,
      fillLight: fillLight,
      setMode: setMode,
      dispose: dispose
    };
  }

  // ---------------------------------------------------------------------------
  // 4. Precision High-Detail Multi-Backbone Mechanical CAD Assembly
  // ---------------------------------------------------------------------------

  function makeMaterial(THREE, spec) {
    return new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(spec.color),
      metalness: spec.metalness !== undefined ? spec.metalness : 0.85,
      roughness: spec.roughness !== undefined ? spec.roughness : 0.25,
      clearcoat: spec.clearcoat || 0,
      clearcoatRoughness: spec.clearcoatRoughness !== undefined ? spec.clearcoatRoughness : 0.2,
      envMapIntensity: spec.envMapIntensity !== undefined ? spec.envMapIntensity : 1.0,
      emissive: new THREE.Color(spec.emissive || '#000000'),
      emissiveIntensity: spec.emissiveIntensity || 0,
      opacity: spec.opacity !== undefined ? spec.opacity : 1,
      transparent: Boolean(spec.transparent)
    });
  }

  function applySpecToMaterial(mat, spec) {
    mat.color.set(spec.color);
    mat.metalness = spec.metalness !== undefined ? spec.metalness : 0.85;
    mat.roughness = spec.roughness !== undefined ? spec.roughness : 0.25;
    mat.clearcoat = spec.clearcoat || 0;
    mat.clearcoatRoughness = spec.clearcoatRoughness !== undefined ? spec.clearcoatRoughness : 0.2;
    mat.envMapIntensity = spec.envMapIntensity !== undefined ? spec.envMapIntensity : 1.0;
    mat.emissive.set(spec.emissive || '#000000');
    mat.emissiveIntensity = spec.emissiveIntensity || 0;
    var transp = Boolean(spec.transparent);
    if (mat.transparent !== transp) {
      mat.transparent = transp;
      mat.needsUpdate = true;
    }
    mat.opacity = spec.opacity !== undefined ? spec.opacity : 1;
  }

  function createMaterialSet(THREE, presetKey, themeMode) {
    var preset = resolvePreset(presetKey);
    var palette = themeMode === 'dark' ? preset.dark : preset.light;
    return {
      plinth:      makeMaterial(THREE, palette.plinth),
      collets:     makeMaterial(THREE, palette.collets),
      boltCollars: makeMaterial(THREE, palette.boltCollars || palette.collets),
      rods:        makeMaterial(THREE, palette.rods),
      yokes:       makeMaterial(THREE, palette.yokes),
      coupling:    makeMaterial(THREE, palette.coupling),
      accentRing:  makeMaterial(THREE, palette.accentRing),
      tendons:     makeMaterial(THREE, palette.tendons),
      petals:      makeMaterial(THREE, palette.petals),
      sightRing:   makeMaterial(THREE, palette.sightRing),
      jewel:       makeMaterial(THREE, palette.jewel)
    };
  }

  function createTriYokeGeometry(THREE, thickness, bevelThickness, bevelSize, withMidRibEyelets) {
    var lobeAngles = [20 * DEG, 140 * DEG, 260 * DEG];
    var shape = new THREE.Shape();

    var outerSamples = 72;
    for (var i = 0; i < outerSamples; i++) {
      var ang = (i / outerSamples) * Math.PI * 2;
      var c3 = Math.cos(3 * (ang - lobeAngles[0]));
      var lobePeak = Math.pow(0.5 + 0.5 * c3, 2.2);
      var r = 0.62 + 0.68 * lobePeak;
      if (withMidRibEyelets) {
        var bayPeak = Math.pow(0.5 - 0.5 * c3, 6.0);
        r += 0.30 * bayPeak;
      }
      var lx = r * Math.sin(ang);
      var ly = r * Math.cos(ang);
      if (i === 0) shape.moveTo(lx, ly);
      else shape.lineTo(lx, ly);
    }
    shape.closePath();

    var hole = new THREE.Path();
    var holeSamples = 42;
    for (var j = 0; j < holeSamples; j++) {
      var hAng = (j / holeSamples) * Math.PI * 2;
      var hc3 = Math.cos(3 * (hAng - lobeAngles[0]));
      var hr = 0.44 - 0.11 * hc3;
      var hx = hr * Math.sin(hAng);
      var hy = hr * Math.cos(hAng);
      if (j === 0) hole.moveTo(hx, hy);
      else hole.lineTo(hx, hy);
    }
    hole.closePath();
    shape.holes.push(hole);

    var geo = new THREE.ExtrudeGeometry(shape, {
      depth: thickness,
      bevelEnabled: true,
      bevelThickness: bevelThickness,
      bevelSize: bevelSize,
      bevelSegments: 2,
      curveSegments: 16
    });
    geo.translate(0, 0, -thickness * 0.5);
    geo.computeVertexNormals();
    return geo;
  }

  function createPlinthGeometry(THREE) {
    var pts = [
      new THREE.Vector2(0.000, 0.000),
      new THREE.Vector2(0.070, 0.000),
      new THREE.Vector2(0.074, 0.0035),
      new THREE.Vector2(0.074, 0.0095),
      new THREE.Vector2(0.0705, 0.0110),
      new THREE.Vector2(0.0705, 0.0135),
      new THREE.Vector2(0.0735, 0.0150),
      new THREE.Vector2(0.0715, 0.0210),
      new THREE.Vector2(0.0675, 0.0240),
      new THREE.Vector2(0.0240, 0.0240),
      new THREE.Vector2(0.0210, 0.0215),
      new THREE.Vector2(0.000, 0.0215)
    ];
    var geo = new THREE.LatheGeometry(pts, 72);
    geo.computeVertexNormals();
    return geo;
  }

  function createColletBarrelGeometry(THREE) {
    var pts = [
      new THREE.Vector2(0.0056, 0.000),
      new THREE.Vector2(0.0130, 0.000),
      new THREE.Vector2(0.0130, 0.0055),
      new THREE.Vector2(0.0115, 0.0070),
      new THREE.Vector2(0.0108, 0.0135),
      new THREE.Vector2(0.0092, 0.0165),
      new THREE.Vector2(0.0072, 0.0170),
      new THREE.Vector2(0.0056, 0.0160)
    ];
    var geo = new THREE.LatheGeometry(pts, 32);
    geo.computeVertexNormals();
    return geo;
  }

  function createRetainingFerruleGeometry(THREE) {
    var pts = [
      new THREE.Vector2(0.0031, -0.0032),
      new THREE.Vector2(0.0048, -0.0032),
      new THREE.Vector2(0.0054, -0.0022),
      new THREE.Vector2(0.0054,  0.0022),
      new THREE.Vector2(0.0048,  0.0032),
      new THREE.Vector2(0.0031,  0.0032)
    ];
    var geo = new THREE.LatheGeometry(pts, 24);
    geo.rotateX(Math.PI * 0.5);
    geo.computeVertexNormals();
    return geo;
  }

  function createLiveTube(THREE, radialSegs, axialSegs, material) {
    var ringVerts = radialSegs + 1;
    var numRings = axialSegs + 1;
    var totalVerts = numRings * ringVerts;

    var positions = new Float32Array(totalVerts * 3);
    var normals = new Float32Array(totalVerts * 3);
    var indices = new Uint16Array(axialSegs * radialSegs * 6);

    var ptr = 0;
    for (var i = 0; i < axialSegs; i++) {
      var r0 = i * ringVerts;
      var r1 = (i + 1) * ringVerts;
      for (var j = 0; j < radialSegs; j++) {
        var a = r0 + j;
        var b = r1 + j;
        var c = r1 + j + 1;
        var d = r0 + j + 1;
        indices[ptr++] = a;
        indices[ptr++] = d;
        indices[ptr++] = b;
        indices[ptr++] = d;
        indices[ptr++] = c;
        indices[ptr++] = b;
      }
    }

    var geo = new THREE.BufferGeometry();
    var posAttr = new THREE.BufferAttribute(positions, 3);
    var normAttr = new THREE.BufferAttribute(normals, 3);
    posAttr.setUsage(THREE.DynamicDrawUsage);
    normAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', posAttr);
    geo.setAttribute('normal', normAttr);
    geo.setIndex(new THREE.BufferAttribute(indices, 1));

    var cosTable = new Float32Array(ringVerts);
    var sinTable = new Float32Array(ringVerts);
    for (var k = 0; k < ringVerts; k++) {
      var theta = (k / radialSegs) * Math.PI * 2;
      cosTable[k] = Math.cos(theta);
      sinTable[k] = Math.sin(theta);
    }

    var mesh = new THREE.Mesh(geo, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;

    function updateFromFrames(frameArr, offsetR, angleRad, tubeRadius) {
      var vIdx = 0;
      var cA = Math.cos(angleRad);
      var sA = Math.sin(angleRad);
      var offIsFn = typeof offsetR === 'function';
      var radIsFn = typeof tubeRadius === 'function';

      for (var i = 0; i < numRings; i++) {
        var fr = frameArr[i];
        var off = offIsFn ? offsetR(fr.s) : offsetR[i];
        var rad = radIsFn ? tubeRadius(fr.s) : tubeRadius;

        var ox = fr.p[0] + off * (cA * fr.N[0] + sA * fr.B[0]);
        var oy = fr.p[1] + off * (cA * fr.N[1] + sA * fr.B[1]);
        var oz = fr.p[2] + off * (cA * fr.N[2] + sA * fr.B[2]);

        for (var j = 0; j < ringVerts; j++) {
          var ct = cosTable[j];
          var st = sinTable[j];
          var nx = ct * fr.N[0] + st * fr.B[0];
          var ny = ct * fr.N[1] + st * fr.B[1];
          var nz = ct * fr.N[2] + st * fr.B[2];

          positions[vIdx] = ox + nx * rad;
          positions[vIdx + 1] = oy + ny * rad;
          positions[vIdx + 2] = oz + nz * rad;
          normals[vIdx] = nx;
          normals[vIdx + 1] = ny;
          normals[vIdx + 2] = nz;
          vIdx += 3;
        }
      }

      posAttr.needsUpdate = true;
      normAttr.needsUpdate = true;
    }

    return { mesh: mesh, geometry: geo, updateFromFrames: updateFromFrames };
  }

  function createPetalGeometry(THREE) {
    var shape = new THREE.Shape();
    shape.moveTo(-0.0044, 0.000);
    shape.quadraticCurveTo(-0.0056, 0.014, -0.0024, 0.030);
    shape.lineTo(0.000, 0.036);
    shape.lineTo(0.0024, 0.030);
    shape.quadraticCurveTo(0.0056, 0.014, 0.0044, 0.000);
    shape.closePath();

    var geo = new THREE.ExtrudeGeometry(shape, {
      depth: 0.0018,
      bevelEnabled: true,
      bevelThickness: 0.0006,
      bevelSize: 0.0005,
      bevelSegments: 2
    });
    geo.translate(0, 0, -0.0009);
    geo.computeVertexNormals();
    return geo;
  }

  function applyFrameMatrix(obj, fr, mat4) {
    mat4.set(
      fr.B[0], fr.N[0], fr.T[0], fr.p[0],
      fr.B[1], fr.N[1], fr.T[1], fr.p[1],
      fr.B[2], fr.N[2], fr.T[2], fr.p[2],
      0,       0,       0,       1
    );
    obj.matrix.copy(mat4);
    obj.matrixAutoUpdate = false;
  }

  function buildRobotAssembly(THREE, presetKey, themeMode) {
    var root = new THREE.Group();
    root.name = 'IndustrialContinuumRobot3D';
    var resolvedPreset = resolvePreset(presetKey).id;
    var resolvedTheme = themeMode === 'dark' ? 'dark' : 'light';
    var mats = createMaterialSet(THREE, resolvedPreset, resolvedTheme);

    // 1) Chamfered lathe base pedestal + 3 collets + hex nuts + tendon anchor pins + 6 socket-head cap bolts
    var baseGroup = new THREE.Group();
    baseGroup.name = 'BasePedestal';
    root.add(baseGroup);

    var plinthMesh = new THREE.Mesh(createPlinthGeometry(THREE), mats.plinth);
    plinthMesh.castShadow = true;
    plinthMesh.receiveShadow = true;
    baseGroup.add(plinthMesh);

    var bossMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.0155, 0.0185, 0.009, 36), mats.coupling);
    bossMesh.position.y = 0.0255;
    bossMesh.castShadow = true;
    bossMesh.receiveShadow = true;
    baseGroup.add(bossMesh);

    var bossRing = new THREE.Mesh(new THREE.TorusGeometry(0.017, 0.0014, 14, 42), mats.accentRing);
    bossRing.rotation.x = Math.PI * 0.5;
    bossRing.position.y = 0.0255;
    baseGroup.add(bossRing);

    var plinthBand = new THREE.Mesh(new THREE.TorusGeometry(0.0712, 0.0010, 12, 72), mats.accentRing);
    plinthBand.rotation.x = Math.PI * 0.5;
    plinthBand.position.y = 0.0122;
    baseGroup.add(plinthBand);

    var colletGeo = createColletBarrelGeometry(THREE);
    var nutGeo = new THREE.CylinderGeometry(0.0142, 0.0142, 0.0052, 6);
    var pinGeo = new THREE.CylinderGeometry(0.0032, 0.0036, 0.010, 16);
    var colletRadius = sec1BundleRadius(0.012);

    for (var bi = 0; bi < 3; bi++) {
      var ang = SEC1_ANGLES[bi];
      var cx = colletRadius * Math.cos(ang);
      var cz = colletRadius * Math.sin(ang);

      var collet = new THREE.Mesh(colletGeo, mats.collets);
      collet.position.set(cx, 0.022, cz);
      collet.castShadow = true;
      collet.receiveShadow = true;
      baseGroup.add(collet);

      var nut = new THREE.Mesh(nutGeo, mats.plinth);
      nut.position.set(cx, 0.0255, cz);
      nut.rotation.y = ang + Math.PI / 6;
      nut.castShadow = true;
      nut.receiveShadow = true;
      baseGroup.add(nut);

      var tAng = TENDON_ANGLES[bi];
      var tR = tendonOffsetRadius(0.014);
      var pin = new THREE.Mesh(pinGeo, mats.collets);
      pin.position.set(tR * Math.cos(tAng), 0.024, tR * Math.sin(tAng));
      pin.castShadow = true;
      baseGroup.add(pin);
    }

    // 6 recessed machined socket-head cap bolts symmetrically around the outer flange shoulder (60 deg spacing)
    var boltCollarGeo = new THREE.CylinderGeometry(0.0044, 0.0049, 0.0014, 18);
    var boltHeadGeo = new THREE.CylinderGeometry(0.0029, 0.0029, 0.0024, 6);
    var boltRadius = 0.0595;
    for (var fi = 0; fi < PLINTH_BOLT_ANGLES.length; fi++) {
      var fAng = PLINTH_BOLT_ANGLES[fi];
      var bx = boltRadius * Math.cos(fAng);
      var bz = boltRadius * Math.sin(fAng);

      var boltCollar = new THREE.Mesh(boltCollarGeo, mats.boltCollars);
      boltCollar.position.set(bx, 0.0238, bz);
      boltCollar.castShadow = true;
      boltCollar.receiveShadow = true;
      baseGroup.add(boltCollar);

      var boltHead = new THREE.Mesh(boltHeadGeo, mats.collets);
      boltHead.position.set(bx, 0.0245, bz);
      boltHead.rotation.y = fAng + Math.PI / 6;
      boltHead.castShadow = true;
      boltHead.receiveShadow = true;
      baseGroup.add(boltHead);
    }

    // 2) Upgraded live-deforming 6 rods (14 radial segs) + 3 live continuous tendons (8 radial segs)
    var sec1AxialSegs = 34;
    var sec2AxialSegs = 30;
    var tendonAxialSegs = 56;

    var sec1Frames = new Array(sec1AxialSegs + 1);
    for (var i1 = 0; i1 <= sec1AxialSegs; i1++) {
      sec1Frames[i1] = createFrameSlot(lerp(0.012, L1, i1 / sec1AxialSegs));
    }
    var sec2Frames = new Array(sec2AxialSegs + 1);
    for (var i2 = 0; i2 <= sec2AxialSegs; i2++) {
      sec2Frames[i2] = createFrameSlot(lerp(L1, 0.962, i2 / sec2AxialSegs));
    }
    var tendonFrames = new Array(tendonAxialSegs + 1);
    for (var it = 0; it <= tendonAxialSegs; it++) {
      tendonFrames[it] = createFrameSlot(lerp(0.018, TIP_FRAME_S, it / tendonAxialSegs));
    }

    var sec1Rods = [];
    var sec2Rods = [];
    var tendons = [];
    for (var k = 0; k < 3; k++) {
      var r1 = createLiveTube(THREE, 14, sec1AxialSegs, mats.rods);
      root.add(r1.mesh);
      sec1Rods.push(r1);

      var r2 = createLiveTube(THREE, 14, sec2AxialSegs, mats.rods);
      root.add(r2.mesh);
      sec2Rods.push(r2);

      var td = createLiveTube(THREE, 8, tendonAxialSegs, mats.tendons);
      root.add(td.mesh);
      tendons.push(td);
    }

    // 3) 10 hollowed beveled Reuleaux tri-lobe yokes
    var yokeGeoSec1 = createTriYokeGeometry(THREE, 0.125, 0.036, 0.032, false);
    var yokeGeoSec2 = createTriYokeGeometry(THREE, 0.155, 0.044, 0.038, true);
    var sleeveGeo = new THREE.CylinderGeometry(0.185, 0.185, 0.27, 18);
    sleeveGeo.rotateX(Math.PI * 0.5);
    var eyeletGeo = new THREE.TorusGeometry(0.072, 0.024, 10, 20);

    var yokeGroups = [];

    function buildYokeUnit(s, isSec2) {
      var grp = new THREE.Group();
      var refR = isSec2 ? sec2BundleRadius(s) : sec1BundleRadius(s);
      var inner = new THREE.Group();
      if (isSec2) inner.rotation.z = -60 * DEG;

      var disk = new THREE.Mesh(isSec2 ? yokeGeoSec2 : yokeGeoSec1, mats.yokes);
      disk.castShadow = true;
      disk.receiveShadow = true;
      inner.add(disk);

      for (var l = 0; l < 3; l++) {
        var la = SEC1_ANGLES[l];
        var sl = new THREE.Mesh(sleeveGeo, mats.collets);
        sl.position.set(Math.sin(la), Math.cos(la), 0);
        sl.scale.set(isSec2 ? 1.08 : 0.96, isSec2 ? 1.08 : 0.96, 1.0);
        sl.castShadow = true;
        inner.add(sl);
      }

      var tr = tendonOffsetRadius(s);
      for (var e = 0; e < 3; e++) {
        var ea = TENDON_ANGLES[e];
        var eye = new THREE.Mesh(eyeletGeo, mats.accentRing);
        eye.position.set(tr * Math.sin(ea), tr * Math.cos(ea), 0);
        eye.scale.set(0.036, 0.036, 0.036);
        grp.add(eye);
      }

      grp.add(inner);
      inner.scale.set(refR, refR, refR);
      root.add(grp);
      yokeGroups.push({ group: grp, s: s, frame: createFrameSlot(s) });
    }

    for (var y1 = 0; y1 < YOKE_S_SEC1.length; y1++) buildYokeUnit(YOKE_S_SEC1[y1], false);
    for (var y2 = 0; y2 < YOKE_S_SEC2.length; y2++) buildYokeUnit(YOKE_S_SEC2[y2], true);

    // 4) Double-tier open-windowed mid-coupling manifold (s = L1) + 3 axial retaining ferrules
    var midGroup = new THREE.Group();
    midGroup.name = 'MidCouplingManifold';
    var midFrame = createFrameSlot(L1);
    root.add(midGroup);

    var rMid1 = sec1BundleRadius(L1);
    var rMid2 = sec2BundleRadius(L1);

    var lowerFlange = new THREE.Mesh(createTriYokeGeometry(THREE, 0.24, 0.055, 0.045, false), mats.coupling);
    lowerFlange.scale.set(rMid1 * 1.06, rMid1 * 1.06, rMid1 * 1.02);
    lowerFlange.position.z = -0.011;
    lowerFlange.castShadow = true;
    lowerFlange.receiveShadow = true;
    midGroup.add(lowerFlange);

    var upperFlange = new THREE.Mesh(createTriYokeGeometry(THREE, 0.24, 0.055, 0.045, true), mats.coupling);
    upperFlange.rotation.z = -60 * DEG;
    upperFlange.scale.set(rMid2 * 1.08, rMid2 * 1.08, rMid2 * 1.05);
    upperFlange.position.z = 0.011;
    upperFlange.castShadow = true;
    upperFlange.receiveShadow = true;
    midGroup.add(upperFlange);

    var bridgeGeo = new THREE.CylinderGeometry(0.0031, 0.0034, 0.024, 14);
    bridgeGeo.rotateX(Math.PI * 0.5);
    var ferruleGeo = createRetainingFerruleGeometry(THREE);
    var ferruleCapGeo = new THREE.CylinderGeometry(0.0036, 0.0036, 0.0022, 6);
    ferruleCapGeo.rotateX(Math.PI * 0.5);

    for (var m = 0; m < 3; m++) {
      var ma = (50 + m * 120) * DEG;
      var mr = lerp(rMid1, rMid2, 0.5) * 0.86;
      var mx = mr * Math.sin(ma);
      var my = mr * Math.cos(ma);

      var bridge = new THREE.Mesh(bridgeGeo, mats.collets);
      bridge.position.set(mx, my, 0);
      bridge.castShadow = true;
      midGroup.add(bridge);

      // Axial retaining ferrule + hex locknut seating at each mid-coupling bridge
      var ferrule = new THREE.Mesh(ferruleGeo, mats.boltCollars);
      ferrule.position.set(mx, my, 0);
      ferrule.castShadow = true;
      midGroup.add(ferrule);

      var capTop = new THREE.Mesh(ferruleCapGeo, mats.collets);
      capTop.position.set(mx, my, 0.0132);
      capTop.rotation.z = ma;
      midGroup.add(capTop);

      var capBot = new THREE.Mesh(ferruleCapGeo, mats.collets);
      capBot.position.set(mx, my, -0.0132);
      capBot.rotation.z = ma;
      midGroup.add(capBot);

      var ta = TENDON_ANGLES[m];
      var trMid = tendonOffsetRadius(L1);
      var mEye = new THREE.Mesh(new THREE.TorusGeometry(0.0031, 0.0010, 10, 18), mats.accentRing);
      mEye.position.set(trMid * Math.sin(ta), trMid * Math.cos(ta), 0);
      midGroup.add(mEye);
    }

    var waistRing = new THREE.Mesh(new THREE.TorusGeometry(rMid1 * 1.09, 0.0020, 16, 64), mats.accentRing);
    waistRing.castShadow = true;
    midGroup.add(waistRing);

    var innerRace = new THREE.Mesh(new THREE.TorusGeometry(rMid2 * 0.44, 0.0018, 12, 36), mats.collets);
    midGroup.add(innerRace);

    // 5) 3-petal optical caliper + spinning faceted prism + micro-needle
    var tipGroup = new THREE.Group();
    tipGroup.name = 'OpticalCaliperEndEffector';
    var tipFrame = createFrameSlot(TIP_FRAME_S);
    root.add(tipGroup);

    var collarPts = [
      new THREE.Vector2(0.000, -0.008),
      new THREE.Vector2(0.0112, -0.008),
      new THREE.Vector2(0.0128, -0.005),
      new THREE.Vector2(0.0124, 0.004),
      new THREE.Vector2(0.0102, 0.009),
      new THREE.Vector2(0.0062, 0.010),
      new THREE.Vector2(0.000, 0.007)
    ];
    var collarGeo = new THREE.LatheGeometry(collarPts, 40);
    collarGeo.rotateX(Math.PI * 0.5);
    collarGeo.computeVertexNormals();
    var collarMesh = new THREE.Mesh(collarGeo, mats.coupling);
    collarMesh.castShadow = true;
    collarMesh.receiveShadow = true;
    tipGroup.add(collarMesh);

    var tipBand = new THREE.Mesh(new THREE.TorusGeometry(0.0126, 0.0010, 12, 42), mats.accentRing);
    tipBand.position.z = -0.001;
    tipGroup.add(tipBand);

    var petalGeo = createPetalGeometry(THREE);
    for (var p = 0; p < 3; p++) {
      var pPivot = new THREE.Group();
      pPivot.rotation.z = SEC2_ANGLES[p];
      var petal = new THREE.Mesh(petalGeo, mats.petals);
      petal.position.set(0, 0.0108, 0.005);
      petal.rotation.x = Math.PI * 0.5 - 0.14;
      petal.castShadow = true;
      petal.receiveShadow = true;
      pPivot.add(petal);
      tipGroup.add(pPivot);
    }

    var sightPts = [
      new THREE.Vector2(0.0110, -0.0022),
      new THREE.Vector2(0.0142, -0.0022),
      new THREE.Vector2(0.0156, -0.0009),
      new THREE.Vector2(0.0156,  0.0009),
      new THREE.Vector2(0.0142,  0.0022),
      new THREE.Vector2(0.0110,  0.0022),
      new THREE.Vector2(0.0100,  0.0009),
      new THREE.Vector2(0.0100, -0.0009)
    ];
    var sightGeo = new THREE.LatheGeometry(sightPts, 48);
    sightGeo.rotateX(Math.PI * 0.5);
    var sightRing = new THREE.Mesh(sightGeo, mats.sightRing);
    sightRing.position.z = 0.032;
    sightRing.castShadow = true;
    tipGroup.add(sightRing);

    var jewelPivot = new THREE.Group();
    jewelPivot.position.z = 0.032;
    var jewelGeo = new THREE.OctahedronGeometry(0.0078, 0);
    jewelGeo.scale(0.86, 0.86, 1.55);
    var jewelMesh = new THREE.Mesh(jewelGeo, mats.jewel);
    jewelPivot.add(jewelMesh);
    tipGroup.add(jewelPivot);

    var needleGeo = new THREE.ConeGeometry(0.0013, 0.022, 12);
    needleGeo.rotateX(Math.PI * 0.5);
    var needleMesh = new THREE.Mesh(needleGeo, mats.rods);
    needleMesh.position.z = 0.052;
    needleMesh.castShadow = true;
    tipGroup.add(needleMesh);

    var _mat4 = new THREE.Matrix4();
    var _tipLocal = new THREE.Vector3();
    var _lastU = [0.36, 0.24, -0.64, 0.42];
    var _lastTime = 0;

    function update(u1x, u1z, u2x, u2z, timeSec) {
      var i, k;
      _lastU[0] = u1x; _lastU[1] = u1z; _lastU[2] = u2x; _lastU[3] = u2z;
      if (timeSec !== undefined) _lastTime = timeSec;

      evalSpatialFrameAt(u1x, u1z, u2x, u2z, L1, midFrame);
      normalizeOrthonormal(midFrame);
      applyFrameMatrix(midGroup, midFrame, _mat4);

      for (i = 0; i <= sec1AxialSegs; i++) {
        var f1 = sec1Frames[i];
        propagateArc(BASE_P, BASE_T, BASE_N, BASE_B, u1x, u1z, f1.s, f1);
      }
      for (i = 0; i <= sec2AxialSegs; i++) {
        var f2 = sec2Frames[i];
        propagateArc(midFrame.p, midFrame.T, midFrame.N, midFrame.B, u2x, u2z, f2.s - L1, f2);
      }
      for (i = 0; i <= tendonAxialSegs; i++) {
        var ft = tendonFrames[i];
        if (ft.s <= L1) {
          propagateArc(BASE_P, BASE_T, BASE_N, BASE_B, u1x, u1z, ft.s, ft);
        } else {
          propagateArc(midFrame.p, midFrame.T, midFrame.N, midFrame.B, u2x, u2z, ft.s - L1, ft);
        }
      }

      var tendonR = resolvePreset(assembly.presetKey).tendonRadius || 0.0018;
      for (k = 0; k < 3; k++) {
        sec1Rods[k].updateFromFrames(sec1Frames, sec1BundleRadius, SEC1_ANGLES[k], sec1RodRadius);
        sec2Rods[k].updateFromFrames(sec2Frames, sec2BundleRadius, SEC2_ANGLES[k], sec2RodRadius);
        tendons[k].updateFromFrames(tendonFrames, tendonOffsetRadius, TENDON_ANGLES[k], tendonR);
      }

      for (i = 0; i < yokeGroups.length; i++) {
        var yg = yokeGroups[i];
        if (yg.s <= L1) {
          propagateArc(BASE_P, BASE_T, BASE_N, BASE_B, u1x, u1z, yg.s, yg.frame);
        } else {
          propagateArc(midFrame.p, midFrame.T, midFrame.N, midFrame.B, u2x, u2z, yg.s - L1, yg.frame);
        }
        applyFrameMatrix(yg.group, yg.frame, _mat4);
      }

      propagateArc(midFrame.p, midFrame.T, midFrame.N, midFrame.B, u2x, u2z, TIP_FRAME_S - L1, tipFrame);
      applyFrameMatrix(tipGroup, tipFrame, _mat4);

      if (timeSec !== undefined) {
        jewelPivot.rotation.z = timeSec * 0.65;
        jewelPivot.rotation.y = 0.25 * Math.sin(timeSec * 0.9);
      }

      _tipLocal.set(
        tipFrame.p[0] + tipFrame.T[0] * JEWEL_OFFSET_T,
        tipFrame.p[1] + tipFrame.T[1] * JEWEL_OFFSET_T,
        tipFrame.p[2] + tipFrame.T[2] * JEWEL_OFFSET_T
      );
      return _tipLocal;
    }

    function getNeedleWorld(outVec) {
      var target = outVec || new THREE.Vector3();
      root.updateMatrixWorld(true);
      target.copy(_tipLocal);
      return root.localToWorld(target);
    }

    function applyPreset(nextPresetKey, nextThemeMode) {
      var pObj = resolvePreset(nextPresetKey !== undefined ? nextPresetKey : assembly.presetKey);
      var tMode = (nextThemeMode === 'dark' || nextThemeMode === 'light')
        ? nextThemeMode
        : assembly.themeMode;
      var palette = tMode === 'dark' ? pObj.dark : pObj.light;
      var keys = Object.keys(mats);
      for (var i = 0; i < keys.length; i++) {
        var mk = keys[i];
        var spec = palette[mk] || (mk === 'boltCollars' ? palette.collets : null);
        if (spec) applySpecToMaterial(mats[mk], spec);
      }
      assembly.presetKey = pObj.id;
      assembly.themeMode = tMode;
      // Rebuild live tendon radii immediately so presets like dark-titanium (r=0.0021) reflect live
      update(_lastU[0], _lastU[1], _lastU[2], _lastU[3], _lastTime);
      return assembly;
    }

    function setVisible(bool) {
      root.visible = Boolean(bool);
      return assembly;
    }

    function dispose() {
      root.traverse(function (obj) {
        if (obj.geometry) obj.geometry.dispose();
      });
      var keys = Object.keys(mats);
      for (var i = 0; i < keys.length; i++) mats[keys[i]].dispose();
    }

    var assembly = {
      root: root,
      materials: mats,
      presetKey: resolvedPreset,
      themeMode: resolvedTheme,
      midGroup: midGroup,
      tipGroup: tipGroup,
      jewelMesh: jewelMesh,
      update: update,
      getNeedleWorld: getNeedleWorld,
      applyPreset: applyPreset,
      setVisible: setVisible,
      dispose: dispose
    };

    update(_lastU[0], _lastU[1], _lastU[2], _lastU[3], 0);
    return assembly;
  }

  // ---------------------------------------------------------------------------
  // 5. Canonical 5 Site Entries (Clean Bilingual Data, Zero Clutter)
  // ---------------------------------------------------------------------------

  var SITE_ENTRIES = [
    {
      id: 'travel',
      code: 'TR',
      en: 'TRAVEL',
      zh: '旅行地图',
      desc: '行程规划 · 路线编辑 · 多人协作',
      action: '登录使用 ↗',
      href: 'https://map.hzsun.top'
    },
    {
      id: 'research',
      code: 'RE',
      en: 'RESEARCH',
      zh: '连续体机器人研究',
      desc: '空间运动学 · 多骨架构型'
    },
    {
      id: 'notes',
      code: 'NO',
      en: 'NOTES',
      zh: '个人知识库',
      desc: '方法推导 · 笔记沉淀'
    },
    {
      id: 'music',
      code: 'MU',
      en: 'MUSIC',
      zh: '音乐',
      desc: '声景探索 · 听觉节律'
    },
    {
      id: 'tools',
      code: 'TO',
      en: 'TOOLS',
      zh: '个人工具',
      desc: '日常效率 · 私人工作台'
    }
  ];

  // ---------------------------------------------------------------------------
  // 6. Swiss / Brutalist 0px-Corner Modals, Portal Bridge & Standard Controls
  // ---------------------------------------------------------------------------

  function hasWindow() {
    return typeof window !== 'undefined' && typeof document !== 'undefined';
  }


  function parseQueryParams() {
    return {preset: window.sitePreset};
  }

  function createPortalBridge() {
    return {query: parseQueryParams(), emitState: function () {}, destroy: function () {}};
  }

  function createModalController() {
    var notice = document.getElementById('notice');
    function openLogin() { location.assign('https://map.hzsun.top/'); }
    return {
      isOpen: function () { return notice.open || document.getElementById('options').open; },
      setTheme: function () {},
      openLogin: openLogin,
      openCardPreview: function (entry) {
        if (entry && entry.id === 'travel') return openLogin();
        notice.querySelector('h2').textContent = entry && entry.zh || '个人工具小站';
        notice.showModal();
      }
    };
  }

  function bindStandardControls(handlers) {
    var h = handlers || {};

    function syncUI(state) {
      if (!hasWindow() || !state) return;
      if (state.preset && PRESETS[state.preset]) {
        var pSetters = document.querySelectorAll('[data-set-preset]');
        for (var pi = 0; pi < pSetters.length; pi++) {
          var pv = pSetters[pi].getAttribute('data-set-preset');
          pSetters[pi].classList.toggle('is-active', pv === state.preset);
          pSetters[pi].setAttribute('aria-pressed', pv === state.preset ? 'true' : 'false');
        }
      }
      if (state.mode === 'dark' || state.mode === 'light') {
        var mToggles = document.querySelectorAll('[data-toggle-mode]');
        for (var mi = 0; mi < mToggles.length; mi++) {
          mToggles[mi].setAttribute('data-mode-state', state.mode);
          mToggles[mi].setAttribute('aria-pressed', state.mode === 'dark' ? 'true' : 'false');
        }
      }
      if (typeof state.robotVisible === 'boolean') {
        var rToggles = document.querySelectorAll('[data-toggle-robot]');
        for (var ri = 0; ri < rToggles.length; ri++) {
          rToggles[ri].classList.toggle('is-active', state.robotVisible);
          rToggles[ri].setAttribute('data-robot-state', state.robotVisible ? 'visible' : 'hidden');
          rToggles[ri].setAttribute('aria-pressed', state.robotVisible ? 'true' : 'false');
        }
      }
    }

    function onClick(ev) {
      var t = ev.target;
      if (!t || !t.closest) return;

      var sp = t.closest('[data-set-preset]');
      if (sp) {
        ev.preventDefault();
        if (typeof h.setPreset === 'function') h.setPreset(sp.getAttribute('data-set-preset'));
        return;
      }

      var tm = t.closest('[data-toggle-mode]');
      if (tm) {
        ev.preventDefault();
        if (typeof h.toggleMode === 'function') h.toggleMode();
        else if (typeof h.setMode === 'function') {
          var curM = tm.getAttribute('data-mode-state') || document.documentElement.getAttribute('data-theme');
          h.setMode(curM === 'dark' ? 'light' : 'dark');
        }
        return;
      }

      var tr = t.closest('[data-toggle-robot]');
      if (tr) {
        ev.preventDefault();
        if (typeof h.toggleRobot === 'function') h.toggleRobot();
        else if (typeof h.setRobotVisible === 'function') {
          var curR = tr.getAttribute('data-robot-state') !== 'hidden';
          h.setRobotVisible(!curR);
        }
        return;
      }

      if (t.closest('[data-action="login"]')) {
        ev.preventDefault();
        if (typeof h.openLogin === 'function') h.openLogin();
        return;
      }

      if (t.closest('[data-action="reset-scroll"]')) {
        ev.preventDefault();
        if (typeof h.resetScroll === 'function') h.resetScroll();
        return;
      }
    }

    if (hasWindow()) {
      document.addEventListener('click', onClick);
    }

    return {
      syncUI: syncUI,
      destroy: function () {
        if (hasWindow()) document.removeEventListener('click', onClick);
      }
    };
  }

  // ---------------------------------------------------------------------------
  // Public API on window.IndustrialRobot
  // ---------------------------------------------------------------------------

  global.IndustrialRobot = {
    // 1. Exact 4-DOF kinematics, dynamics & clearance helpers
    L: L,
    L1: L1,
    L2: L2,
    MAX_THETA1: MAX_THETA1,
    MAX_THETA2: MAX_THETA2,
    MAX_K1: MAX_K1,
    MAX_K2: MAX_K2,
    clamp: clamp,
    lerp: lerp,
    smoothstep: smoothstep,
    createFrameSlot: createFrameSlot,
    evalSpatialFrameAt: evalSpatialFrameAt,
    evalSpatialTip: evalSpatialTip,
    evalTipNeedleWorld: evalTipNeedleWorld,
    evalSpatialPCC: evalSpatialPCC,
    solveSpatialIK: solveSpatialIK,
    createSpatialMotionState: createSpatialMotionState,
    stepSpatialMotion: stepSpatialMotion,
    enforcePlaneClearance: enforcePlaneClearance,

    // 2. Industrial metal presets, studio PMREM, light rig & CAD assembly
    PRESETS: PRESETS,
    createIndustrialEnv: createIndustrialEnv,
    createRobotLightRig: createRobotLightRig,
    buildRobotAssembly: buildRobotAssembly,

    // 3. Canonical 5 site entries
    SITE_ENTRIES: SITE_ENTRIES,

    // 4. Swiss/Brutalist 0px modals, portal bridge & standard controls
    STORAGE_MODE_KEY: STORAGE_MODE_KEY,

    parseQueryParams: parseQueryParams,
    createModalController: createModalController,
    createPortalBridge: createPortalBridge,
    bindStandardControls: bindStandardControls
  };
})(typeof window !== 'undefined' ? window : globalThis);
