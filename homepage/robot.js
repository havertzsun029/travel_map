/**
 * hzsun.top — Continuum 3D Spatial Kinematics + Three.js PBR Multi-Backbone Engine
 *
 * Pure plain browser JS (NO ES import/export). Works 100% over file://:
 *   <script src="./vendor/three.min.js"></script>
 *   <script src="./robot.js"></script>
 *
 * Attaches cleanly to window.Continuum3D.
 * Built for Three.js r147 (sRGBEncoding, ACESFilmicToneMapping, PCFSoftShadowMap).
 */
(function (global) {
  'use strict';

  var STORAGE_THEME_KEY = 'hzsun-fusion3d-theme';
  var MOBILE_BREAKPOINT = 860;
  var DEFAULT_PARALLAX_CAP = 72;

  // ---------------------------------------------------------------------------
  // 1. Singularity-Free 3D Spatial 2-Section PCC Kinematics (4-DOF)
  // ---------------------------------------------------------------------------

  var L1 = 0.54;
  var L2 = 0.46;
  var L = L1 + L2; // 1.0
  var MAX_THETA1 = 1.65;
  var MAX_THETA2 = 1.88;
  var MAX_K1 = MAX_THETA1 / L1;
  var MAX_K2 = MAX_THETA2 / L2;

  // Tri-backbone angular stations (radians)
  var DEG = Math.PI / 180;
  var SEC1_ANGLES = [20 * DEG, 140 * DEG, 260 * DEG];
  var SEC2_ANGLES = [80 * DEG, 200 * DEG, 320 * DEG];
  // Tendon eyelets stay on straight 20 / 140 / 260 azimuths, passing cleanly
  // through Sec 1 lobe eyelets, mid-coupling bridges, and Sec 2 concave ribs.
  var TENDON_ANGLES = [20 * DEG, 140 * DEG, 260 * DEG];

  var YOKE_S_SEC1 = [0.095, 0.195, 0.295, 0.395, 0.485];
  var YOKE_S_SEC2 = [0.605, 0.690, 0.775, 0.855, 0.922];

  // Mechanical radii profile (ultra-slender, airy, museum-scale)
  function sec1BundleRadius(s) {
    var t = clamp(s / L1, 0, 1);
    return lerp(0.044, 0.027, t);
  }

  function sec1RodRadius(s) {
    var t = clamp(s / L1, 0, 1);
    return lerp(0.0054, 0.0040, t);
  }

  function sec2BundleRadius(s) {
    var t = clamp((s - L1) / L2, 0, 1);
    var r = lerp(0.0235, 0.0115, t);
    // Smooth inward convergence over distal collar approach (s = 0.91 .. 1.0)
    if (s > 0.91) {
      var u = smoothstep((s - 0.91) / 0.09);
      r = lerp(r, 0.0072, u);
    }
    return r;
  }

  function sec2RodRadius(s) {
    var t = clamp((s - L1) / L2, 0, 1);
    return lerp(0.0038, 0.0023, t);
  }

  function tendonOffsetRadius(s) {
    if (s <= L1) {
      return sec1BundleRadius(s) * 1.29;
    }
    var r2 = sec2BundleRadius(s);
    // In Sec 2 the eyelets sit on the concave waist ribs slightly outside the
    // inscribed circle so tendons never intersect Sec 2 rods or yokes.
    var bridge = lerp(sec1BundleRadius(L1) * 1.29, r2 * 1.38, smoothstep((s - L1) / 0.06));
    if (s > 0.91) {
      var u = smoothstep((s - 0.91) / 0.09);
      bridge = lerp(bridge, 0.0096, u);
    }
    return bridge;
  }

  // Small scalar utilities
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

  function clampCurvature(ux, uz, maxK) {
    var k = Math.hypot(ux, uz);
    if (k > maxK && k > 0) {
      var sc = maxK / k;
      return [ux * sc, uz * sc];
    }
    return [ux, uz];
  }

  /**
   * Exact singularity-free circular arc propagation + Bishop parallel transport
   * for a constant-curvature section with Cartesian curvature (ux, uz) over ds.
   *
   * Base frame right-handedness: N x T = B, T x B = N, B x N = T.
   * Rotation axis: A = (uz/k)*N - (ux/k)*B => dT/ds = ux*N + uz*B.
   * Zero divisions by kappa anywhere; Taylor series for |theta| < 1e-3.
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

  /**
   * Evaluate a single exact Bishop frame at arbitrary arc-length s in [0, L].
   */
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

  /**
   * Fast analytical end-effector tip position [x, y, z] (zero-allocation when out supplied).
   */
  function evalSpatialTip(u1x, u1z, u2x, u2z, out) {
    var mid = _scratchMid;
    propagateArc(BASE_P, BASE_T, BASE_N, BASE_B, u1x, u1z, L1, mid);
    var tip = _scratchTip;
    propagateArc(mid.p, mid.T, mid.N, mid.B, u2x, u2z, L2, tip);
    if (out) {
      out[0] = tip.p[0];
      out[1] = tip.p[1];
      out[2] = tip.p[2];
      return out;
    }
    return [tip.p[0], tip.p[1], tip.p[2]];
  }

  var _scratchMid = createFrameSlot(L1);
  var _scratchTip = createFrameSlot(L);

  /**
   * Evaluate full sampled 3D Bishop frames across [0, L].
   * Always includes exact frame at s = L1 (mid-coupling) and s = L (tip).
   */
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
    // Re-orthonormalize mid frame to guard against ultra-long-running drift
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

  function normalizeOrthonormal(fr) {
    var tl = Math.hypot(fr.T[0], fr.T[1], fr.T[2]) || 1;
    fr.T[0] /= tl; fr.T[1] /= tl; fr.T[2] /= tl;
    var nt = fr.N[0] * fr.T[0] + fr.N[1] * fr.T[1] + fr.N[2] * fr.T[2];
    fr.N[0] -= nt * fr.T[0];
    fr.N[1] -= nt * fr.T[1];
    fr.N[2] -= nt * fr.T[2];
    var nl = Math.hypot(fr.N[0], fr.N[1], fr.N[2]) || 1;
    fr.N[0] /= nl; fr.N[1] /= nl; fr.N[2] /= nl;
    // B = N x T
    fr.B[0] = fr.N[1] * fr.T[2] - fr.N[2] * fr.T[1];
    fr.B[1] = fr.N[2] * fr.T[0] - fr.N[0] * fr.T[2];
    fr.B[2] = fr.N[0] * fr.T[1] - fr.N[1] * fr.T[0];
  }

  // Tiny 4x4 linear solver (Gaussian elimination with partial pivoting)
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
    var y = Number.isFinite(ty) ? ty : 0.90;
    var z = Number.isFinite(tz) ? tz : 0;

    // Smooth low-elevation floor clearance
    if (y < 0.08) {
      var excess = 0.08 - y;
      y = 0.08 - 0.025 * Math.tanh(excess * 3.0);
    }

    // Clamp onto reachable sphere r = 0.985 gracefully
    var r = Math.hypot(x, y, z);
    if (r > 0.985) {
      var sc = 0.985 / r;
      x *= sc; y *= sc; z *= sc;
    } else if (r < 0.24) {
      var scMin = 0.24 / (r || 1);
      if (r < 1e-6) { x = 0; y = 0.24; z = 0; }
      else { x *= scMin; y *= scMin; z *= scMin; }
    }
    return [x, y, z];
  }

  /**
   * Smooth 4-DOF Damped Levenberg-Marquardt 3D IK solver.
   * Projects unreachable targets gracefully, regularizes toward balanced
   * graceful 3D curves, 14 warm-started iterations with zero jitter.
   */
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
      // Physically intuitive analytic warm start proportional to lateral offset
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
    var J = new Float64Array(12); // 3x4 row-major
    var JTJ = new Float64Array(16);
    var rhs = new Float64Array(4);
    var du = new Float64Array(4);

    var eps = 1e-4;
    var lambda = 0.001;
    // Ultra-gentle nullspace conditioning so tip error converges cleanly to sub-millimeter precision
    var regW = 1.5e-5;
    var balanceW = 8.0e-6;

    evalSpatialTip(u0, u1, u2, u3, tip);
    var err = Math.hypot(gx - tip[0], gy - tip[1], gz - tip[2]);
    var cost = 0.5 * err * err;

    var maxIter = seed ? 14 : 20;
    for (var iter = 0; iter < maxIter; iter++) {
      if (err < 0.0005) break;

      var ex = gx - tip[0];
      var ey = gy - tip[1];
      var ez = gz - tip[2];

      // Central finite-difference 3x4 Jacobian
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

      // Build J^T J + damping + gentle balance prior
      for (var r = 0; r < 4; r++) {
        for (var k = 0; k < 4; k++) {
          JTJ[r * 4 + k] = J[r] * J[k] + J[4 + r] * J[4 + k] + J[8 + r] * J[8 + k];
        }
        rhs[r] = J[r] * ex + J[4 + r] * ey + J[8 + r] * ez;
      }

      // Mild diagonal curvature energy penalty (lower distal stiffness for graceful tip lead)
      JTJ[0] += lambda + regW * 0.9;
      JTJ[5] += lambda + regW * 0.9;
      JTJ[10] += lambda + regW * 0.55;
      JTJ[15] += lambda + regW * 0.55;
      rhs[0] -= regW * 0.9 * u0;
      rhs[1] -= regW * 0.9 * u1;
      rhs[2] -= regW * 0.55 * u2;
      rhs[3] -= regW * 0.55 * u3;

      // Soft balance coupling favoring proximal sharing (u1x ≈ 0.85 u2x)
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

      // Limit single-step jump for jitter-free warm-started motion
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

    // Fallback multi-start if a cold call with steep or straight-overhead target still has residual
    if (!seed && err > 0.008) {
      var alts = [
        [0.95, 0.0, -1.65, 0.0],
        [0.8, 0.25, -0.6, 0.15],
        [-0.8, 0.25, 0.6, 0.15],
        [0.1, 0.95, -0.1, -1.35]
      ];
      for (var a = 0; a < alts.length; a++) {
        var rAlt = solveSpatialIK(gx, gy, gz, alts[a]);
        if (rAlt.error < err) {
          u0 = rAlt.u1x; u1 = rAlt.u1z; u2 = rAlt.u2x; u3 = rAlt.u2z;
          tip = rAlt.tip;
          err = rAlt.error;
          if (err < 0.002) break;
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

  // ---------------------------------------------------------------------------
  // 2. Second-Order Spring-Damper Dynamics & Auto Choreography
  // ---------------------------------------------------------------------------

  function createSpatialMotionState(initialU) {
    var u = initialU || [0.42, 0.18, -0.78, 0.34];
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
   * Sculptural 3D exhibition choreography: C-curves, inflected 3D S-curves,
   * gentle forward-reaching gazes (+Z), and sweeping spatial arcs.
   */
  function evalAutoChoreography(t) {
    var u1x = 0.92 * Math.sin(t * 0.43) + 0.34 * Math.sin(t * 0.91 + 1.1);
    var u1z = 0.42 * Math.sin(t * 0.31 + 0.7) + 0.24 * Math.cos(t * 0.67);
    // Out-of-phase distal curvature creates graceful alternating C & S shapes
    var blendS = Math.sin(t * 0.24);
    var u2x = blendS * (-1.65 * Math.sin(t * 0.43 + 0.55)) +
              (1 - Math.abs(blendS)) * (1.25 * Math.cos(t * 0.52));
    var u2z = 0.72 * Math.cos(t * 0.37 + 0.4) + 0.45 * Math.sin(t * 0.83);

    var c1 = clampCurvature(u1x, u1z, MAX_K1 * 0.86);
    var c2 = clampCurvature(u2x, u2z, MAX_K2 * 0.88);
    return [c1[0], c1[1], c2[0], c2[1]];
  }

  /**
   * Advance 4-DOF second-order spring-damper state.
   * Proximal section: w1 = 6.6, z1 = 0.86
   * Distal section:   w2 = 5.1, z2 = 0.82
   */
  function stepSpatialMotion(state, dt, mode, target3D) {
    var clampedDt = clamp(Number.isFinite(dt) ? dt : 0.016, 0.001, 0.05);
    state.t += clampedDt;

    if (mode === 'auto') {
      var autoU = evalAutoChoreography(state.t);
      state.targetU[0] = autoU[0];
      state.targetU[1] = autoU[1];
      state.targetU[2] = autoU[2];
      state.targetU[3] = autoU[3];
      state.targetXYZ = evalSpatialTip(autoU[0], autoU[1], autoU[2], autoU[3]);
      state.lastIKError = 0;
    } else if (target3D) {
      var sol = solveSpatialIK(target3D.x, target3D.y, target3D.z, state.targetU);
      state.targetU[0] = sol.u1x;
      state.targetU[1] = sol.u1z;
      state.targetU[2] = sol.u2x;
      state.targetU[3] = sol.u2z;
      state.targetXYZ = sol.tip;
      state.lastIKError = sol.error;
    }

    // Sub-step integration for unconditionally crisp damping
    var subSteps = clampedDt > 0.02 ? 2 : 1;
    var h = clampedDt / subSteps;
    var w1 = 6.6, z1 = 0.86;
    var w2 = 5.1, z2 = 0.82;
    var w1sq = w1 * w1, d1 = 2 * z1 * w1;
    var w2sq = w2 * w2, d2 = 2 * z2 * w2;

    for (var s = 0; s < subSteps; s++) {
      // Section 1
      var a0 = w1sq * (state.targetU[0] - state.u[0]) - d1 * state.v[0];
      var a1 = w1sq * (state.targetU[1] - state.u[1]) - d1 * state.v[1];
      state.v[0] += a0 * h;
      state.v[1] += a1 * h;
      state.u[0] += state.v[0] * h;
      state.u[1] += state.v[1] * h;

      // Section 2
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

  // ---------------------------------------------------------------------------
  // 3. Three Curated PBR Material & Art Direction Presets
  // ---------------------------------------------------------------------------

  var PRESETS = {
    'silver': {
      id: 'silver',
      label: '精密银色金属',
      enLabel: 'SCIENTIFIC INSTRUMENT',
      accentHex: '#2C64A0',
      light: {
        plinth:     { color: '#D9DDE2', metalness: 0.90, roughness: 0.24, clearcoat: 0.12, clearcoatRoughness: 0.25 },
        collets:    { color: '#C7A86D', metalness: 0.92, roughness: 0.22, clearcoat: 0.08, clearcoatRoughness: 0.22 },
        rods:       { color: '#ECEFF3', metalness: 0.98, roughness: 0.09, clearcoat: 0.05, clearcoatRoughness: 0.10 },
        yokes:      { color: '#D9DDE2', metalness: 0.90, roughness: 0.24, clearcoat: 0.10, clearcoatRoughness: 0.24 },
        coupling:   { color: '#D4D9DF', metalness: 0.91, roughness: 0.22, clearcoat: 0.12, clearcoatRoughness: 0.22 },
        accentRing: { color: '#C7A86D', metalness: 0.92, roughness: 0.22, clearcoat: 0.10, clearcoatRoughness: 0.20 },
        tendons:    { color: '#9DA7B4', metalness: 0.94, roughness: 0.18, emissive: '#000000', emissiveIntensity: 0 },
        petals:     { color: '#DFE3E8', metalness: 0.94, roughness: 0.18, clearcoat: 0.10, clearcoatRoughness: 0.18 },
        sightRing:  { color: '#C7A86D', metalness: 0.93, roughness: 0.20, clearcoat: 0.08, clearcoatRoughness: 0.18 },
        jewel:      { color: '#E8F3FF', metalness: 0.05, roughness: 0.05, clearcoat: 1.0, clearcoatRoughness: 0.04, opacity: 0.85, transparent: true, emissive: '#89BDF2', emissiveIntensity: 0.18 }
      },
      dark: {
        plinth:     { color: '#C8CDD4', metalness: 0.90, roughness: 0.24, clearcoat: 0.16, clearcoatRoughness: 0.22, envMapIntensity: 1.25 },
        collets:    { color: '#D2B378', metalness: 0.92, roughness: 0.21, clearcoat: 0.10, clearcoatRoughness: 0.20, envMapIntensity: 1.25 },
        rods:       { color: '#F0F3F7', metalness: 0.98, roughness: 0.08, clearcoat: 0.06, clearcoatRoughness: 0.08, envMapIntensity: 1.25 },
        yokes:      { color: '#C8CDD4', metalness: 0.90, roughness: 0.23, clearcoat: 0.14, clearcoatRoughness: 0.22, envMapIntensity: 1.25 },
        coupling:   { color: '#C4CAD2', metalness: 0.91, roughness: 0.21, clearcoat: 0.14, clearcoatRoughness: 0.20, envMapIntensity: 1.25 },
        accentRing: { color: '#D2B378', metalness: 0.93, roughness: 0.20, clearcoat: 0.10, clearcoatRoughness: 0.18, envMapIntensity: 1.25 },
        tendons:    { color: '#B8C0CA', metalness: 0.95, roughness: 0.16, emissive: '#141B24', emissiveIntensity: 0.10, envMapIntensity: 1.25 },
        petals:     { color: '#D2D7DE', metalness: 0.94, roughness: 0.17, clearcoat: 0.10, clearcoatRoughness: 0.16, envMapIntensity: 1.25 },
        sightRing:  { color: '#D2B378', metalness: 0.93, roughness: 0.19, clearcoat: 0.10, clearcoatRoughness: 0.16, envMapIntensity: 1.25 },
        jewel:      { color: '#E8F3FF', metalness: 0.05, roughness: 0.04, clearcoat: 1.0, clearcoatRoughness: 0.03, opacity: 0.88, transparent: true, emissive: '#93C8FF', emissiveIntensity: 0.34, envMapIntensity: 1.25 }
      }
    },

    'titanium': {
      id: 'titanium',
      label: '深色钛金属 × 朱红驱动索',
      enLabel: 'TITANIUM VERMILION',
      accentHex: '#EA341C',
      tendonRadius: 0.00205,
      light: {
        plinth:     { color: '#1C1F25', metalness: 0.84, roughness: 0.30, clearcoat: 0.18, clearcoatRoughness: 0.26, envMapIntensity: 1.15 },
        collets:    { color: '#2B303A', metalness: 0.88, roughness: 0.24, clearcoat: 0.14, clearcoatRoughness: 0.22, envMapIntensity: 1.15 },
        rods:       { color: '#353B45', metalness: 0.92, roughness: 0.18, clearcoat: 0.10, clearcoatRoughness: 0.14, envMapIntensity: 1.15 },
        yokes:      { color: '#1C1F25', metalness: 0.84, roughness: 0.30, clearcoat: 0.18, clearcoatRoughness: 0.26, envMapIntensity: 1.15 },
        coupling:   { color: '#1C1F25', metalness: 0.84, roughness: 0.30, clearcoat: 0.18, clearcoatRoughness: 0.25, envMapIntensity: 1.15 },
        accentRing: { color: '#EA341C', metalness: 0.08, roughness: 0.30, clearcoat: 0.58, clearcoatRoughness: 0.16, emissive: '#5C0D04', emissiveIntensity: 0.26 },
        tendons:    { color: '#E82E18', metalness: 0.06, roughness: 0.36, emissive: '#5C0D04', emissiveIntensity: 0.28 },
        petals:     { color: '#1F232A', metalness: 0.84, roughness: 0.28, clearcoat: 0.18, clearcoatRoughness: 0.22, envMapIntensity: 1.15 },
        sightRing:  { color: '#303640', metalness: 0.90, roughness: 0.20, clearcoat: 0.14, clearcoatRoughness: 0.20, envMapIntensity: 1.15 },
        jewel:      { color: '#EA341C', metalness: 0.06, roughness: 0.06, clearcoat: 1.0, clearcoatRoughness: 0.04, opacity: 0.95, transparent: true, emissive: '#6E1004', emissiveIntensity: 0.34 }
      },
      dark: {
        plinth:     { color: '#272B33', metalness: 0.84, roughness: 0.30, clearcoat: 0.18, clearcoatRoughness: 0.24, envMapIntensity: 1.15 },
        collets:    { color: '#393F4B', metalness: 0.89, roughness: 0.22, clearcoat: 0.16, clearcoatRoughness: 0.20, envMapIntensity: 1.15 },
        rods:       { color: '#4B5260', metalness: 0.92, roughness: 0.18, clearcoat: 0.10, clearcoatRoughness: 0.12, envMapIntensity: 1.15 },
        yokes:      { color: '#272B33', metalness: 0.84, roughness: 0.30, clearcoat: 0.18, clearcoatRoughness: 0.24, envMapIntensity: 1.15 },
        coupling:   { color: '#272B33', metalness: 0.84, roughness: 0.30, clearcoat: 0.18, clearcoatRoughness: 0.22, envMapIntensity: 1.15 },
        accentRing: { color: '#EA341C', metalness: 0.08, roughness: 0.28, clearcoat: 0.68, clearcoatRoughness: 0.14, emissive: '#6E1004', emissiveIntensity: 0.38 },
        tendons:    { color: '#E82E18', metalness: 0.06, roughness: 0.36, emissive: '#5C0D04', emissiveIntensity: 0.42 },
        petals:     { color: '#2B303A', metalness: 0.86, roughness: 0.26, clearcoat: 0.18, clearcoatRoughness: 0.20, envMapIntensity: 1.15 },
        sightRing:  { color: '#444B58', metalness: 0.91, roughness: 0.19, clearcoat: 0.14, clearcoatRoughness: 0.18, envMapIntensity: 1.15 },
        jewel:      { color: '#EA341C', metalness: 0.06, roughness: 0.05, clearcoat: 1.0, clearcoatRoughness: 0.04, opacity: 0.97, transparent: true, emissive: '#8E1606', emissiveIntensity: 0.50 }
      }
    },

    'ceramic-gold': {
      id: 'ceramic-gold',
      label: '艺术探索版',
      enLabel: 'BONE CERAMIC · BRUSHED GOLD · PRISM',
      accentHex: '#B88948',
      light: {
        plinth:     { color: '#EAE4D8', metalness: 0.04, roughness: 0.34, clearcoat: 0.72, clearcoatRoughness: 0.16 },
        collets:    { color: '#CBA86B', metalness: 0.94, roughness: 0.19, clearcoat: 0.08, clearcoatRoughness: 0.18 },
        rods:       { color: '#CBA86B', metalness: 0.94, roughness: 0.15, clearcoat: 0.08, clearcoatRoughness: 0.14 },
        yokes:      { color: '#EAE4D8', metalness: 0.04, roughness: 0.34, clearcoat: 0.72, clearcoatRoughness: 0.16 },
        coupling:   { color: '#D2B176', metalness: 0.94, roughness: 0.18, clearcoat: 0.10, clearcoatRoughness: 0.18 },
        accentRing: { color: '#C8623A', metalness: 0.75, roughness: 0.22, clearcoat: 0.30, clearcoatRoughness: 0.18 },
        tendons:    { color: '#C8623A', metalness: 0.75, roughness: 0.22, emissive: '#281006', emissiveIntensity: 0.06 },
        petals:     { color: '#CBA86B', metalness: 0.94, roughness: 0.18, clearcoat: 0.10, clearcoatRoughness: 0.16 },
        sightRing:  { color: '#EAE4D8', metalness: 0.06, roughness: 0.30, clearcoat: 0.78, clearcoatRoughness: 0.14 },
        jewel:      { color: '#F5DFB0', metalness: 0.20, roughness: 0.05, clearcoat: 1.0, clearcoatRoughness: 0.03, opacity: 0.92, transparent: true, emissive: '#D8A656', emissiveIntensity: 0.22 }
      },
      dark: {
        plinth:     { color: '#24262B', metalness: 0.10, roughness: 0.26, clearcoat: 0.85, clearcoatRoughness: 0.12 },
        collets:    { color: '#D4B274', metalness: 0.94, roughness: 0.18, clearcoat: 0.10, clearcoatRoughness: 0.16 },
        rods:       { color: '#D8B77A', metalness: 0.95, roughness: 0.14, clearcoat: 0.10, clearcoatRoughness: 0.12 },
        yokes:      { color: '#24262C', metalness: 0.10, roughness: 0.25, clearcoat: 0.85, clearcoatRoughness: 0.11 },
        coupling:   { color: '#D4B274', metalness: 0.94, roughness: 0.17, clearcoat: 0.12, clearcoatRoughness: 0.16 },
        accentRing: { color: '#DA7248', metalness: 0.76, roughness: 0.20, clearcoat: 0.35, clearcoatRoughness: 0.16, emissive: '#3D1609', emissiveIntensity: 0.14 },
        tendons:    { color: '#D87046', metalness: 0.74, roughness: 0.21, emissive: '#3A1608', emissiveIntensity: 0.18 },
        petals:     { color: '#D4B274', metalness: 0.94, roughness: 0.17, clearcoat: 0.12, clearcoatRoughness: 0.15 },
        sightRing:  { color: '#2A2C32', metalness: 0.14, roughness: 0.22, clearcoat: 0.88, clearcoatRoughness: 0.10 },
        jewel:      { color: '#F7E4BA', metalness: 0.22, roughness: 0.04, clearcoat: 1.0, clearcoatRoughness: 0.03, opacity: 0.94, transparent: true, emissive: '#E5B460', emissiveIntensity: 0.34 }
      }
    }
  };

  function resolvePreset(key) {
    return PRESETS[key] || PRESETS.silver;
  }

  // ---------------------------------------------------------------------------
  // 4. Studio Softbox PBR Environment Map (PMREMGenerator)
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
   * Build a high-contrast museum photography studio light-box environment map
   * baked through THREE.PMREMGenerator so curved metal displays crisp
   * Leica / horology dark-light reflection ribbons.
   */
  function createStudioEnv(THREE, renderer, themeMode) {
    var isDark = themeMode === 'dark';
    var pmrem = new THREE.PMREMGenerator(renderer);
    if (pmrem.compileEquirectangularShader) {
      // Safe no-op check; fromScene compiles internally
    }

    var envScene = new THREE.Scene();
    // Base studio surround
    var roomGeo = new THREE.BoxGeometry(18, 12, 18);
    var roomMat = new THREE.MeshBasicMaterial({
      color: isDark ? 0x0c0e12 : 0x5d6166,
      side: THREE.BackSide
    });
    envScene.add(new THREE.Mesh(roomGeo, roomMat));

    // Broad overhead softbox (primary specular band on horizontal bevels)
    envScene.add(makeStudioPanel(THREE, 8.5, 6.5, isDark ? 0xf6f8fc : 0xffffff, isDark ? 3.2 : 2.8, [0, 5.6, 1.2], [0, 0, 0]));

    // Tall crisp left cool rim softbox
    envScene.add(makeStudioPanel(THREE, 2.2, 9.2, isDark ? 0xd8e8ff : 0xe4f0ff, isDark ? 3.8 : 2.9, [-6.4, 1.4, 2.8], [0, 0.5, 0]));

    // Tall crisp right warm ivory specular strip
    envScene.add(makeStudioPanel(THREE, 1.9, 8.8, isDark ? 0xfff0da : 0xfff6e8, isDark ? 3.5 : 2.7, [6.2, 1.2, 2.4], [0, 0.5, 0]));

    // Rear-top kicker strip for razor-sharp edge separation
    envScene.add(makeStudioPanel(THREE, 6.0, 1.8, isDark ? 0xffffff : 0xf4f7fb, isDark ? 2.8 : 2.2, [0, 3.8, -6.5], [0, 0.5, 0]));

    // Secondary front-high diffused fill card so brushed flats stay rich
    envScene.add(makeStudioPanel(THREE, 5.4, 3.2, isDark ? 0xcfd6e2 : 0xf0ede6, isDark ? 1.15 : 1.55, [-1.5, 2.0, 6.8], [0, 0.5, 0]));

    // Dark negative-fill baffles for authentic dark-light horology contrast
    envScene.add(makeStudioPanel(THREE, 2.8, 9.0, isDark ? 0x030304 : 0x16171a, 1.0, [-3.6, 1.0, 5.2], [0, 0.5, 0]));
    envScene.add(makeStudioPanel(THREE, 2.8, 9.0, isDark ? 0x030304 : 0x16171a, 1.0, [3.8, 1.0, 5.0], [0, 0.5, 0]));
    envScene.add(makeStudioPanel(THREE, 3.6, 9.0, isDark ? 0x040507 : 0x1e2024, 1.0, [5.8, 1.0, -3.5], [0, 0.5, 0]));

    // Soft gallery bounce floor
    envScene.add(makeStudioPanel(THREE, 12, 12, isDark ? 0x1f2228 : 0xdad5ca, isDark ? 0.85 : 1.1, [0, -4.2, 0], [0, 0, 0]));

    var rt = pmrem.fromScene(envScene, 0.032);

    // Clean temporary scene meshes immediately
    envScene.traverse(function (obj) {
      if (obj.geometry) obj.geometry.dispose();
      if (obj.material) obj.material.dispose();
    });
    pmrem.dispose();

    return rt;
  }

  // ---------------------------------------------------------------------------
  // 5. Precision 3D Multi-Backbone Mechanical CAD Geometry Builder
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

  function applySpecToMaterial(THREE, mat, spec) {
    mat.color.set(spec.color);
    mat.metalness = spec.metalness !== undefined ? spec.metalness : 0.85;
    mat.roughness = spec.roughness !== undefined ? spec.roughness : 0.25;
    mat.clearcoat = spec.clearcoat || 0;
    mat.clearcoatRoughness = spec.clearcoatRoughness !== undefined ? spec.clearcoatRoughness : 0.2;
    mat.envMapIntensity = spec.envMapIntensity !== undefined ? spec.envMapIntensity : 1.0;
    mat.emissive.set(spec.emissive || '#000000');
    mat.emissiveIntensity = spec.emissiveIntensity || 0;
    var transp = Boolean(spec.transparent);
    var nextOp = spec.opacity !== undefined ? spec.opacity : 1;
    if (mat.transparent !== transp) {
      mat.transparent = transp;
      mat.needsUpdate = true;
    }
    mat.opacity = nextOp;
  }

  function createMaterialSet(THREE, presetKey, themeMode) {
    var preset = resolvePreset(presetKey);
    var palette = themeMode === 'dark' ? preset.dark : preset.light;
    return {
      plinth: makeMaterial(THREE, palette.plinth),
      collets: makeMaterial(THREE, palette.collets),
      rods: makeMaterial(THREE, palette.rods),
      yokes: makeMaterial(THREE, palette.yokes),
      coupling: makeMaterial(THREE, palette.coupling),
      accentRing: makeMaterial(THREE, palette.accentRing),
      tendons: makeMaterial(THREE, palette.tendons),
      petals: makeMaterial(THREE, palette.petals),
      sightRing: makeMaterial(THREE, palette.sightRing),
      jewel: makeMaterial(THREE, palette.jewel)
    };
  }

  function applyMaterialPreset(assembly, presetKey, themeMode) {
    if (!assembly || !assembly.materials || !assembly._THREE) return;
    var THREE = assembly._THREE;
    var preset = resolvePreset(presetKey);
    var palette = themeMode === 'dark' ? preset.dark : preset.light;
    var mats = assembly.materials;
    var keys = Object.keys(mats);
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (palette[k]) applySpecToMaterial(THREE, mats[k], palette[k]);
    }
    assembly.presetKey = preset.id;
    assembly.themeMode = themeMode === 'dark' ? 'dark' : 'light';
  }

  /**
   * Build a sculpted concave Reuleaux / Y-cloverleaf tri-lobe 2D Shape
   * with a generous central hollow triangular cutout (Shape.holes).
   * Unit scale: rod centers lie at radius `rRef = 1.0`.
   * Note: We orient yoke meshes with columns (B, N, T) so local (sin(a), cos(a), 0)
   * maps EXACTLY onto cos(a)*N + sin(a)*B!
   * Verify:
   *   X_col = B, Y_col = N, Z_col = T.
   *   det([B, N, T]) = B · (N x T) = B · B = +1 (right-handed!).
   *   local (sin(a), cos(a), 0) -> sin(a)*B + cos(a)*N. EXACT MATCH!
   */
  function createTriYokeGeometry(THREE, thickness, bevelThickness, bevelSize, withMidRibEyelets) {
    // Angles in local (x=B, y=N) frame: lx = r*sin(a), ly = r*cos(a)
    var lobeAngles = [20 * DEG, 140 * DEG, 260 * DEG];
    var shape = new THREE.Shape();

    var outerSamples = 72;
    for (var i = 0; i < outerSamples; i++) {
      var ang = (i / outerSamples) * Math.PI * 2;
      // Smooth concave tri-lobe envelope peaking at lobeAngles (1.24) and dipping between them (0.64)
      var c3 = Math.cos(3 * (ang - lobeAngles[0]));
      var lobePeak = Math.pow(0.5 + 0.5 * c3, 2.2);
      var r = 0.62 + 0.68 * lobePeak;
      if (withMidRibEyelets) {
        // Gentle boss at mid-bay angles (c3 == -1) so tendon guide eyelets seat cleanly
        var bayPeak = Math.pow(0.5 - 0.5 * c3, 6.0);
        r += 0.30 * bayPeak;
      }
      var lx = r * Math.sin(ang);
      var ly = r * Math.cos(ang);
      if (i === 0) shape.moveTo(lx, ly);
      else shape.lineTo(lx, ly);
    }
    shape.closePath();

    // Generous central hollow rounded-triangular cutout (airy translucent negative space!)
    var hole = new THREE.Path();
    var holeSamples = 42;
    for (var j = 0; j < holeSamples; j++) {
      var hAng = (j / holeSamples) * Math.PI * 2;
      // Points reach cleanly toward the concave bays for maximum lightness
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
    // Center extrusion around z = 0 so it straddles the Bishop frame plane symmetrically
    geo.translate(0, 0, -thickness * 0.5);
    geo.computeVertexNormals();
    return geo;
  }

  /**
   * Build a precision chamfered circular plinth using LatheGeometry.
   * Bottom rests at y = 0.0; top datum deck sits at y = 0.024.
   */
  function createPlinthGeometry(THREE) {
    var pts = [
      new THREE.Vector2(0.000, 0.000),
      new THREE.Vector2(0.070, 0.000),
      new THREE.Vector2(0.074, 0.0035), // bottom 45° micro-bevel
      new THREE.Vector2(0.074, 0.0095),
      new THREE.Vector2(0.0705, 0.0110), // recessed datum groove
      new THREE.Vector2(0.0705, 0.0135),
      new THREE.Vector2(0.0735, 0.0150),
      new THREE.Vector2(0.0715, 0.0210),
      new THREE.Vector2(0.0675, 0.0240), // top chamfered bevel
      new THREE.Vector2(0.0240, 0.0240),
      new THREE.Vector2(0.0210, 0.0215), // subtle inner central recess
      new THREE.Vector2(0.000, 0.0215)
    ];
    var geo = new THREE.LatheGeometry(pts, 64);
    geo.computeVertexNormals();
    return geo;
  }

  /**
   * Build a stepped precision collet barrel (LatheGeometry).
   */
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
    var geo = new THREE.LatheGeometry(pts, 28);
    geo.computeVertexNormals();
    return geo;
  }

  /**
   * Pre-allocated live-deforming tubular BufferGeometry driven by exact Bishop frames.
   * ZERO per-frame allocation!
   */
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

    function updateFromFrames(frameArr, offsetR, angleRad, tubeRadiusArr) {
      var vIdx = 0;
      var cA = Math.cos(angleRad);
      var sA = Math.sin(angleRad);

      for (var i = 0; i < numRings; i++) {
        var fr = frameArr[i];
        var off = typeof offsetR === 'function' ? offsetR(fr.s) : offsetR[i];
        var rad = typeof tubeRadiusArr === 'function' ? tubeRadiusArr(fr.s) : tubeRadiusArr[i];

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

    return {
      mesh: mesh,
      geometry: geo,
      updateFromFrames: updateFromFrames
    };
  }

  // Build reusable sculpted beveled optical petal for end-effector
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

  /**
   * Align a Three.js Object3D onto Bishop frame (p, N, T, B).
   * Matrix columns = [B, N, T] -> det = +1, local Z = T, local (sin a, cos a, 0) = cos a * N + sin a * B.
   */
  function applyFrameMatrix(THREE, obj, fr, mat4) {
    mat4.set(
      fr.B[0], fr.N[0], fr.T[0], fr.p[0],
      fr.B[1], fr.N[1], fr.T[1], fr.p[1],
      fr.B[2], fr.N[2], fr.T[2], fr.p[2],
      0,       0,       0,       1
    );
    obj.matrix.copy(mat4);
    obj.matrixAutoUpdate = false;
  }

  /**
   * Construct the complete museum-grade 3D multi-backbone continuum robot assembly.
   */
  function buildRobotAssembly(THREE, presetKey, themeMode) {
    var root = new THREE.Group();
    root.name = 'ContinuumRobot3D';
    var mats = createMaterialSet(THREE, presetKey || 'silver', themeMode || 'light');

    // -------------------------------------------------------------------------
    // 1) Precision Tri-Collet Base Pedestal (s = 0)
    // -------------------------------------------------------------------------
    var baseGroup = new THREE.Group();
    baseGroup.name = 'BasePedestal';
    root.add(baseGroup);

    var plinthMesh = new THREE.Mesh(createPlinthGeometry(THREE), mats.plinth);
    plinthMesh.castShadow = true;
    plinthMesh.receiveShadow = true;
    baseGroup.add(plinthMesh);

    // Recessed central tension boss cap
    var bossGeo = new THREE.CylinderGeometry(0.0155, 0.0185, 0.009, 32);
    var bossMesh = new THREE.Mesh(bossGeo, mats.coupling);
    bossMesh.position.y = 0.0255;
    bossMesh.castShadow = true;
    bossMesh.receiveShadow = true;
    baseGroup.add(bossMesh);

    var bossRing = new THREE.Mesh(new THREE.TorusGeometry(0.017, 0.0014, 12, 36), mats.accentRing);
    bossRing.rotation.x = Math.PI * 0.5;
    bossRing.position.y = 0.0255;
    baseGroup.add(bossRing);

    // Subtle hairline brass/vermilion collar around outer plinth step
    var plinthBand = new THREE.Mesh(new THREE.TorusGeometry(0.0712, 0.0010, 10, 64), mats.accentRing);
    plinthBand.rotation.x = Math.PI * 0.5;
    plinthBand.position.y = 0.0122;
    baseGroup.add(plinthBand);

    var colletGeo = createColletBarrelGeometry(THREE);
    var nutGeo = new THREE.CylinderGeometry(0.0142, 0.0142, 0.0052, 6);
    var pinGeo = new THREE.CylinderGeometry(0.0032, 0.0036, 0.010, 14);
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

      // Outer base tendon anchor pin aligned with tendon start
      var tAng = TENDON_ANGLES[bi];
      var tR = tendonOffsetRadius(0.014);
      var pin = new THREE.Mesh(pinGeo, mats.collets);
      pin.position.set(tR * Math.cos(tAng), 0.024, tR * Math.sin(tAng));
      pin.castShadow = true;
      baseGroup.add(pin);
    }

    // -------------------------------------------------------------------------
    // 2) Live-Deforming Multi-Backbone 3-Rod Bundle (NO solid central core!)
    // -------------------------------------------------------------------------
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
      tendonFrames[it] = createFrameSlot(lerp(0.018, 0.955, it / tendonAxialSegs));
    }

    var sec1Rods = [];
    var sec2Rods = [];
    var tendons = [];
    for (var k = 0; k < 3; k++) {
      var r1 = createLiveTube(THREE, 10, sec1AxialSegs, mats.rods);
      root.add(r1.mesh);
      sec1Rods.push(r1);

      var r2 = createLiveTube(THREE, 10, sec2AxialSegs, mats.rods);
      root.add(r2.mesh);
      sec2Rods.push(r2);

      var td = createLiveTube(THREE, 6, tendonAxialSegs, mats.tendons);
      root.add(td.mesh);
      tendons.push(td);
    }

    // -------------------------------------------------------------------------
    // 3) 10 Hollowed Chamfered Tri-Yoke Spacer Disks (5 Sec 1 + 5 Sec 2 @ 60°)
    // -------------------------------------------------------------------------
    var yokeGeoSec1 = createTriYokeGeometry(THREE, 0.125, 0.036, 0.032, false);
    var yokeGeoSec2 = createTriYokeGeometry(THREE, 0.155, 0.044, 0.038, true);
    var sleeveGeo = new THREE.CylinderGeometry(0.185, 0.185, 0.27, 16);
    sleeveGeo.rotateX(Math.PI * 0.5); // align cylinder along local Z (= tangent T)
    var eyeletGeo = new THREE.TorusGeometry(0.072, 0.024, 8, 18);

    var yokeGroups = [];

    function buildYokeUnit(s, isSec2) {
      var grp = new THREE.Group();
      var refR = isSec2 ? sec2BundleRadius(s) : sec1BundleRadius(s);
      var inner = new THREE.Group();
      if (isSec2) {
        // Rotate 60° around local Z (= tangent T) so lobes align with 80 / 200 / 320
        inner.rotation.z = -60 * DEG;
      }
      var disk = new THREE.Mesh(isSec2 ? yokeGeoSec2 : yokeGeoSec1, mats.yokes);
      disk.castShadow = true;
      disk.receiveShadow = true;
      inner.add(disk);

      // 3 precision cylindrical mini-sleeves hugging the rods
      for (var l = 0; l < 3; l++) {
        var la = SEC1_ANGLES[l];
        var sl = new THREE.Mesh(sleeveGeo, mats.collets);
        sl.position.set(Math.sin(la), Math.cos(la), 0);
        sl.scale.set(isSec2 ? 1.08 : 0.96, isSec2 ? 1.08 : 0.96, 1.0);
        sl.castShadow = true;
        inner.add(sl);
      }

      // 3 tiny outer tendon guide eyelets aligned at EXACT tendon world azimuths (20/140/260)
      var tRatio = tendonOffsetRadius(s) / refR;
      for (var e = 0; e < 3; e++) {
        var ea = TENDON_ANGLES[e];
        var eye = new THREE.Mesh(eyeletGeo, mats.accentRing);
        eye.position.set(tRatio * Math.sin(ea), tRatio * Math.cos(ea), 0);
        var eScale = isSec2 ? 1.15 : 0.88;
        eye.scale.set(eScale, eScale, eScale);
        grp.add(eye);
      }

      grp.add(inner);
      inner.scale.set(refR, refR, refR);
      // Adjust eyelets scale to match physical dimensions cleanly
      for (var c = 0; c < 3; c++) {
        var ey = grp.children[c];
        var ea2 = TENDON_ANGLES[c];
        var tr = tendonOffsetRadius(s);
        ey.position.set(tr * Math.sin(ea2), tr * Math.cos(ea2), 0);
        ey.scale.set(0.036, 0.036, 0.036);
      }

      root.add(grp);
      yokeGroups.push({
        group: grp,
        s: s,
        frame: createFrameSlot(s)
      });
    }

    for (var y1 = 0; y1 < YOKE_S_SEC1.length; y1++) buildYokeUnit(YOKE_S_SEC1[y1], false);
    for (var y2 = 0; y2 < YOKE_S_SEC2.length; y2++) buildYokeUnit(YOKE_S_SEC2[y2], true);

    // -------------------------------------------------------------------------
    // 4) Stepped Tri-Lobe Open-Windowed Mid-Coupling Manifold (s = L1 = 0.54)
    // -------------------------------------------------------------------------
    var midGroup = new THREE.Group();
    midGroup.name = 'MidCouplingManifold';
    var midFrame = createFrameSlot(L1);
    root.add(midGroup);

    var rMid1 = sec1BundleRadius(L1);
    var rMid2 = sec2BundleRadius(L1);

    var lowerFlangeGeo = createTriYokeGeometry(THREE, 0.24, 0.055, 0.045, false);
    var lowerFlange = new THREE.Mesh(lowerFlangeGeo, mats.coupling);
    lowerFlange.scale.set(rMid1 * 1.06, rMid1 * 1.06, rMid1 * 1.02);
    lowerFlange.position.z = -0.011;
    lowerFlange.castShadow = true;
    lowerFlange.receiveShadow = true;
    midGroup.add(lowerFlange);

    var upperFlangeGeo = createTriYokeGeometry(THREE, 0.24, 0.055, 0.045, true);
    var upperFlange = new THREE.Mesh(upperFlangeGeo, mats.coupling);
    upperFlange.rotation.z = -60 * DEG;
    upperFlange.scale.set(rMid2 * 1.08, rMid2 * 1.08, rMid2 * 1.05);
    upperFlange.position.z = 0.011;
    upperFlange.castShadow = true;
    upperFlange.receiveShadow = true;
    midGroup.add(upperFlange);

    // 3 slim axial bridges joining lower & upper flanges (leaving airy light-passing side windows!)
    var bridgeGeo = new THREE.CylinderGeometry(0.0031, 0.0034, 0.024, 12);
    bridgeGeo.rotateX(Math.PI * 0.5);
    for (var m = 0; m < 3; m++) {
      var ma = (50 + m * 120) * DEG;
      var mr = lerp(rMid1, rMid2, 0.5) * 0.86;
      var bridge = new THREE.Mesh(bridgeGeo, mats.collets);
      bridge.position.set(mr * Math.sin(ma), mr * Math.cos(ma), 0);
      bridge.castShadow = true;
      midGroup.add(bridge);

      // Tiny mid-manifold tendon guide eyelet aligned with tendon azimuths
      var ta = TENDON_ANGLES[m];
      var trMid = tendonOffsetRadius(L1);
      var mEye = new THREE.Mesh(new THREE.TorusGeometry(0.0031, 0.0010, 8, 16), mats.accentRing);
      mEye.position.set(trMid * Math.sin(ta), trMid * Math.cos(ta), 0);
      midGroup.add(mEye);
    }

    // Thin contrasting precision bearing waist ring encircling the open windows
    var waistRing = new THREE.Mesh(new THREE.TorusGeometry(rMid1 * 1.09, 0.0020, 14, 54), mats.accentRing);
    waistRing.castShadow = true;
    midGroup.add(waistRing);

    // Inner precision bearing race
    var innerRace = new THREE.Mesh(new THREE.TorusGeometry(rMid2 * 0.44, 0.0018, 10, 32), mats.collets);
    midGroup.add(innerRace);

    // -------------------------------------------------------------------------
    // 5) Signature Bespoke End-Effector (Optical Caliper & Floating Prism)
    // -------------------------------------------------------------------------
    var tipGroup = new THREE.Group();
    tipGroup.name = 'OpticalCaliperEndEffector';
    var tipFrame = createFrameSlot(0.955);
    root.add(tipGroup);

    // Distal chamfered collar gripping the converging Sec 2 rods & tendons
    var collarPts = [
      new THREE.Vector2(0.000, -0.008),
      new THREE.Vector2(0.0112, -0.008),
      new THREE.Vector2(0.0128, -0.005),
      new THREE.Vector2(0.0124, 0.004),
      new THREE.Vector2(0.0102, 0.009),
      new THREE.Vector2(0.0062, 0.010),
      new THREE.Vector2(0.000, 0.007)
    ];
    var collarGeo = new THREE.LatheGeometry(collarPts, 32);
    collarGeo.rotateX(Math.PI * 0.5); // align axis along +Z (= tangent T)
    collarGeo.computeVertexNormals();
    var collarMesh = new THREE.Mesh(collarGeo, mats.coupling);
    collarMesh.castShadow = true;
    collarMesh.receiveShadow = true;
    tipGroup.add(collarMesh);

    var tipBand = new THREE.Mesh(new THREE.TorusGeometry(0.0126, 0.0010, 10, 36), mats.accentRing);
    tipBand.position.z = -0.001;
    tipGroup.add(tipBand);

    // 3 sculpted tapered metallic petals converging around the floating prism
    var petalGeo = createPetalGeometry(THREE);
    for (var p = 0; p < 3; p++) {
      var pPivot = new THREE.Group();
      pPivot.rotation.z = SEC2_ANGLES[p];
      var petal = new THREE.Mesh(petalGeo, mats.petals);
      // Local Y points along petal length -> rotate X by +90° to point forward along +Z
      petal.position.set(0, 0.0108, 0.005);
      petal.rotation.x = Math.PI * 0.5 - 0.14;
      petal.castShadow = true;
      petal.receiveShadow = true;
      pPivot.add(petal);
      tipGroup.add(pPivot);
    }

    // Precision beveled circular optical sight ring cradling the floating prism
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
    var sightGeo = new THREE.LatheGeometry(sightPts, 40);
    sightGeo.rotateX(Math.PI * 0.5);
    var sightRing = new THREE.Mesh(sightGeo, mats.sightRing);
    sightRing.position.z = 0.032;
    sightRing.castShadow = true;
    tipGroup.add(sightRing);

    // Delicate faceted crystal / sapphire / ruby prism jewel floating in sight ring
    var jewelPivot = new THREE.Group();
    jewelPivot.position.z = 0.032;
    var jewelGeo = new THREE.OctahedronGeometry(0.0078, 0);
    jewelGeo.scale(0.86, 0.86, 1.55);
    var jewelMesh = new THREE.Mesh(jewelGeo, mats.jewel);
    jewelPivot.add(jewelMesh);
    tipGroup.add(jewelPivot);

    // Whisper-fine axial micro-needle tip extending gracefully beyond the prism
    var needleGeo = new THREE.ConeGeometry(0.0013, 0.022, 10);
    needleGeo.rotateX(Math.PI * 0.5);
    var needleMesh = new THREE.Mesh(needleGeo, mats.rods);
    needleMesh.position.z = 0.052;
    needleMesh.castShadow = true;
    tipGroup.add(needleMesh);

    var _mat4 = new THREE.Matrix4();
    var _tipWorld = new THREE.Vector3();

    /**
     * Update every live bone, rod, tendon, yoke, mid-coupling, and end-effector
     * from current 4-DOF spatial curvature (u1x, u1z, u2x, u2z). ZERO allocations!
     */
    function update(u1x, u1z, u2x, u2z, timeSec) {
      var i, k;
      // Compute mid frame at s = L1 once
      evalSpatialFrameAt(u1x, u1z, u2x, u2z, L1, midFrame);
      normalizeOrthonormal(midFrame);
      applyFrameMatrix(THREE, midGroup, midFrame, _mat4);

      // Update Sec 1 sample frames
      for (i = 0; i <= sec1AxialSegs; i++) {
        var f1 = sec1Frames[i];
        propagateArc(BASE_P, BASE_T, BASE_N, BASE_B, u1x, u1z, f1.s, f1);
      }
      // Update Sec 2 sample frames from exact mid frame
      for (i = 0; i <= sec2AxialSegs; i++) {
        var f2 = sec2Frames[i];
        propagateArc(midFrame.p, midFrame.T, midFrame.N, midFrame.B, u2x, u2z, f2.s - L1, f2);
      }
      // Update continuous tendon sample frames
      for (i = 0; i <= tendonAxialSegs; i++) {
        var ft = tendonFrames[i];
        if (ft.s <= L1) {
          propagateArc(BASE_P, BASE_T, BASE_N, BASE_B, u1x, u1z, ft.s, ft);
        } else {
          propagateArc(midFrame.p, midFrame.T, midFrame.N, midFrame.B, u2x, u2z, ft.s - L1, ft);
        }
      }

      // Live-update 3 Sec 1 rods + 3 Sec 2 rods + 3 continuous tendons
      var tendonR = resolvePreset(assembly.presetKey).tendonRadius || 0.00155;
      for (k = 0; k < 3; k++) {
        sec1Rods[k].updateFromFrames(sec1Frames, sec1BundleRadius, SEC1_ANGLES[k], sec1RodRadius);
        sec2Rods[k].updateFromFrames(sec2Frames, sec2BundleRadius, SEC2_ANGLES[k], sec2RodRadius);
        tendons[k].updateFromFrames(tendonFrames, tendonOffsetRadius, TENDON_ANGLES[k], tendonR);
      }

      // Update 10 chamfered tri-yoke spacer disks
      for (i = 0; i < yokeGroups.length; i++) {
        var yg = yokeGroups[i];
        if (yg.s <= L1) {
          propagateArc(BASE_P, BASE_T, BASE_N, BASE_B, u1x, u1z, yg.s, yg.frame);
        } else {
          propagateArc(midFrame.p, midFrame.T, midFrame.N, midFrame.B, u2x, u2z, yg.s - L1, yg.frame);
        }
        applyFrameMatrix(THREE, yg.group, yg.frame, _mat4);
      }

      // Update end-effector collar + optical caliper
      propagateArc(midFrame.p, midFrame.T, midFrame.N, midFrame.B, u2x, u2z, 0.955 - L1, tipFrame);
      applyFrameMatrix(THREE, tipGroup, tipFrame, _mat4);

      // Gentle alive spin on the floating faceted jewel
      if (timeSec !== undefined) {
        jewelPivot.rotation.z = timeSec * 0.65;
        jewelPivot.rotation.y = 0.25 * Math.sin(timeSec * 0.9);
      }

      _tipWorld.set(
        tipFrame.p[0] + tipFrame.T[0] * 0.035,
        tipFrame.p[1] + tipFrame.T[1] * 0.035,
        tipFrame.p[2] + tipFrame.T[2] * 0.035
      );
      return _tipWorld;
    }

    function dispose() {
      root.traverse(function (obj) {
        if (obj.geometry) obj.geometry.dispose();
      });
      var keys = Object.keys(mats);
      for (var i = 0; i < keys.length; i++) mats[keys[i]].dispose();
    }

    var assembly = {
      _THREE: THREE,
      root: root,
      materials: mats,
      presetKey: resolvePreset(presetKey).id,
      themeMode: themeMode === 'dark' ? 'dark' : 'light',
      midGroup: midGroup,
      tipGroup: tipGroup,
      update: update,
      dispose: dispose
    };

    // Initial straight-poised pose
    update(0.42, 0.18, -0.78, 0.34, 0);
    return assembly;
  }

  // ---------------------------------------------------------------------------
  // 6. Camera Angle Presets
  // ---------------------------------------------------------------------------

  var CAMERA_PRESETS = {
    gallery: {
      id: 'gallery',
      label: '展厅正视',
      fov: 32,
      // Subtle heroic 3/4 gallery offset seated cleanly near the bottom viewport edge (~22px)
      pos: [0.22, 0.665, 2.08],
      lookAt: [0.0, 0.555, 0.0]
    },
    macro: {
      id: 'macro',
      label: '微距细节',
      fov: 30,
      // Intimate museum inspection angle emphasizing mid-coupling, rods & bevels
      pos: [0.46, 0.72, 1.06],
      lookAt: [0.02, 0.54, 0.03]
    },
    elevated: {
      id: 'elevated',
      label: '俯视雕塑',
      fov: 33,
      // Architectural elevated view showcasing 120° tri-collet symmetry & soft shadow
      pos: [-0.54, 1.24, 1.66],
      lookAt: [0.0, 0.44, 0.0]
    }
  };

  function resolveCameraPreset(key) {
    return CAMERA_PRESETS[key] || CAMERA_PRESETS.gallery;
  }

  // ---------------------------------------------------------------------------
  // 7. Theme, Storage & Minimal Preview Modals (Standalone-Ready)
  // ---------------------------------------------------------------------------

  function hasWindow() {
    return typeof window !== 'undefined' && typeof document !== 'undefined';
  }

  function safeStorageGet(key) {
    if (!hasWindow()) return null;
    try { return window.localStorage.getItem(key); } catch (_) { return null; }
  }

  function safeStorageSet(key, val) {
    if (!hasWindow()) return;
    try { window.localStorage.setItem(key, val); } catch (_) {}
  }

  var _themeMode = 'light';
  var _themeListeners = [];

  function normalizeTheme(mode) {
    return mode === 'dark' ? 'dark' : 'light';
  }

  function resolveInitialTheme() {
    var saved = safeStorageGet(STORAGE_THEME_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
    if (hasWindow()) {
      var attr = document.documentElement.getAttribute('data-theme');
      if (attr === 'light' || attr === 'dark') return attr;
    }
    return 'light';
  }

  function getThemeMode() { return _themeMode; }

  function applyThemeDom(mode) {
    if (!hasWindow()) return;
    document.documentElement.setAttribute('data-theme', mode);
    if (document.documentElement.style) document.documentElement.style.colorScheme = mode;

    var toggles = document.querySelectorAll('[data-toggle-theme]');
    for (var i = 0; i < toggles.length; i++) {
      toggles[i].setAttribute('aria-pressed', mode === 'dark' ? 'true' : 'false');
      toggles[i].setAttribute('data-theme-state', mode);
    }
    var setters = document.querySelectorAll('[data-set-theme]');
    for (var j = 0; j < setters.length; j++) {
      var t = setters[j].getAttribute('data-set-theme');
      setters[j].classList.toggle('is-active', t === mode);
      setters[j].setAttribute('aria-pressed', t === mode ? 'true' : 'false');
    }
  }

  function setTheme(mode, opts) {
    var o = opts || {};
    var next = normalizeTheme(mode);
    _themeMode = next;
    applyThemeDom(next);
    if (o.persist !== false) safeStorageSet(STORAGE_THEME_KEY, next);
    for (var i = 0; i < _themeListeners.length; i++) {
      try { _themeListeners[i](next); } catch (_) {}
    }
    return next;
  }

  function toggleTheme() {
    return setTheme(_themeMode === 'dark' ? 'light' : 'dark');
  }

  function onThemeChange(fn) {
    _themeListeners.push(fn);
    return function () {
      var idx = _themeListeners.indexOf(fn);
      if (idx >= 0) _themeListeners.splice(idx, 1);
    };
  }

  // Portal postMessage bridge
  function initPerCardParallax() {
    if (!hasWindow()) return null;
    var els = Array.prototype.slice.call(document.querySelectorAll('[data-parallax]'));
    var items = els.map(function (el) {
      return {
        el: el,
        factor: parseFloat(el.getAttribute('data-parallax')) || 0,
        curY: 0,
        velY: 0
      };
    });

    function update(dt) {
      var scrollY = window.scrollY || window.pageYOffset || 0;
      var k = 76;
      var d = 14.5;
      for (var i = 0; i < items.length; i++) {
        var it = items[i];
        var targetY = clamp(-scrollY * it.factor * 0.35, -DEFAULT_PARALLAX_CAP, DEFAULT_PARALLAX_CAP);
        var acc = k * (targetY - it.curY) - d * it.velY;
        it.velY += acc * dt;
        it.curY += it.velY * dt;
        if (Math.abs(it.curY) < 0.05 && Math.abs(it.velY) < 0.05) {
          it.el.style.transform = '';
        } else {
          it.el.style.transform = 'translate3d(0,' + it.curY.toFixed(2) + 'px,0)';
        }
      }
    }

    return {
      update: update,
      destroy: function () {
        for (var i = 0; i < items.length; i++) items[i].el.style.transform = '';
      }
    };
  }

  function pointInRect(x, y, r) {
    return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
  }

  function mount3DFusionApp(config) {
    if (!hasWindow()) return null;
    var THREE = global.THREE;
    if (!THREE) {
      throw new Error('Continuum3D.mount3DFusionApp requires window.THREE (load vendor/three.min.js first).');
    }

    var cfg = config || {};
    _themeMode = resolveInitialTheme();
    applyThemeDom(_themeMode);

    var motionMode = cfg.initialMode === 'auto' ? 'auto' : 'mouse';
    var cameraKey = cfg.initialCamera && CAMERA_PRESETS[cfg.initialCamera] ? cfg.initialCamera : 'gallery';
    var presetKey = (cfg.preset && PRESETS[cfg.preset]) ? cfg.preset : 'silver';

    // Ensure full-viewport WebGL canvas at z-index: 20 (between back=10 & front=26)
    var canvas = document.getElementById(cfg.canvasId || 'robot-webgl');
    if (!canvas) {
      canvas = document.createElement('canvas');
      canvas.id = cfg.canvasId || 'robot-webgl';
      document.body.appendChild(canvas);
    }
    canvas.style.position = 'fixed';
    canvas.style.inset = '0';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.pointerEvents = 'none';
    canvas.style.zIndex = String(cfg.zIndex !== undefined ? cfg.zIndex : 20);

    var renderer = new THREE.WebGLRenderer({
      canvas: canvas,
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance'
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.6));
    renderer.outputEncoding = THREE.sRGBEncoding;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = _themeMode === 'dark' ? 1.18 : 1.06;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setClearColor(0x000000, 0);

    var scene = new THREE.Scene();

    // Separate studio HDR environments for light & dark galleries
    var envLight = createStudioEnv(THREE, renderer, 'light');
    var envDark = createStudioEnv(THREE, renderer, 'dark');
    scene.environment = _themeMode === 'dark' ? envDark.texture : envLight.texture;

    // 3-Point Museum Lighting Rig
    var hemiLight = new THREE.HemisphereLight(0xf6f8fc, 0xc8c0b2, 0.52);
    scene.add(hemiLight);

    var keyLight = new THREE.DirectionalLight(0xfff7ec, 1.55);
    keyLight.position.set(1.6, 2.3, 2.4);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.radius = 5;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.camera.near = 0.5;
    keyLight.shadow.camera.far = 8.0;
    keyLight.shadow.camera.left = -0.95;
    keyLight.shadow.camera.right = 0.95;
    keyLight.shadow.camera.top = 1.25;
    keyLight.shadow.camera.bottom = -0.20;
    scene.add(keyLight);

    var rimLight = new THREE.DirectionalLight(0xd4e6ff, 0.95);
    rimLight.position.set(-1.9, 1.5, -1.6);
    scene.add(rimLight);

    var fillLight = new THREE.DirectionalLight(0xffe8d2, 0.42);
    fillLight.position.set(-1.2, 0.4, 1.8);
    scene.add(fillLight);

    // Subtle transparent ShadowMaterial gallery wall & base shadow catcher disc
    var wallShadowMat = new THREE.ShadowMaterial({
      color: 0x000000,
      opacity: _themeMode === 'dark' ? 0.30 : 0.11
    });
    var wallShadowMesh = new THREE.Mesh(new THREE.PlaneGeometry(5.0, 3.6), wallShadowMat);
    wallShadowMesh.position.set(0, 0.85, -0.22);
    wallShadowMesh.receiveShadow = true;
    scene.add(wallShadowMesh);

    var floorShadowMat = new THREE.ShadowMaterial({
      color: 0x000000,
      opacity: _themeMode === 'dark' ? 0.34 : 0.15
    });
    var floorShadowMesh = new THREE.Mesh(new THREE.CircleGeometry(0.95, 64), floorShadowMat);
    floorShadowMesh.rotation.x = -Math.PI * 0.5;
    floorShadowMesh.position.set(0, -0.002, 0);
    floorShadowMesh.receiveShadow = true;
    scene.add(floorShadowMesh);

    function applyLightRig(mode) {
      var dark = mode === 'dark';
      scene.environment = dark ? envDark.texture : envLight.texture;
      renderer.toneMappingExposure = dark ? 1.08 : 0.72;
      hemiLight.color.setHex(dark ? 0x9fb8de : 0xf6f8fc);
      hemiLight.groundColor.setHex(dark ? 0x16171c : 0xc8c0b2);
      hemiLight.intensity = dark ? 0.44 : 0.52;
      keyLight.color.setHex(dark ? 0xfff2e0 : 0xfff8ee);
      keyLight.intensity = dark ? 1.78 : 1.55;
      rimLight.color.setHex(dark ? 0xc8e0ff : 0xd4e6ff);
      rimLight.intensity = dark ? 1.32 : 0.92;
      fillLight.color.setHex(dark ? 0xd8b896 : 0xffe8d2);
      fillLight.intensity = dark ? 0.34 : 0.42;
      wallShadowMat.opacity = dark ? 0.22 : 0.065;
      floorShadowMat.opacity = dark ? 0.34 : 0.15;
    }
    applyLightRig(_themeMode);

    // Camera framed so robot spans ~82%-88% of viewport height anchored cleanly
    var camera = new THREE.PerspectiveCamera(32, 16 / 9, 0.08, 25);
    var curCamPos = new THREE.Vector3();
    var curCamLook = new THREE.Vector3();
    var curCamFov = 32;
    var tgtCamPos = new THREE.Vector3();
    var tgtCamLook = new THREE.Vector3();
    var tgtCamFov = 32;

    var assembly = buildRobotAssembly(THREE, presetKey, _themeMode);
    scene.add(assembly.root);

    // Dynamics & Interaction State
    var initU = cfg.initialU || [0.44, 0.16, -0.78, 0.32];
    var motionState = createSpatialMotionState(initU);

    var w = 1280, h = 720;
    var pointer = { x: 0, y: 0, nx: 0, ny: 0, active: false, inside: false };
    var hoverState = { el: null, id: null, plane: null, strength: 0, stageCenter: null };
    var _lastHoverEl = null;

    var parallaxCtrl = cfg.parallax === false ? null : initPerCardParallax();

    function computeCameraTargets(snapImmediate) {
      var preset = resolveCameraPreset(cameraKey);
      var isMobile = w <= MOBILE_BREAKPOINT;
      var baseXFrac = cfg.baseXFrac !== undefined ? cfg.baseXFrac : 0.50;
      if (isMobile) baseXFrac = cfg.mobileBaseXFrac !== undefined ? cfg.mobileBaseXFrac : 0.50;

      // Compute visible height at z=0 so robot (height ~1.035) covers ~84% viewport height
      var fillFrac = isMobile ? (cfg.mobileFillFrac || 0.72) : (cfg.heightFillFrac || 0.85);
      var fovRad = (preset.fov * Math.PI) / 180;
      var baseDist = Math.hypot(preset.pos[0], preset.pos[1] - preset.lookAt[1], preset.pos[2]);
      var desiredDist = preset.id === 'macro'
        ? baseDist * (isMobile ? 1.24 : 1.0)
        : (1.035 / fillFrac) / (2 * Math.tan(fovRad * 0.5));

      var distScale = desiredDist / Math.max(0.2, baseDist);
      var ox = preset.pos[0] * distScale;
      var oy = preset.lookAt[1] + (preset.pos[1] - preset.lookAt[1]) * distScale;
      var oz = preset.pos[2] * distScale;

      // Horizontal anchor shift via lookAt X so robot plinth lands cleanly at baseXFrac
      var aspect = Math.max(0.35, w / Math.max(1, h));
      var visH = 2 * desiredDist * Math.tan(fovRad * 0.5);
      var visW = visH * aspect;
      var anchorShiftX = (0.50 - baseXFrac) * visW;

      tgtCamPos.set(ox + anchorShiftX, oy, oz);
      tgtCamLook.set(preset.lookAt[0] + anchorShiftX, preset.lookAt[1], preset.lookAt[2]);
      tgtCamFov = preset.fov;

      if (snapImmediate) {
        curCamPos.copy(tgtCamPos);
        curCamLook.copy(tgtCamLook);
        curCamFov = tgtCamFov;
        camera.fov = curCamFov;
        camera.position.copy(curCamPos);
        camera.lookAt(curCamLook);
        camera.updateProjectionMatrix();
      }
    }

    function resize() {
      w = Math.max(1, window.innerWidth || document.documentElement.clientWidth || 1280);
      h = Math.max(1, window.innerHeight || document.documentElement.clientHeight || 720);
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      computeCameraTargets(false);
      camera.updateProjectionMatrix();
    }

    resize();
    computeCameraTargets(true);

    // Sync UI buttons
    function syncButtons() {
      var mToggles = document.querySelectorAll('[data-toggle-motion]');
      for (var i = 0; i < mToggles.length; i++) {
        mToggles[i].setAttribute('data-motion-state', motionMode);
        mToggles[i].setAttribute('aria-pressed', motionMode === 'auto' ? 'true' : 'false');
      }
      var mSetters = document.querySelectorAll('[data-set-motion]');
      for (var j = 0; j < mSetters.length; j++) {
        var mt = mSetters[j].getAttribute('data-set-motion');
        mSetters[j].classList.toggle('is-active', mt === motionMode);
        mSetters[j].setAttribute('aria-pressed', mt === motionMode ? 'true' : 'false');
      }
      var cSetters = document.querySelectorAll('[data-set-camera]');
      for (var k = 0; k < cSetters.length; k++) {
        var ct = cSetters[k].getAttribute('data-set-camera');
        cSetters[k].classList.toggle('is-active', ct === cameraKey);
        cSetters[k].setAttribute('aria-pressed', ct === cameraKey ? 'true' : 'false');
      }
      var pSetters = document.querySelectorAll('[data-set-preset]');
      for (var p = 0; p < pSetters.length; p++) {
        var pt = pSetters[p].getAttribute('data-set-preset');
        pSetters[p].classList.toggle('is-active', pt === presetKey);
        pSetters[p].setAttribute('aria-pressed', pt === presetKey ? 'true' : 'false');
      }
    }

    function setMotionMode(next, opts) {
      motionMode = next === 'auto' ? 'auto' : 'mouse';
      syncButtons();
      if (typeof cfg.onMotionChange === 'function') cfg.onMotionChange(motionMode);
      return motionMode;
    }

    function setCameraPreset(nextKey, opts) {
      var o = opts || {};
      if (!CAMERA_PRESETS[nextKey]) return cameraKey;
      cameraKey = nextKey;
      computeCameraTargets(false);
      syncButtons();
      if (typeof cfg.onCameraChange === 'function') cfg.onCameraChange(cameraKey);
      return cameraKey;
    }

    function setPreset(nextPreset, opts) {
      var o = opts || {};
      if (!PRESETS[nextPreset]) return presetKey;
      presetKey = nextPreset;
      applyMaterialPreset(assembly, presetKey, _themeMode);
      syncButtons();
      if (typeof cfg.onPresetChange === 'function') cfg.onPresetChange(presetKey);
      return presetKey;
    }

    // Event wiring
    function onPointerMove(ev) {
      if (ev.target && ev.target.closest && ev.target.closest('.topbar')) return;
      pointer.x = ev.clientX;
      pointer.y = ev.clientY;
      pointer.nx = (ev.clientX / Math.max(1, w)) * 2 - 1;
      pointer.ny = -(ev.clientY / Math.max(1, h)) * 2 + 1;
      pointer.active = true;
      pointer.inside = true;
    }
    function onTouchMove(ev) {
      if (ev.touches && ev.touches.length > 0) {
        onPointerMove(ev.touches[0]);
      }
    }
    function onPointerLeave() {
      pointer.inside = false;
      pointer.active = false;
    }
    function onDocClick(ev) {
      var t = ev.target;
      if (!t || !t.closest) return;
      var tg = t.closest('[data-toggle-theme]');
      if (tg) { ev.preventDefault(); toggleTheme(); return; }
      var st = t.closest('[data-set-theme]');
      if (st) { ev.preventDefault(); setTheme(st.getAttribute('data-set-theme')); return; }
      var tm = t.closest('[data-toggle-motion]');
      if (tm) { ev.preventDefault(); setMotionMode(motionMode === 'auto' ? 'mouse' : 'auto'); return; }
      var sm = t.closest('[data-set-motion]');
      if (sm) { ev.preventDefault(); setMotionMode(sm.getAttribute('data-set-motion')); return; }
      var sc = t.closest('[data-set-camera]');
      if (sc) { ev.preventDefault(); setCameraPreset(sc.getAttribute('data-set-camera')); return; }
      var sp = t.closest('[data-set-preset]');
      if (sp) { ev.preventDefault(); setPreset(sp.getAttribute('data-set-preset')); return; }
    }

    window.addEventListener('resize', resize, { passive: true });
    window.addEventListener('mousemove', onPointerMove, { passive: true });
    window.addEventListener('touchstart', onTouchMove, { passive: true });
    window.addEventListener('touchmove', onTouchMove, { passive: true });
    document.addEventListener('mouseleave', onPointerLeave, { passive: true });
    document.addEventListener('click', onDocClick);

    var offTheme = onThemeChange(function (nextMode) {
      applyLightRig(nextMode);
      applyMaterialPreset(assembly, presetKey, nextMode);
      if (typeof cfg.onThemeChange === 'function') cfg.onThemeChange(nextMode);
    });

    // Raycaster & scratch vectors for 2D mouse -> 3D curved depth shell mapping
    var raycaster = new THREE.Raycaster();
    var ndc = new THREE.Vector2();
    var depthPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
    var hitPt = new THREE.Vector3();
    var projVec = new THREE.Vector3();

    var magneticSelector = cfg.magneticSelector || '.slab';
    var magneticStageSelector = cfg.magneticStageSelector || '.slab-stage';
    var magneticPull = cfg.magneticStrength !== undefined ? cfg.magneticStrength : 0.34;
    var yieldFrontOnHover = cfg.yieldFrontOnHover !== false;

    function findSlabAt(px, py) {
      var els = document.querySelectorAll(magneticSelector);
      var best = null;
      var bestZ = -Infinity;
      for (var i = 0; i < els.length; i++) {
        var el = els[i];
        var r = el.getBoundingClientRect();
        if (r.width < 4 || r.height < 4) continue;
        if (!pointInRect(px, py, r)) continue;
        var zOrder = el.getAttribute('data-plane') === 'front' ? 2 : 1;
        if (zOrder >= bestZ) {
          bestZ = zOrder;
          var stEl = el.querySelector(magneticStageSelector);
          var sr = stEl ? stEl.getBoundingClientRect() : null;
          best = {
            el: el,
            id: el.getAttribute('data-id') || el.getAttribute('data-entry') || el.id || null,
            plane: el.getAttribute('data-plane') || 'back',
            stageCenter: sr && sr.width > 4
              ? { x: (sr.left + sr.right) * 0.5, y: (sr.top + sr.bottom) * 0.5 }
              : { x: (r.left + r.right) * 0.5, y: r.top + r.height * 0.42 }
          };
        }
      }
      return best;
    }

    function updateHoverClasses(nextEl) {
      if (_lastHoverEl && _lastHoverEl !== nextEl) {
        _lastHoverEl.classList.remove('is-robot-focus');
        if (yieldFrontOnHover && _lastHoverEl.getAttribute('data-plane') === 'front') {
          _lastHoverEl.style.zIndex = '';
        }
      }
      if (nextEl && nextEl !== _lastHoverEl) {
        nextEl.classList.add('is-robot-focus');
        // Front-plane cards smoothly yield behind the 3D robot on hover so
        // the metallic arm glides over and casts a real shadow across it!
        if (yieldFrontOnHover && nextEl.getAttribute('data-plane') === 'front') {
          nextEl.style.zIndex = '14';
        }
      }
      if (nextEl !== _lastHoverEl) {
        _lastHoverEl = nextEl;
        if (typeof cfg.onHoverSlabChange === 'function') cfg.onHoverSlabChange(nextEl, hoverState);
      }
    }

    /**
     * Map screen (sx, sy) via camera ray intersection onto a gently curved 3D
     * depth shell so tz arcs naturally between -0.16 and +0.20.
     */
    function screenToCurvedShell(sx, sy, planeHint, hoverStrength) {
      ndc.set((sx / Math.max(1, w)) * 2 - 1, -(sy / Math.max(1, h)) * 2 + 1);
      raycaster.setFromCamera(ndc, camera);
      // Estimate target z shell based on horizontal sweep and hovered card plane
      var sweepZ = 0.04 + 0.14 * Math.cos(ndc.x * 1.15) - 0.11 * Math.sin(ndc.x * 0.72 + ndc.y * 0.55);
      if (hoverStrength > 0.001) {
        var cardZ = planeHint === 'front' ? 0.19 : -0.12;
        sweepZ = lerp(sweepZ, cardZ, hoverStrength * 0.62);
      }
      var targetZ = clamp(sweepZ, -0.16, 0.20);
      depthPlane.constant = -targetZ;
      if (raycaster.ray.intersectPlane(depthPlane, hitPt)) {
        return { x: hitPt.x, y: hitPt.y, z: targetZ };
      }
      return { x: 0, y: 0.78, z: targetZ };
    }

    syncButtons();

    var rafId = 0;
    var destroyed = false;
    var prevTime = performance.now();

    function animate(now) {
      if (destroyed) return;
      var dt = clamp((now - prevTime) / 1000, 0.001, 0.05);
      prevTime = now;

      if (parallaxCtrl) parallaxCtrl.update(dt);

      // Smooth damped camera preset transitions
      var camAlpha = 1 - Math.exp(-5.4 * dt);
      curCamPos.lerp(tgtCamPos, camAlpha);
      curCamLook.lerp(tgtCamLook, camAlpha);
      if (Math.abs(tgtCamFov - curCamFov) > 0.01) {
        curCamFov = lerp(curCamFov, tgtCamFov, camAlpha);
        camera.fov = curCamFov;
        camera.updateProjectionMatrix();
      }
      camera.position.copy(curCamPos);
      camera.lookAt(curCamLook);

      // Hover & magnetic card focus
      var hit = (motionMode === 'mouse' && pointer.active && pointer.inside)
        ? findSlabAt(pointer.x, pointer.y)
        : null;
      var ramp = dt / 0.20;
      if (hit) {
        hoverState.el = hit.el;
        hoverState.id = hit.id;
        hoverState.plane = hit.plane;
        hoverState.stageCenter = hit.stageCenter;
        hoverState.strength = Math.min(1, hoverState.strength + ramp);
      } else {
        hoverState.strength = Math.max(0, hoverState.strength - ramp);
        if (hoverState.strength <= 0.001) {
          hoverState.el = null;
          hoverState.id = null;
          hoverState.plane = null;
          hoverState.stageCenter = null;
        }
      }
      var easedMag = smoothstep(hoverState.strength);

      var target3D = null;
      if (motionMode === 'mouse') {
        if (pointer.active) {
          var sx = pointer.x;
          var sy = pointer.y;
          if (hoverState.stageCenter && easedMag > 0.001) {
            sx = lerp(sx, hoverState.stageCenter.x, clamp(magneticPull * easedMag, 0, 0.8));
            sy = lerp(sy, hoverState.stageCenter.y, clamp(magneticPull * easedMag, 0, 0.8));
          }
          target3D = screenToCurvedShell(sx, sy, hoverState.plane, easedMag);
        } else {
          // Living gentle spatial breathing before first pointer move
          var breath = motionState.t * 0.95;
          var bTip = evalSpatialTip(
            initU[0] + 0.08 * Math.sin(breath),
            initU[1] + 0.06 * Math.cos(breath * 0.8),
            initU[2] - 0.12 * Math.sin(breath * 1.1),
            initU[3] + 0.09 * Math.sin(breath * 0.7)
          );
          target3D = { x: bTip[0], y: bTip[1], z: bTip[2] };
        }
      }

      stepSpatialMotion(motionState, dt, motionMode, target3D);
      var tipWorld = assembly.update(
        motionState.u[0],
        motionState.u[1],
        motionState.u[2],
        motionState.u[3],
        motionState.t
      );

      // Project 3D tip onto viewport coordinates for living card watermark breath
      projVec.copy(tipWorld).project(camera);
      var tipScreen = {
        x: (projVec.x * 0.5 + 0.5) * w,
        y: (-projVec.y * 0.5 + 0.5) * h,
        z: projVec.z
      };

      // In auto mode, gently highlight the card under the wandering tip
      if (motionMode === 'auto') {
        var autoHit = findSlabAt(tipScreen.x, tipScreen.y);
        if (autoHit) {
          hoverState.el = autoHit.el;
          hoverState.id = autoHit.id;
          hoverState.plane = autoHit.plane;
          hoverState.stageCenter = autoHit.stageCenter;
          hoverState.strength = Math.min(1, hoverState.strength + ramp);
        }
      }

      updateHoverClasses(hoverState.el);

      renderer.render(scene, camera);

      if (typeof cfg.onFrame === 'function') {
        cfg.onFrame({
          w: w,
          h: h,
          dt: dt,
          t: motionState.t,
          mode: motionMode,
          themeMode: _themeMode,
          cameraKey: cameraKey,
          presetKey: presetKey,
          u: motionState.u,
          tipWorld: [tipWorld.x, tipWorld.y, tipWorld.z],
          tipScreen: tipScreen,
          hoverSlab: {
            el: hoverState.el,
            id: hoverState.id,
            strength: easedMag
          }
        });
      }

      rafId = window.requestAnimationFrame(animate);
    }

    rafId = window.requestAnimationFrame(animate);

    var api = {
      scene: scene,
      camera: camera,
      renderer: renderer,
      assembly: assembly,
      getMotionMode: function () { return motionMode; },
      setMotionMode: setMotionMode,
      toggleMotionMode: function () { return setMotionMode(motionMode === 'auto' ? 'mouse' : 'auto'); },
      getCameraPreset: function () { return cameraKey; },
      setCameraPreset: setCameraPreset,
      getPreset: function () { return presetKey; },
      setPreset: setPreset,
      getThemeMode: getThemeMode,
      setTheme: setTheme,
      toggleTheme: toggleTheme,
      resize: resize,
      parallax: parallaxCtrl,
      destroy: function () {
        destroyed = true;
        if (rafId) window.cancelAnimationFrame(rafId);
        window.removeEventListener('resize', resize);
        window.removeEventListener('mousemove', onPointerMove);
        window.removeEventListener('touchstart', onTouchMove);
        window.removeEventListener('touchmove', onTouchMove);
        document.removeEventListener('mouseleave', onPointerLeave);
        document.removeEventListener('click', onDocClick);
        offTheme();
        if (parallaxCtrl) parallaxCtrl.destroy();
        assembly.dispose();
        envLight.dispose();
        envDark.dispose();
        wallShadowMesh.geometry.dispose();
        wallShadowMat.dispose();
        floorShadowMesh.geometry.dispose();
        floorShadowMat.dispose();
        renderer.dispose();
      }
    };

    return api;
  }

  // Boot theme immediately when loaded in browser to prevent FOUC
  if (hasWindow()) {
    _themeMode = resolveInitialTheme();
    applyThemeDom(_themeMode);
  }

  // ---------------------------------------------------------------------------
  // Public API on window.Continuum3D
  // ---------------------------------------------------------------------------

  global.Continuum3D = {
    L: L,
    L1: L1,
    L2: L2,
    MAX_THETA1: MAX_THETA1,
    MAX_THETA2: MAX_THETA2,
    SEC1_ANGLES: SEC1_ANGLES,
    SEC2_ANGLES: SEC2_ANGLES,
    TENDON_ANGLES: TENDON_ANGLES,
    PRESETS: PRESETS,
    CAMERA_PRESETS: CAMERA_PRESETS,

    evalSpatialFrameAt: evalSpatialFrameAt,
    evalSpatialTip: evalSpatialTip,
    evalSpatialPCC: evalSpatialPCC,
    solveSpatialIK: solveSpatialIK,
    createSpatialMotionState: createSpatialMotionState,
    stepSpatialMotion: stepSpatialMotion,

    createStudioEnv: createStudioEnv,
    buildRobotAssembly: buildRobotAssembly,
    applyMaterialPreset: applyMaterialPreset,
    mount3DFusionApp: mount3DFusionApp,

    getThemeMode: getThemeMode,
    setTheme: setTheme,
    toggleTheme: toggleTheme
  };
})(typeof window !== 'undefined' ? window : globalThis);
