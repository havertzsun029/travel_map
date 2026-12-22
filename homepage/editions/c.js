(function () {
      'use strict';

      var canvas = document.getElementById('stage');
      var fallbackEl = document.getElementById('fallback');
      var railThumb = document.getElementById('rail-thumb');
      var railTrack = document.getElementById('rail-track');
      var scrollHint = document.getElementById('scroll-hint');
      var railTicks = document.querySelectorAll('.rail-tick');

      if (!window.THREE || !window.IndustrialRobot) {
        fallbackEl.classList.add('is-visible');
        return;
      }

      var THREE = window.THREE;
      var IR = window.IndustrialRobot;

      var FRONT_HINGE_Z = 0.46;
      var REAR_HINGE_Z = -0.54;
      var BENCH_WIDTH = 3.2;
      var BENCH_Z_FRONT = 0.85;
      var BENCH_Z_CURVE_START = -1.05;
      var CURVE_RADIUS = 0.62;
      var WALL_TOP_Y = 2.40;

      // -----------------------------------------------------------------------
      // State & Portal / Modal Controllers
      // -----------------------------------------------------------------------

      var state = {
        preset: window.sitePreset || 'chrome-steel',
        themeMode: 'dark',
        interactionMode: 'mouse',
        robotVisible: true,
        scrollTarget: 0.0,
        scrollCurrent: 0.0,
        hoveredId: null,
        hasScrolled: false
      };

      var modal = IR.createModalController({ theme: 'dark' });

      function getEntryById(id) {
        for (var i = 0; i < IR.SITE_ENTRIES.length; i++) {
          if (IR.SITE_ENTRIES[i].id === id) return IR.SITE_ENTRIES[i];
        }
        return IR.SITE_ENTRIES[0];
      }

      function bindSrButtons() {
        var btns = document.querySelectorAll('[data-sr-entry]');
        for (var i = 0; i < btns.length; i++) {
          btns[i].addEventListener('click', function () {
            var id = this.getAttribute('data-sr-entry');
            if (modal) modal.openCardPreview(getEntryById(id));
          });
        }
      }
      bindSrButtons();

      // -----------------------------------------------------------------------
      // Renderer & Scene
      // -----------------------------------------------------------------------

      var renderer;
      try {
        renderer = new THREE.WebGLRenderer({
          canvas: canvas,
          antialias: true,
          alpha: false,
          powerPreference: 'high-performance'
        });
      } catch (_) {
        fallbackEl.classList.add('is-visible');
        return;
      }

      var maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy ? renderer.capabilities.getMaxAnisotropy() : 1);
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setClearColor(0x000000, 1.0);
      renderer.outputEncoding = THREE.sRGBEncoding;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.06;
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;

      var scene = new THREE.Scene();

      var camera = new THREE.PerspectiveCamera(35, 1, 0.08, 40);
      camera.position.set(0, 0.72, 2.40);
      camera.lookAt(0, 0.44, -0.04);

      // Dedicated Leica monochrome PMREM environment & light rig affecting ONLY PBR robot
      var envRT = IR.createIndustrialEnv(THREE, renderer, state.themeMode);
      scene.environment = envRT.texture;
      var lightRig = IR.createRobotLightRig(THREE, scene, state.themeMode);

      // Hyper-real industrial continuum robot fixed at world origin (0, 0, 0)
      var robot = IR.buildRobotAssembly(THREE, state.preset, state.themeMode);
      robot.root.position.set(0, 0, 0);
      scene.add(robot.root);

      var motion = IR.createSpatialMotionState([0.28, 0.14, -0.52, -0.22]);

      // -----------------------------------------------------------------------
      // Continuous Curved Pure-White Mathematical Grid Bench (Unlit Shader)
      // -----------------------------------------------------------------------

      function buildCurvedGridBench() {
        var segX = 48;
        var flatLen = BENCH_Z_FRONT - BENCH_Z_CURVE_START; // 1.90
        var curveLen = CURVE_RADIUS * Math.PI * 0.5;       // 0.9739
        var wallLen = WALL_TOP_Y - CURVE_RADIUS;           // 1.78
        var totalLen = flatLen + curveLen + wallLen;

        var segFlat = 38;
        var segCurve = 32;
        var segWall = 26;
        var rows = segFlat + segCurve + segWall;

        var positions = [];
        var uvs = [];
        var indices = [];

        var profile = [];
        var i;
        for (i = 0; i <= segFlat; i++) {
          var tf = i / segFlat;
          var zf = IR.lerp(BENCH_Z_FRONT, BENCH_Z_CURVE_START, tf);
          // Exact arc-length coordinate anchored so s = 0.00 sits EXACTLY at FRONT_HINGE_Z (+0.46)
          // and s = 1.00 sits EXACTLY at REAR_HINGE_Z (-0.54)
          profile.push({ y: 0.0, z: zf, s: FRONT_HINGE_Z - zf });
        }
        var sCurveStart = FRONT_HINGE_Z - BENCH_Z_CURVE_START; // 1.51
        for (i = 1; i <= segCurve; i++) {
          var tc = i / segCurve;
          var ang = tc * Math.PI * 0.5;
          var yc = CURVE_RADIUS * (1.0 - Math.cos(ang));
          var zc = BENCH_Z_CURVE_START - CURVE_RADIUS * Math.sin(ang);
          profile.push({ y: yc, z: zc, s: sCurveStart + CURVE_RADIUS * ang });
        }
        var sWallStart = sCurveStart + curveLen;
        var zWall = BENCH_Z_CURVE_START - CURVE_RADIUS;
        for (i = 1; i <= segWall; i++) {
          var tw = i / segWall;
          var yw = IR.lerp(CURVE_RADIUS, WALL_TOP_Y, tw);
          profile.push({ y: yw, z: zWall, s: sWallStart + (yw - CURVE_RADIUS) });
        }

        for (var r = 0; r <= rows; r++) {
          var pr = profile[r];
          for (var c = 0; c <= segX; c++) {
            var tx = c / segX;
            var x = (tx - 0.5) * BENCH_WIDTH;
            positions.push(x, pr.y, pr.z);
            uvs.push(x, pr.s);
          }
        }

        var stride = segX + 1;
        for (r = 0; r < rows; r++) {
          for (c = 0; c < segX; c++) {
            var a = r * stride + c;
            var b = a + 1;
            var d = a + stride;
            var e = d + 1;
            indices.push(a, b, d);
            indices.push(b, e, d);
          }
        }

        var geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
        geo.setIndex(indices);
        geo.computeVertexNormals();

        var mat = new THREE.ShaderMaterial({
          transparent: true,
          depthWrite: true,
          side: THREE.FrontSide,
          extensions: { derivatives: true },
          uniforms: {
            uMinorPitch: { value: 0.10 },
            uMajorPitch: { value: 0.20 },
            uBenchHalfW: { value: BENCH_WIDTH * 0.5 },
            uFrontZ: { value: BENCH_Z_FRONT },
            uWallTopY: { value: WALL_TOP_Y },
            uFrontHingePulse: { value: 0.44 },
            uRearHingePulse: { value: 0.38 }
          },
          vertexShader: [
            'varying vec2 vGrid;',
            'varying vec3 vWorldPos;',
            'void main() {',
            '  vGrid = uv;',
            '  vec4 wp = modelMatrix * vec4(position, 1.0);',
            '  vWorldPos = wp.xyz;',
            '  gl_Position = projectionMatrix * viewMatrix * wp;',
            '}'
          ].join('\n'),
          fragmentShader: [
            'uniform float uMinorPitch;',
            'uniform float uMajorPitch;',
            'uniform float uBenchHalfW;',
            'uniform float uFrontZ;',
            'uniform float uWallTopY;',
            'uniform float uFrontHingePulse;',
            'uniform float uRearHingePulse;',
            'varying vec2 vGrid;',
            'varying vec3 vWorldPos;',
            '',
            'float gridLine(float coord, float pitch, float widthPx) {',
            '  float g = coord / pitch;',
            '  float fw = max(fwidth(g), 1e-5);',
            '  float d = abs(fract(g - 0.5) - 0.5) / fw;',
            '  return 1.0 - smoothstep(0.0, widthPx, d);',
            '}',
            '',
            'float datumLine(float coord, float targetVal, float widthPx) {',
            '  float fw = max(fwidth(coord), 1e-5);',
            '  float d = abs(coord - targetVal) / fw;',
            '  return 1.0 - smoothstep(0.0, widthPx, d);',
            '}',
            '',
            'void main() {',
            '  float minorX = gridLine(vGrid.x, uMinorPitch, 1.15);',
            '  float minorZ = gridLine(vGrid.y, uMinorPitch, 1.15);',
            '  float minor = max(minorX, minorZ);',
            '',
            '  float majorX = gridLine(vGrid.x, uMajorPitch, 1.25);',
            '  float majorZ = gridLine(vGrid.y, uMajorPitch, 1.25);',
            '  float major = max(majorX, majorZ);',
            '',
            '  // Exact front (s = 0.0 -> z = +0.46) and rear (s = 1.0 -> z = -0.54) hinge lines',
            '  float hingeFront = datumLine(vGrid.y, 0.0, 1.35);',
            '  float hingeRear = datumLine(vGrid.y, 1.0, 1.35);',
            '',
            '  float alpha = minor * 0.13;',
            '  alpha = max(alpha, major * 0.25);',
            '  alpha = max(alpha, hingeFront * uFrontHingePulse);',
            '  alpha = max(alpha, hingeRear * uRearHingePulse);',
            '',
            '  // Subtle smooth perimeter fade (every smoothstep strictly edge0 < edge1)',
            '  float edgeX = 1.0 - smoothstep(uBenchHalfW * 0.68, uBenchHalfW * 0.99, abs(vWorldPos.x));',
            '  float edgeFront = 1.0 - smoothstep(uFrontZ - 0.14, uFrontZ, vWorldPos.z);',
            '  float edgeTop = 1.0 - smoothstep(1.05, uWallTopY - 0.06, vWorldPos.y);',
            '  float mask = edgeX * edgeFront * edgeTop;',
            '',
            '  float lum = alpha * mask;',
            '  if (lum < 0.004) discard;',
            '  gl_FragColor = vec4(1.0, 1.0, 1.0, lum);',
            '}'
          ].join('\n')
        });

        var mesh = new THREE.Mesh(geo, mat);
        mesh.name = 'CurvedGridBench';
        mesh.renderOrder = 1;
        return mesh;
      }

      var gridBench = buildCurvedGridBench();
      scene.add(gridBench);

      // Crisp 1px white square grid cell marker anchoring the steel robot base at (0, 0, 0)
      function buildRobotBaseMarker() {
        var grp = new THREE.Group();
        var s = 0.10; // 0.20 × 0.20 datum cell centered at (0, 0, 0)
        var y = 0.0014;
        var sqPts = [
          new THREE.Vector3(-s, y, -s),
          new THREE.Vector3( s, y, -s),
          new THREE.Vector3( s, y,  s),
          new THREE.Vector3(-s, y,  s),
          new THREE.Vector3(-s, y, -s)
        ];
        var sqGeo = new THREE.BufferGeometry().setFromPoints(sqPts);
        var sqMat = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.78 });
        grp.add(new THREE.Line(sqGeo, sqMat));

        // 4 razor-thin cardinal tick marks outside plinth flange
        var tickPts = [
          new THREE.Vector3( 0.082, y, 0), new THREE.Vector3( 0.114, y, 0),
          new THREE.Vector3(-0.082, y, 0), new THREE.Vector3(-0.114, y, 0),
          new THREE.Vector3(0, y,  0.082), new THREE.Vector3(0, y,  0.114),
          new THREE.Vector3(0, y, -0.082), new THREE.Vector3(0, y, -0.114)
        ];
        var tickGeo = new THREE.BufferGeometry().setFromPoints(tickPts);
        var tickMat = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.56 });
        grp.add(new THREE.LineSegments(tickGeo, tickMat));

        // Crisp concentric alignment ring
        var ringPts = [];
        var segs = 64;
        var rad = 0.086;
        for (var i = 0; i <= segs; i++) {
          var a = (i / segs) * Math.PI * 2;
          ringPts.push(new THREE.Vector3(Math.cos(a) * rad, y, Math.sin(a) * rad));
        }
        var ringGeo = new THREE.BufferGeometry().setFromPoints(ringPts);
        var ringMat = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.24 });
        grp.add(new THREE.Line(ringGeo, ringMat));

        return grp;
      }
      var robotMarker = buildRobotBaseMarker();
      scene.add(robotMarker);

      // -----------------------------------------------------------------------
      // High-DPI Wim Crouwel Modular Origami Canvas Textures
      // -----------------------------------------------------------------------

      function drawTextAligned(ctx, text, x, y, align, baseline, font, color) {
        ctx.save();
        ctx.textAlign = align || 'left';
        ctx.textBaseline = baseline || 'top';
        ctx.font = font;
        ctx.fillStyle = color;
        ctx.fillText(text, x, y);
        ctx.restore();
      }

      function makeCardTexture(spec) {
        var W = 1024;
        var H = Math.round(W * (spec.h / spec.w));
        var c = document.createElement('canvas');
        c.width = W;
        c.height = H;
        var ctx = c.getContext('2d');
        ctx.clearRect(0, 0, W, H);

        var pad = 2;
        var iw = W - pad * 2;
        var ih = H - pad * 2;

        if (spec.id === 'travel') {
          // Open 4×2 transparent wireframe grid leaf — steel robot shines cleanly through cells
          var cols = 4, rows = 2;
          var cw = iw / cols, rh = ih / rows;

          // Subtle crisp black backing only behind copy cells for razor contrast
          ctx.fillStyle = 'rgba(0, 0, 0, 0.44)';
          ctx.fillRect(pad, pad + rh, cw * 2, rh);
          ctx.fillStyle = 'rgba(0, 0, 0, 0.30)';
          ctx.fillRect(pad + cw, pad, cw * 3, rh);

          // Pure white geometric corner block [0,0] (silent Swiss grid accent)
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(pad, pad, cw, rh * 0.30);

          // Bold Wim Crouwel modular title across [1..3, 0]
          drawTextAligned(ctx, 'TRAVEL', pad + cw + 28, pad + rh * 0.54, 'left', 'middle', '700 132px "Helvetica Neue","Arial",sans-serif', '#FFFFFF');

          // Lower-left bilingual description
          drawTextAligned(ctx, '旅行地图', pad + 26, pad + rh + 54, 'left', 'top', '700 58px "PingFang SC","Microsoft YaHei",sans-serif', '#FFFFFF');
          drawTextAligned(ctx, '行程规划 · 路线编辑 · 多人协作', pad + 26, pad + rh + 138, 'left', 'top', '400 28px "PingFang SC","Microsoft YaHei",sans-serif', 'rgba(255,255,255,0.82)');

          // Lower-right inverted solid white action block [2..3, 1]
          var bx = pad + cw * 2 + 18;
          var by = pad + rh + 22;
          var bw = cw * 2 - 36;
          var bh = rh - 44;
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(bx, by, bw, bh);
          drawTextAligned(ctx, '登录使用 ↗', bx + bw * 0.5, by + bh * 0.5, 'center', 'middle', '700 48px "PingFang SC","Microsoft YaHei",sans-serif', '#000000');

          // Crisp 4×2 hairline grid dividers
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
          ctx.lineWidth = 2;
          for (var gx = 1; gx < cols; gx++) {
            var lx = pad + cw * gx;
            ctx.beginPath(); ctx.moveTo(lx, pad); ctx.lineTo(lx, pad + ih); ctx.stroke();
          }
          ctx.beginPath(); ctx.moveTo(pad, pad + rh); ctx.lineTo(pad + iw, pad + rh); ctx.stroke();

          // Outer razor border
          ctx.strokeStyle = '#FFFFFF';
          ctx.lineWidth = 4;
          ctx.strokeRect(pad, pad, iw, ih);

        } else if (spec.id === 'notes') {
          // Open 3×3 wireframe leaf with bold diagonal construction line
          var nC = 3, nR = 3;
          var ncw = iw / nC, nrh = ih / nR;

          ctx.fillStyle = 'rgba(0, 0, 0, 0.42)';
          ctx.fillRect(pad, pad + nrh, iw, nrh);
          ctx.fillStyle = 'rgba(0, 0, 0, 0.54)';
          ctx.fillRect(pad, pad + nrh * 2, iw, nrh);

          // Hairline 3×3 grid
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.46)';
          ctx.lineWidth = 2;
          for (var ci = 1; ci < nC; ci++) {
            ctx.beginPath(); ctx.moveTo(pad + ncw * ci, pad); ctx.lineTo(pad + ncw * ci, pad + ih); ctx.stroke();
          }
          for (var ri = 1; ri < nR; ri++) {
            ctx.beginPath(); ctx.moveTo(pad, pad + nrh * ri); ctx.lineTo(pad + iw, pad + nrh * ri); ctx.stroke();
          }

          // Signature bold diagonal geometric line (bottom-left -> top-right)
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.88)';
          ctx.lineWidth = 5;
          ctx.beginPath();
          ctx.moveTo(pad, pad + ih);
          ctx.lineTo(pad + iw, pad);
          ctx.stroke();

          // Silent solid white geometric corner accent at top-left
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(pad, pad, 76, 28);

          // Crosshair node inside cell [2, 0]
          var cx = pad + ncw * 2.5, cy = pad + nrh * 0.5;
          ctx.strokeStyle = 'rgba(255,255,255,0.78)';
          ctx.lineWidth = 2;
          ctx.beginPath(); ctx.moveTo(cx - 22, cy); ctx.lineTo(cx + 22, cy); ctx.stroke();
          ctx.beginPath(); ctx.moveTo(cx, cy - 22); ctx.lineTo(cx, cy + 22); ctx.stroke();

          // Bold modular title
          drawTextAligned(ctx, 'NOTES', pad + 32, pad + nrh * 1.50, 'left', 'middle', '700 138px "Helvetica Neue","Arial",sans-serif', '#FFFFFF');

          // Lower details
          drawTextAligned(ctx, '个人知识库', pad + 32, pad + nrh * 2 + 44, 'left', 'top', '700 54px "PingFang SC","Microsoft YaHei",sans-serif', '#FFFFFF');
          drawTextAligned(ctx, '方法推导 · 笔记沉淀', pad + 32, pad + nrh * 2 + 126, 'left', 'top', '400 30px "PingFang SC","Microsoft YaHei",sans-serif', 'rgba(255,255,255,0.82)');

          // Crisp hairline status box bottom-right
          var stW = 192, stH = 56;
          var stX = pad + iw - stW - 24, stY = pad + ih - stH - 24;
          ctx.fillStyle = '#000000';
          ctx.fillRect(stX, stY, stW, stH);
          ctx.strokeStyle = '#FFFFFF';
          ctx.lineWidth = 2.5;
          ctx.strokeRect(stX, stY, stW, stH);
          drawTextAligned(ctx, '筹备中 →', stX + stW * 0.5, stY + stH * 0.5, 'center', 'middle', '600 24px "PingFang SC","Microsoft YaHei",sans-serif', '#FFFFFF');

          ctx.strokeStyle = '#FFFFFF';
          ctx.lineWidth = 4;
          ctx.strokeRect(pad, pad, iw, ih);

        } else if (spec.id === 'tools') {
          // Horizontal 4×1 open folded grid strip rising off-center right (x = +0.46)
          var tCols = 4;
          var tcw = iw / tCols;

          ctx.fillStyle = 'rgba(0, 0, 0, 0.54)';
          ctx.fillRect(pad + tcw, pad, tcw * 3, ih);

          // Solid white geometric accent cell [0] with crisp black L-bracket motif
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(pad, pad, tcw, ih);
          ctx.strokeStyle = '#000000';
          ctx.lineWidth = 6;
          ctx.beginPath();
          ctx.moveTo(pad + tcw * 0.34, pad + ih * 0.28);
          ctx.lineTo(pad + tcw * 0.34, pad + ih * 0.72);
          ctx.lineTo(pad + tcw * 0.76, pad + ih * 0.72);
          ctx.stroke();

          // Middle 2 cells: pure bilingual modular typography
          drawTextAligned(ctx, 'TOOLS', pad + tcw + 36, pad + ih * 0.37, 'left', 'middle', '700 112px "Helvetica Neue","Arial",sans-serif', '#FFFFFF');
          drawTextAligned(ctx, '个人工具', pad + tcw + 36, pad + ih * 0.76, 'left', 'middle', '700 42px "PingFang SC","Microsoft YaHei",sans-serif', '#FFFFFF');

          // Right cell: subtle drafting tick ruler + concise status
          var rx = pad + tcw * 3;
          for (var tk = 1; tk < 6; tk++) {
            var tx = rx + (tcw / 6) * tk;
            var th = (tk % 2 === 0) ? 28 : 14;
            ctx.strokeStyle = 'rgba(255,255,255,0.72)';
            ctx.lineWidth = 2;
            ctx.beginPath(); ctx.moveTo(tx, pad + 2); ctx.lineTo(tx, pad + th); ctx.stroke();
          }
          drawTextAligned(ctx, '筹备中', rx + tcw * 0.5, pad + ih * 0.56, 'center', 'middle', '600 32px "PingFang SC","Microsoft YaHei",sans-serif', 'rgba(255,255,255,0.82)');

          ctx.strokeStyle = 'rgba(255,255,255,0.58)';
          ctx.lineWidth = 2;
          for (var ti = 1; ti < tCols; ti++) {
            ctx.beginPath(); ctx.moveTo(pad + tcw * ti, pad); ctx.lineTo(pad + tcw * ti, pad + ih); ctx.stroke();
          }
          ctx.strokeStyle = '#FFFFFF';
          ctx.lineWidth = 4;
          ctx.strokeRect(pad, pad, iw, ih);

        } else if (spec.id === 'research') {
          // Solid PURE #FFFFFF folded architectural sheet with #000000 grid hairlines
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, W, H);

          var rC = 3, rR = 3;
          var rcw = iw / rC, rrh = ih / rR;

          ctx.strokeStyle = 'rgba(0, 0, 0, 0.22)';
          ctx.lineWidth = 2;
          for (var rci = 1; rci < rC; rci++) {
            ctx.beginPath(); ctx.moveTo(pad + rcw * rci, pad); ctx.lineTo(pad + rcw * rci, pad + ih); ctx.stroke();
          }
          for (var rri = 1; rri < rR; rri++) {
            ctx.beginPath(); ctx.moveTo(pad, pad + rrh * rri); ctx.lineTo(pad + iw, pad + rrh * rri); ctx.stroke();
          }

          // Top-left silent solid black modular accent bar
          ctx.fillStyle = '#000000';
          ctx.fillRect(pad, pad, rcw * 0.48, rrh * 0.20);

          // Crisp geometric continuum-arc kinematic diagram in top-right cell [2, 0]
          var ox = pad + rcw * 2.18, oy = pad + rrh * 0.84;
          ctx.strokeStyle = '#000000';
          ctx.lineWidth = 4;
          ctx.beginPath();
          ctx.moveTo(ox, oy);
          ctx.bezierCurveTo(ox + 18, oy - 110, ox + 115, oy - 140, ox + 190, oy - 180);
          ctx.stroke();
          // Backbone offset curves
          ctx.lineWidth = 2;
          ctx.strokeStyle = 'rgba(0,0,0,0.58)';
          ctx.beginPath();
          ctx.moveTo(ox - 18, oy);
          ctx.bezierCurveTo(ox, oy - 118, ox + 98, oy - 148, ox + 178, oy - 190);
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(ox + 18, oy);
          ctx.bezierCurveTo(ox + 36, oy - 102, ox + 132, oy - 130, ox + 202, oy - 168);
          ctx.stroke();
          // End effector node
          ctx.fillStyle = '#000000';
          ctx.beginPath(); ctx.arc(ox + 190, oy - 180, 9, 0, Math.PI * 2); ctx.fill();

          // Bold black modular title
          drawTextAligned(ctx, 'RESEARCH', pad + 32, pad + rrh * 1.48, 'left', 'middle', '700 124px "Helvetica Neue","Arial",sans-serif', '#000000');

          // High-contrast black / #222222 Chinese title & subtitle
          drawTextAligned(ctx, '连续体机器人研究', pad + 32, pad + rrh * 2 + 44, 'left', 'top', '700 50px "PingFang SC","Microsoft YaHei",sans-serif', '#000000');
          drawTextAligned(ctx, '空间运动学 · 多骨架构型', pad + 32, pad + rrh * 2 + 124, 'left', 'top', '500 30px "PingFang SC","Microsoft YaHei",sans-serif', '#222222');
          drawTextAligned(ctx, '筹备中', pad + iw - 32, pad + ih - 32, 'right', 'bottom', '600 24px "PingFang SC","Microsoft YaHei",sans-serif', '#222222');

          // Sharp black perimeter frame
          ctx.strokeStyle = '#000000';
          ctx.lineWidth = 4;
          ctx.strokeRect(pad, pad, iw, ih);

        } else if (spec.id === 'music') {
          // Solid PURE #000000 folded sheet with crisp white modular rhythmic ticks
          ctx.fillStyle = '#000000';
          ctx.fillRect(0, 0, W, H);

          var mC = 3, mR = 3;
          var mcw = iw / mC, mrh = ih / mR;

          // Subtle internal hairline rules
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
          ctx.lineWidth = 2;
          ctx.beginPath(); ctx.moveTo(pad, pad + mrh); ctx.lineTo(pad + iw, pad + mrh); ctx.stroke();
          ctx.beginPath(); ctx.moveTo(pad, pad + mrh * 2); ctx.lineTo(pad + iw, pad + mrh * 2); ctx.stroke();

          // Crisp modular Wim Crouwel rhythmic waveform bars spanning upper band
          var bars = 30;
          var bx0 = pad + 36;
          var bwTotal = iw - 72;
          var step = bwTotal / bars;
          ctx.fillStyle = '#FFFFFF';
          for (var bi = 0; bi < bars; bi++) {
            var phase = bi * 0.46;
            var amp = 0.22 + 0.72 * Math.abs(Math.sin(phase) * Math.cos(phase * 0.37));
            var bhVal = amp * (mrh * 0.62);
            var barX = bx0 + bi * step;
            var barY = pad + mrh * 0.50 - bhVal * 0.5;
            ctx.fillRect(barX, barY, Math.max(4, step * 0.48), bhVal);
          }

          // Bold white title
          drawTextAligned(ctx, 'MUSIC', pad + 32, pad + mrh * 1.50, 'left', 'middle', '700 138px "Helvetica Neue","Arial",sans-serif', '#FFFFFF');

          // Bottom band
          drawTextAligned(ctx, '音乐', pad + 32, pad + mrh * 2 + 44, 'left', 'top', '700 54px "PingFang SC","Microsoft YaHei",sans-serif', '#FFFFFF');
          drawTextAligned(ctx, '声景探索 · 听觉节律', pad + 32, pad + mrh * 2 + 128, 'left', 'top', '400 30px "PingFang SC","Microsoft YaHei",sans-serif', 'rgba(255,255,255,0.82)');
          drawTextAligned(ctx, '筹备中', pad + iw - 32, pad + ih - 32, 'right', 'bottom', '600 24px "PingFang SC","Microsoft YaHei",sans-serif', 'rgba(255,255,255,0.82)');

          ctx.strokeStyle = '#FFFFFF';
          ctx.lineWidth = 4;
          ctx.strokeRect(pad, pad, iw, ih);
        }

        var tex = new THREE.CanvasTexture(c);
        tex.encoding = THREE.sRGBEncoding;
        tex.anisotropy = maxAniso;
        tex.needsUpdate = true;
        return tex;
      }

      // -----------------------------------------------------------------------
      // 5 Hinged Origami Grid-Fold Entries
      // -----------------------------------------------------------------------

      var PANEL_SPECS = [
        {
          id: 'travel',
          hinge: 'front',
          hingeZ: FRONT_HINGE_Z,
          x: 0.46,
          w: 0.58,
          h: 0.36,
          baseY: 0.0,
          solid: false,
          liftEps: 0.0008,
          side: 'front',
          // Scroll timeline keyframes [scrollP, foldFactor] (0 = flat on floor, 1 = crisp 90 deg vertical)
          keys: [[0.00, 1.00], [0.36, 1.00], [0.62, 0.00], [1.00, 0.00]]
        },
        {
          id: 'notes',
          hinge: 'front',
          hingeZ: FRONT_HINGE_Z,
          x: -0.52,
          w: 0.42,
          h: 0.38,
          baseY: 0.0,
          solid: false,
          liftEps: 0.0006,
          side: 'front',
          // At scroll=0: ~52 deg half-unfolded; cleanly below elevated rear Research sheet
          keys: [[0.00, 0.58], [0.24, 1.00], [0.62, 1.00], [0.84, 0.00], [1.00, 0.00]]
        },
        {
          id: 'tools',
          hinge: 'front',
          hingeZ: FRONT_HINGE_Z,
          x: 0.46,
          w: 0.56,
          h: 0.28,
          baseY: 0.0,
          solid: false,
          liftEps: 0.0004,
          side: 'front',
          // Strictly folds upright ONLY after Travel folds flat down (scroll ∈ [0.68, 1.0]) — pedestal stays 100% clear
          keys: [[0.00, 0.00], [0.68, 0.00], [0.90, 1.00], [1.00, 1.00]]
        },
        {
          id: 'research',
          hinge: 'rear',
          hingeZ: REAR_HINGE_Z,
          x: -0.56,
          w: 0.50,
          h: 0.46,
          baseY: 0.24,
          solid: true,
          liftEps: 0.0005,
          side: 'back',
          keys: [[0.00, 1.00], [0.46, 1.00], [0.66, 0.52], [0.88, 1.00], [1.00, 1.00]]
        },
        {
          id: 'music',
          hinge: 'rear',
          hingeZ: REAR_HINGE_Z,
          x: 0.56,
          w: 0.46,
          h: 0.46,
          baseY: 0.24,
          solid: true,
          liftEps: 0.0005,
          side: 'back',
          keys: [[0.00, 0.72], [0.22, 1.00], [1.00, 1.00]]
        }
      ];

      function evalKeyframes(keys, p) {
        if (p <= keys[0][0]) return keys[0][1];
        for (var i = 0; i < keys.length - 1; i++) {
          var a = keys[i], b = keys[i + 1];
          if (p >= a[0] && p <= b[0]) {
            var span = b[0] - a[0];
            var t = span > 1e-6 ? (p - a[0]) / span : 0;
            return IR.lerp(a[1], b[1], IR.smoothstep(t));
          }
        }
        return keys[keys.length - 1][1];
      }

      function buildFoldedPanel(spec) {
        var entry = getEntryById(spec.id);
        var container = new THREE.Group();
        container.name = 'OrigamiEntry_' + spec.id;

        // 1. Cutout black void slot carved right on the tabletop grid underneath the panel footprint!
        // When rotation.x = -PI/2, local (x, +h, 0) lands at world (x, 0, hingeZ - h).
        var slotGroup = new THREE.Group();
        slotGroup.position.set(spec.x, 0.0012 + spec.liftEps * 0.25, spec.hingeZ);

        var slotFillGeo = new THREE.PlaneGeometry(spec.w - 0.003, spec.h - 0.003);
        slotFillGeo.rotateX(-Math.PI * 0.5);
        slotFillGeo.translate(0, 0, -spec.h * 0.5);
        var slotFillMat = new THREE.MeshBasicMaterial({
          color: 0x000000,
          transparent: true,
          opacity: 0.0,
          depthWrite: false
        });
        var slotFill = new THREE.Mesh(slotFillGeo, slotFillMat);
        slotFill.renderOrder = 2;
        slotGroup.add(slotFill);

        // Crisp 1px white cut-edge outline around the carved slot
        var hw = spec.w * 0.5;
        var slotLinePts = [
          new THREE.Vector3(-hw, 0.0002, 0),
          new THREE.Vector3(-hw, 0.0002, -spec.h),
          new THREE.Vector3( hw, 0.0002, -spec.h),
          new THREE.Vector3( hw, 0.0002, 0)
        ];
        var slotBorderGeo = new THREE.BufferGeometry().setFromPoints(slotLinePts);
        var slotBorderMat = new THREE.LineBasicMaterial({
          color: 0xffffff,
          transparent: true,
          opacity: 0.0
        });
        var slotBorder = new THREE.Line(slotBorderGeo, slotBorderMat);
        slotBorder.renderOrder = 3;
        slotGroup.add(slotBorder);

        // Subtle recessed diagonal tick inside the carved slot to emphasize physical fold cavity
        var diagPts = [
          new THREE.Vector3(-hw, 0.0002, -spec.h),
          new THREE.Vector3(-hw + 0.045, 0.0002, -spec.h + 0.045),
          new THREE.Vector3( hw, 0.0002, -spec.h),
          new THREE.Vector3( hw - 0.045, 0.0002, -spec.h + 0.045)
        ];
        var diagGeo = new THREE.BufferGeometry().setFromPoints(diagPts);
        var diagMat = new THREE.LineBasicMaterial({
          color: 0xffffff,
          transparent: true,
          opacity: 0.0
        });
        slotGroup.add(new THREE.LineSegments(diagGeo, diagMat));

        // Hairline 90-degree drafting quadrant arc on the outer side of the hinge showing fold geometry!
        var arcSide = spec.x >= 0 ? 1 : -1;
        var arcR = Math.min(0.11, spec.h * 0.30);
        var arcPts = [];
        var arcSegs = 24;
        for (var ai = 0; ai <= arcSegs; ai++) {
          var theta = (ai / arcSegs) * Math.PI * 0.5;
          arcPts.push(new THREE.Vector3(arcSide * hw, Math.sin(theta) * arcR, -Math.cos(theta) * arcR));
        }
        var arcGeo = new THREE.BufferGeometry().setFromPoints(arcPts);
        var arcMat = new THREE.LineBasicMaterial({
          color: 0xffffff,
          transparent: true,
          opacity: 0.0
        });
        var arcLine = new THREE.Line(arcGeo, arcMat);
        arcLine.renderOrder = 4;
        slotGroup.add(arcLine);

        // 2. Vertical architectural drafting risers (only visible on elevated rear sheets)
        var riserGroup = new THREE.Group();
        riserGroup.position.set(spec.x, 0.002, spec.hingeZ);
        var riserPts = [
          new THREE.Vector3(-hw, 0, 0), new THREE.Vector3(-hw, 1, 0),
          new THREE.Vector3( hw, 0, 0), new THREE.Vector3( hw, 1, 0)
        ];
        var riserGeo = new THREE.BufferGeometry().setFromPoints(riserPts);
        var riserMat = new THREE.LineBasicMaterial({
          color: 0xffffff,
          transparent: true,
          opacity: 0.0
        });
        var riserLines = new THREE.LineSegments(riserGeo, riserMat);
        riserLines.renderOrder = 6;
        riserGroup.add(riserLines);
        riserGroup.visible = (spec.baseY || 0) > 0;

        // 3. Pivot group positioned EXACTLY on the tabletop grid hinge line (+ elevated baseY)
        var pivot = new THREE.Group();
        pivot.position.set(spec.x, 0.002 + spec.liftEps, spec.hingeZ);
        pivot.rotation.x = -Math.PI * 0.5;

        var tex = makeCardTexture(spec);
        var cardGeo = new THREE.PlaneGeometry(spec.w, spec.h);
        cardGeo.translate(0, spec.h * 0.5, 0);

        var cardMat = new THREE.MeshBasicMaterial({
          map: tex,
          transparent: true,
          opacity: 1.0,
          side: THREE.DoubleSide,
          depthWrite: spec.solid
        });
        var cardMesh = new THREE.Mesh(cardGeo, cardMat);
        cardMesh.renderOrder = spec.hinge === 'front' ? 12 : 7;
        cardMesh.userData.entryId = spec.id;
        pivot.add(cardMesh);

        // Crisp 1px pure white hinge seam line strictly along the fold axis
        var seamGeo = new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(-hw, 0.0005, 0.001),
          new THREE.Vector3( hw, 0.0005, 0.001)
        ]);
        var seamMat = new THREE.LineBasicMaterial({
          color: 0xffffff,
          transparent: true,
          opacity: 0.65
        });
        var seamLine = new THREE.Line(seamGeo, seamMat);
        seamLine.renderOrder = 14;
        pivot.add(seamLine);

        // Outer crisp highlight frame shown subtly on hover
        var hoverPts = [
          new THREE.Vector3(-hw - 0.006, -0.002, 0.0018),
          new THREE.Vector3( hw + 0.006, -0.002, 0.0018),
          new THREE.Vector3( hw + 0.006, spec.h + 0.006, 0.0018),
          new THREE.Vector3(-hw - 0.006, spec.h + 0.006, 0.0018),
          new THREE.Vector3(-hw - 0.006, -0.002, 0.0018)
        ];
        var hoverGeo = new THREE.BufferGeometry().setFromPoints(hoverPts);
        var hoverMat = new THREE.LineBasicMaterial({
          color: 0xffffff,
          transparent: true,
          opacity: 0.0
        });
        var hoverFrame = new THREE.Line(hoverGeo, hoverMat);
        hoverFrame.renderOrder = 15;
        pivot.add(hoverFrame);

        container.add(slotGroup);
        container.add(riserGroup);
        container.add(pivot);
        scene.add(container);

        return {
          spec: spec,
          entry: entry,
          container: container,
          slotGroup: slotGroup,
          slotFillMat: slotFillMat,
          slotBorderMat: slotBorderMat,
          diagMat: diagMat,
          arcMat: arcMat,
          riserGroup: riserGroup,
          riserMat: riserMat,
          pivot: pivot,
          cardMesh: cardMesh,
          cardMat: cardMat,
          seamMat: seamMat,
          hoverMat: hoverMat,
          tex: tex,
          fold: evalKeyframes(spec.keys, 0),
          hoverAmt: 0,
          scaledX: spec.x,
          scaledW: spec.w,
          scaledH: spec.h,
          pScale: 1.0
        };
      }

      var panels = PANEL_SPECS.map(buildFoldedPanel);
      var raycastMeshes = panels.map(function (p) { return p.cardMesh; });

      // -----------------------------------------------------------------------
      // Responsive Camera & Exact Horizontal Margin Fit (Desktop + 390×844)
      // -----------------------------------------------------------------------

      var camBasePos = new THREE.Vector3(0, 0.72, 2.40);
      var camBaseLook = new THREE.Vector3(0, 0.44, -0.04);

      function updateResponsiveLayout() {
        var w = Math.max(1, window.innerWidth);
        var h = Math.max(1, window.innerHeight);
        var aspect = w / h;
        renderer.setSize(w, h, false);
        camera.aspect = aspect;

        var xScale = 1.0;
        var pScale = 1.0;

        if (aspect < 0.85) {
          camera.fov = 38;
          camBasePos.set(0, 0.78, 3.15);
          camBaseLook.set(0, 0.38, -0.04);
          // Dynamically fit front hinge panels comfortably inside narrow mobile viewport
          var tanHalf = Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5));
          var halfVisFront = (camBasePos.z - FRONT_HINGE_Z) * tanHalf * aspect * 0.92;
          // Desktop outermost front edge is Travel: 0.46 + 0.29 = 0.75
          var fit = IR.clamp(halfVisFront / 0.75, 0.42, 0.92);
          xScale = IR.clamp(fit * 0.86, 0.38, 0.86);
          pScale = IR.clamp(fit * 1.16, 0.56, 0.92);
          // Guarantee front-right Travel outer edge stays strictly inside visible frame
          var rightTravel = 0.46 * xScale + 0.29 * pScale;
          if (rightTravel > halfVisFront) {
            var corr = halfVisFront / rightTravel;
            xScale *= corr;
            pScale *= corr;
          }
        } else {
          camera.fov = 35;
          camBasePos.set(0, 0.72, 2.40);
          camBaseLook.set(0, 0.44, -0.04);
          if (aspect < 1.15) {
            var tMid = IR.clamp((aspect - 0.85) / 0.30, 0, 1);
            xScale = IR.lerp(0.86, 1.0, tMid);
            pScale = IR.lerp(0.88, 1.0, tMid);
          }
        }

        camera.updateProjectionMatrix();

        for (var i = 0; i < panels.length; i++) {
          var p = panels[i];
          p.scaledX = p.spec.x * xScale;
          p.scaledW = p.spec.w * pScale;
          p.scaledH = p.spec.h * pScale;
          p.pScale = pScale;
          p.pivot.position.x = p.scaledX;
          p.pivot.scale.set(pScale, pScale, 1);
          p.riserGroup.position.x = p.scaledX;
          p.slotGroup.position.x = p.scaledX;
          p.slotGroup.scale.set(pScale, pScale, pScale);
        }
      }

      updateResponsiveLayout();
      window.addEventListener('resize', updateResponsiveLayout);

      // -----------------------------------------------------------------------
      // Scroll, Touch Drag, Pointer Raycast & Click Handling
      // -----------------------------------------------------------------------

      var pointerNDC = new THREE.Vector2(99, 99);
      var pointerPx = { x: 0, y: 0 };
      var lastPointerMoveTime = -999;
      var raycaster = new THREE.Raycaster();
      var dragState = { active: false, startY: 0, lastY: 0, moved: 0, pointerId: null };

      function setScrollTarget(val) {
        state.scrollTarget = IR.clamp(val, 0, 1);
        if (state.scrollTarget > 0.03 && !state.hasScrolled) {
          state.hasScrolled = true;
          if (scrollHint) scrollHint.classList.add('is-hidden');
        }
      }

      function onWheel(ev) {
        if (modal && modal.isOpen()) return;
        ev.preventDefault();
        var dy = ev.deltaY;
        if (ev.deltaMode === 1) dy *= 28;
        else if (ev.deltaMode === 2) dy *= window.innerHeight * 0.8;
        setScrollTarget(state.scrollTarget + dy * 0.00058);
      }
      canvas.addEventListener('wheel', onWheel, { passive: false });

      function updateNDCFromClient(clientX, clientY) {
        var rect = canvas.getBoundingClientRect();
        pointerNDC.x = ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
        pointerNDC.y = -((clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1;
        pointerPx.x = clientX;
        pointerPx.y = clientY;
      }

      canvas.addEventListener('pointerdown', function (ev) {
        if (modal && modal.isOpen()) return;
        dragState.active = true;
        dragState.startY = ev.clientY;
        dragState.lastY = ev.clientY;
        dragState.moved = 0;
        dragState.pointerId = ev.pointerId;
        updateNDCFromClient(ev.clientX, ev.clientY);
        lastPointerMoveTime = performance.now() * 0.001;
      });

      window.addEventListener('pointermove', function (ev) {
        if (modal && modal.isOpen()) return;
        updateNDCFromClient(ev.clientX, ev.clientY);
        lastPointerMoveTime = performance.now() * 0.001;
        if (dragState.active && dragState.pointerId === ev.pointerId) {
          var dy = ev.clientY - dragState.lastY;
          dragState.lastY = ev.clientY;
          dragState.moved += Math.abs(dy);
          // Drag upward (negative dy) advances scroll forward
          if (dragState.moved > 4) {
            setScrollTarget(state.scrollTarget - dy * 0.0018);
          }
        }
      });

      window.addEventListener('pointerup', function (ev) {
        if (!dragState.active || dragState.pointerId !== ev.pointerId) return;
        var wasTap = dragState.moved < 9;
        dragState.active = false;
        dragState.pointerId = null;
        if (!wasTap || (modal && modal.isOpen())) return;

        updateNDCFromClient(ev.clientX, ev.clientY);
        var hit = pickActivePanel();
        if (hit) {
          var entry = hit.panel.entry;
          if (entry.id === 'travel' && entry.href) {
            window.open(entry.href, '_blank', 'noopener,noreferrer');
          } else if (modal) {
            modal.openCardPreview(entry);
          }
        }
      });

      canvas.addEventListener('pointerleave', function () {
        pointerNDC.set(99, 99);
        state.hoveredId = null;
      });

      window.addEventListener('keydown', function (ev) {
        var tag = ev.target && ev.target.tagName ? ev.target.tagName.toLowerCase() : '';
        if (tag === 'input' || tag === 'textarea' || tag === 'select' || (ev.target && ev.target.isContentEditable)) return;
        if (modal && modal.isOpen()) return;
        if ((ev.key === 'r' || ev.key === 'R') && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
          ev.preventDefault();
          applyRobotVisible(!state.robotVisible);
        } else if (ev.key === 'ArrowDown' || ev.key === 'PageDown') {
          ev.preventDefault();
          setScrollTarget(state.scrollTarget + 0.16);
        } else if (ev.key === 'ArrowUp' || ev.key === 'PageUp') {
          ev.preventDefault();
          setScrollTarget(state.scrollTarget - 0.16);
        } else if (ev.key === 'Home') {
          ev.preventDefault();
          setScrollTarget(0);
        } else if (ev.key === 'End') {
          ev.preventDefault();
          setScrollTarget(1);
        }
      });

      // Rail jump buttons
      for (var ti = 0; ti < railTicks.length; ti++) {
        railTicks[ti].addEventListener('click', function () {
          var j = parseFloat(this.getAttribute('data-jump'));
          if (Number.isFinite(j)) setScrollTarget(j);
        });
      }

      // -----------------------------------------------------------------------
      // Portal Bridge & Standard Controls Wiring
      // -----------------------------------------------------------------------

      var stdControls;
      var portalBridge;

      function emitCurrentState() {
        var payload = {
          preset: state.preset,
          mode: state.interactionMode,
          theme: state.themeMode,
          robotVisible: state.robotVisible,
          scroll: state.scrollCurrent
        };
        if (stdControls) stdControls.syncUI({ preset: state.preset, mode: state.themeMode, robotVisible: state.robotVisible });
        var rBtn = document.querySelector('[data-toggle-robot]');
        if (rBtn) rBtn.textContent = state.robotVisible ? '隐藏机械臂' : '显示机械臂';
        if (portalBridge) portalBridge.emitState(payload);
        return payload;
      }

      function applyPreset(presetKey) {
        if (!IR.PRESETS[presetKey]) return;
        state.preset = presetKey;
        robot.applyPreset(presetKey, state.themeMode);
        emitCurrentState();
      }

      function applyMode(nextMode) {
        if (nextMode === 'mouse' || nextMode === 'auto') {
          state.interactionMode = nextMode;
        } else if (nextMode === 'dark' || nextMode === 'light') {
          state.themeMode = nextMode;
          if (envRT && envRT.dispose) envRT.dispose();
          envRT = IR.createIndustrialEnv(THREE, renderer, state.themeMode);
          scene.environment = envRT.texture;
          lightRig.setMode(state.themeMode);
          robot.applyPreset(state.preset, state.themeMode);
          if (modal) modal.setTheme(state.themeMode);
        }
        emitCurrentState();
      }

      function applyRobotVisible(vis) {
        state.robotVisible = Boolean(vis);
        robot.setVisible(state.robotVisible);
        robotMarker.visible = state.robotVisible;
        emitCurrentState();
      }

      function resetScroll() {
        setScrollTarget(0);
        state.hasScrolled = false;
        if (scrollHint) scrollHint.classList.remove('is-hidden');
        emitCurrentState();
      }

      stdControls = IR.bindStandardControls({
        setPreset: applyPreset,
        setMode: applyMode,
        setRobotVisible: applyRobotVisible,
        toggleRobot: function () { applyRobotVisible(!state.robotVisible); },
        openLogin: function () { if (modal) modal.openLogin(); },
        resetScroll: resetScroll
      });

      portalBridge = IR.createPortalBridge({
        setPreset: applyPreset,
        setMode: applyMode,
        setRobotVisible: applyRobotVisible,
        resetScroll: resetScroll,
        requestState: emitCurrentState
      });

      // Also accept geo3d:setMode with 'mouse' | 'auto' cleanly (shared core only forwards 'dark' | 'light')


      emitCurrentState();

      // -----------------------------------------------------------------------
      // Per-Frame 3D Raycaster & Kinematics Helpers
      // -----------------------------------------------------------------------

      function getPanelByMesh(mesh) {
        var id = mesh && mesh.userData ? mesh.userData.entryId : null;
        for (var i = 0; i < panels.length; i++) {
          if (panels[i].spec.id === id) return panels[i];
        }
        return null;
      }

      function pickActivePanel() {
        if (pointerNDC.x > 2 || pointerNDC.y > 2) return null;
        raycaster.setFromCamera(pointerNDC, camera);
        var active = [];
        for (var i = 0; i < panels.length; i++) {
          if (panels[i].fold > 0.25) active.push(panels[i].cardMesh);
        }
        if (active.length === 0) return null;
        var hits = raycaster.intersectObjects(active, false);
        if (!hits || hits.length === 0) return null;
        var p = getPanelByMesh(hits[0].object);
        return p ? { panel: p, point: hits[0].point } : null;
      }

      var _freePlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
      var _freeHit = new THREE.Vector3();
      var _goalTarget = { x: 0.14, y: 0.66, z: 0.14 };
      var _camTarget = new THREE.Vector3();
      var _lookTarget = new THREE.Vector3();
      var _camSmooth = camBasePos.clone();

      // -----------------------------------------------------------------------
      // Animation Loop
      // -----------------------------------------------------------------------

      var lastFrameMs = performance.now();
      var elapsed = 0;

      function animate(nowMs) {
        requestAnimationFrame(animate);
        var dt = IR.clamp((nowMs - lastFrameMs) * 0.001, 0.001, 0.05);
        lastFrameMs = nowMs;
        elapsed += dt;
        var nowSec = nowMs * 0.001;

        // Smooth damped scroll progress
        var scrollLerp = 1.0 - Math.exp(-7.5 * dt);
        state.scrollCurrent = IR.lerp(state.scrollCurrent, state.scrollTarget, scrollLerp);

        // Update rail thumb and active stage tick
        if (railThumb && railTrack) {
          var trackH = railTrack.clientHeight || 132;
          var thumbH = railThumb.clientHeight || 14;
          railThumb.style.transform = 'translateY(' + (state.scrollCurrent * Math.max(0, trackH - thumbH)).toFixed(1) + 'px)';
        }
        for (var rti = 0; rti < railTicks.length; rti++) {
          var jv = parseFloat(railTicks[rti].getAttribute('data-jump'));
          railTicks[rti].classList.toggle('is-active', Math.abs(state.scrollCurrent - jv) < 0.17);
        }

        // Raycast raised origami panels
        var pick = (modal && modal.isOpen()) ? null : pickActivePanel();
        state.hoveredId = pick ? pick.panel.spec.id : null;
        canvas.style.cursor = state.hoveredId ? 'pointer' : (dragState.active ? 'grabbing' : 'default');

        // Animate all 5 origami grid-fold panels + carved cutout slots
        var activePlanes = [];
        var frontFoldSum = 0;
        var rearFoldSum = 0;

        for (var i = 0; i < panels.length; i++) {
          var p = panels[i];
          var targetFold = evalKeyframes(p.spec.keys, state.scrollCurrent);
          var fLerp = 1.0 - Math.exp(-10.0 * dt);
          p.fold = IR.lerp(p.fold, targetFold, fLerp);

          var isHov = state.hoveredId === p.spec.id;
          p.hoverAmt = IR.lerp(p.hoverAmt, isHov ? 1.0 : 0.0, 1.0 - Math.exp(-12.0 * dt));

          // Rotation math: -PI/2 (flat inside tabletop grid) -> 0 (standing crisp 90° vertical!)
          var angle = -Math.PI * 0.5 * (1.0 - p.fold) + p.hoverAmt * 0.032;
          p.pivot.rotation.x = angle;

          // Elevated rear fold sheets telescope smoothly upward on razor-thin vertical drafting risers
          var curBaseY = (p.spec.baseY || 0) * p.pScale * IR.smoothstep(IR.clamp(p.fold * 1.8, 0, 1));
          p.pivot.position.y = 0.002 + p.spec.liftEps + curBaseY;
          if (p.spec.baseY > 0) {
            p.riserGroup.scale.set(p.pScale, Math.max(0.0001, curBaseY), 1);
            p.riserMat.opacity = IR.clamp(p.fold * 0.55 + p.hoverAmt * 0.35, 0, 0.90);
            p.riserGroup.visible = curBaseY > 0.004;
          }

          // Subtle opacity handling: inactive flat wireframe cards dissolve cleanly back into the grid
          var visAlpha = p.spec.solid
            ? IR.clamp(0.16 + p.fold * 0.84, 0, 1)
            : IR.clamp(0.08 + p.fold * 0.92, 0, 1);
          p.cardMat.opacity = visAlpha;
          p.cardMesh.visible = p.fold > 0.015;

          // Carved pure-black tabletop cutout slot opens visibly underneath each lifted panel!
          var cutAmt = IR.clamp(p.fold * 1.45, 0, 1);
          p.slotFillMat.opacity = cutAmt * 0.98;
          p.slotBorderMat.opacity = cutAmt * (0.48 + p.hoverAmt * 0.42);
          p.diagMat.opacity = cutAmt * 0.24;

          // Drafting 90° protractor arc brightens mid-fold and fades softly when flat
          var midFold = Math.sin(p.fold * Math.PI);
          p.arcMat.opacity = IR.clamp(midFold * 0.34 + p.hoverAmt * 0.28, 0, 0.72) * (p.fold > 0.02 ? 1 : 0);

          // Hinge seam highlight along exact grid line
          p.seamMat.opacity = IR.clamp(0.28 + p.fold * 0.56 + p.hoverAmt * 0.25, 0, 1);
          p.hoverMat.opacity = p.hoverAmt * 0.92;

          if (p.spec.hinge === 'front') frontFoldSum = Math.max(frontFoldSum, p.fold);
          else rearFoldSum = Math.max(rearFoldSum, p.fold);

          // Register vertical clearance plane for robot collision avoidance
          if (p.fold > 0.35) {
            var effH = p.scaledH * Math.sin(IR.clamp(p.fold, 0, 1) * Math.PI * 0.5);
            activePlanes.push({
              x: p.scaledX,
              y: 0.002 + curBaseY + effH * 0.5,
              z: p.spec.hingeZ,
              w: p.scaledW,
              h: effH,
              side: p.spec.side,
              halfThickness: 0.014,
              margin: 0.032,
              needleMargin: 0.022
            });
          }
        }

        // Subtle pulse on exact front/rear hinge grid lines
        gridBench.material.uniforms.uFrontHingePulse.value = 0.34 + frontFoldSum * 0.22;
        gridBench.material.uniforms.uRearHingePulse.value = 0.28 + rearFoldSum * 0.20;

        // ---------------------------------------------------------------------
        // Robot 3D Target & Clearance-Protected Continuum Kinematics
        // ---------------------------------------------------------------------
        var pointerIdle = (nowSec - lastPointerMoveTime) > 3.2;
        var useAuto = state.interactionMode === 'auto' || pointerIdle;

        var goalX = 0.0, goalY = 0.72, goalZ = 0.0;

        if (pick) {
          // Hovering a raised folded grid leaf: bend toward its real 3D face (+Z front / -Z rear)
          var pt = pick.point;
          var isFront = pick.panel.spec.hinge === 'front';
          goalX = IR.clamp(pt.x * 0.78, -0.52, 0.52);
          goalY = IR.clamp(pt.y * 0.96 + 0.08, 0.30, 0.88);
          goalZ = isFront ? 0.30 : -0.34;
        } else if (!useAuto && pointerNDC.x <= 1.2 && pointerNDC.y <= 1.2) {
          raycaster.setFromCamera(pointerNDC, camera);
          if (raycaster.ray.intersectPlane(_freePlane, _freeHit)) {
            goalX = IR.clamp(_freeHit.x * 0.72, -0.54, 0.54);
            goalY = IR.clamp(_freeHit.y, 0.28, 0.92);
            goalZ = IR.clamp(Math.sin(elapsed * 0.7) * 0.14 + (state.scrollCurrent - 0.5) * -0.18, -0.32, 0.26);
          }
        } else {
          // Graceful autonomous choreography surveying raised front/rear origami planes
          var sx = Math.sin(elapsed * 0.42);
          var cx = Math.cos(elapsed * 0.64);
          var surveyBias = IR.lerp(0.16, -0.20, state.scrollCurrent);
          goalX = sx * 0.38;
          goalY = 0.66 + 0.14 * Math.sin(elapsed * 0.55);
          goalZ = surveyBias + cx * 0.22;
        }

        _goalTarget.x = goalX;
        _goalTarget.y = goalY;
        _goalTarget.z = goalZ;

        // Solve IK probe & enforce strict plane clearance so robot never penetrates folded cards
        var probeSol = IR.solveSpatialIK(_goalTarget.x, _goalTarget.y, _goalTarget.z, motion.targetU);
        var safeGoal = IR.enforcePlaneClearance(probeSol, _goalTarget, activePlanes, { x: 0, y: 0, z: 0 });
        IR.stepSpatialMotion(motion, dt, safeGoal);

        if (state.robotVisible) {
          robot.update(motion.u[0], motion.u[1], motion.u[2], motion.u[3], elapsed);
        }

        // Subtle Shopify Editions spatial camera drift
        var px = (!useAuto && pointerNDC.x <= 1.2) ? pointerNDC.x : Math.sin(elapsed * 0.22) * 0.35;
        var py = (!useAuto && pointerNDC.y <= 1.2) ? pointerNDC.y : Math.cos(elapsed * 0.19) * 0.25;
        _camTarget.set(
          camBasePos.x + px * 0.045,
          camBasePos.y + py * 0.022 + state.scrollCurrent * 0.04,
          camBasePos.z - Math.sin(state.scrollCurrent * Math.PI) * 0.08
        );
        _camSmooth.lerp(_camTarget, 1.0 - Math.exp(-4.0 * dt));
        camera.position.copy(_camSmooth);
        _lookTarget.set(camBaseLook.x + px * 0.02, camBaseLook.y - state.scrollCurrent * 0.02, camBaseLook.z);
        camera.lookAt(_lookTarget);

        renderer.render(scene, camera);
      }

      requestAnimationFrame(animate);
    })();
