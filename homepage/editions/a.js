(function () {
      'use strict';

      var THREE = window.THREE;
      var IR = window.IndustrialRobot;
      if (!THREE || !IR) return;

      var canvas = document.getElementById('stage');
      var scrollThumb = document.getElementById('scrollThumb');
      var robotToggleBtn = document.getElementById('robotToggleBtn');
      var noWebglEl = document.getElementById('noWebgl');

      // -----------------------------------------------------------------------
      // 1. State, Modals, Portal Bridge & Standard Controls
      // -----------------------------------------------------------------------
      var query = IR.parseQueryParams();
      var state = {
        preset: (query.preset && IR.PRESETS[query.preset]) ? query.preset : 'chrome-steel',
        themeMode: 'dark',
        interactionMode: query.mode === 'auto' ? 'auto' : 'mouse',
        robotVisible: !(query.robot === '0' || query.robot === 'false' || query.robot === 'hidden'),
        targetScroll: 0,
        scroll: 0,
        hoveredId: null,
        isEmbedded: query.embedded === '1' || query.embedded === 'true'
      };

      var modal = IR.createModalController({ theme: 'dark' });

      function getPublicState() {
        return {
          edition: 'pure-monochrome-grid',
          preset: state.preset,
          mode: state.interactionMode,
          theme: 'dark',
          robotVisible: state.robotVisible,
          scroll: Number(state.scroll.toFixed(4))
        };
      }

      function updateRobotToggleLabel() {
        if (!robotToggleBtn) return;
        robotToggleBtn.textContent = state.robotVisible ? '隐藏机械臂' : '显示机械臂';
      }

      var renderer = null;
      var robot = null;
      var portalBridge = null;
      var controls = null;

      function syncAllUI() {
        if (controls) {
          controls.syncUI({
            preset: state.preset,
            mode: state.themeMode,
            robotVisible: state.robotVisible
          });
        }
        updateRobotToggleLabel();
        if (portalBridge) {
          portalBridge.emitState(getPublicState());
        }
      }

      function setPreset(nextKey) {
        if (!IR.PRESETS[nextKey]) return;
        state.preset = nextKey;
        if (robot) robot.applyPreset(nextKey, 'dark');
        syncAllUI();
      }

      function setRobotVisible(vis) {
        state.robotVisible = Boolean(vis);
        if (robot) robot.setVisible(state.robotVisible);
        syncAllUI();
      }

      function setInteractionMode(nextMode) {
        if (nextMode === 'mouse' || nextMode === 'auto') {
          state.interactionMode = nextMode;
          syncAllUI();
        }
      }

      function resetScroll() {
        state.targetScroll = 0;
        if (portalBridge) portalBridge.emitState(getPublicState());
      }

      portalBridge = IR.createPortalBridge({
        setPreset: setPreset,
        setMode: function (m) {
          // Edition A is strictly pure monochrome #000000 x #FFFFFF.
          // Accept mouse/auto safely if forwarded, keep theme dark.
          if (m === 'mouse' || m === 'auto') setInteractionMode(m);
        },
        setRobotVisible: setRobotVisible,
        resetScroll: resetScroll,
        requestState: getPublicState
      });

      // Supplemental listener so parent switcher can also send geo3d:setMode with 'mouse'|'auto'


      controls = IR.bindStandardControls({
        setPreset: setPreset,
        setRobotVisible: setRobotVisible,
        toggleRobot: function () { setRobotVisible(!state.robotVisible); },
        openLogin: function () { if (modal) modal.openLogin(); },
        resetScroll: resetScroll
      });

      // Initialize WebGL renderer with graceful fallback
      try {
        renderer = new THREE.WebGLRenderer({
          canvas: canvas,
          antialias: true,
          alpha: false,
          powerPreference: 'high-performance'
        });
      } catch (_) {
        if (noWebglEl) noWebglEl.style.display = 'flex';
        syncAllUI();
        return;
      }

      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(window.innerWidth, window.innerHeight, false);
      renderer.setClearColor(0x000000, 1.0);
      renderer.outputEncoding = THREE.sRGBEncoding;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.06;
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.localClippingEnabled = true;

      var scene = new THREE.Scene();
      scene.background = new THREE.Color(0x000000);
      scene.fog = null;

      var camera = new THREE.PerspectiveCamera(34, window.innerWidth / window.innerHeight, 0.08, 24);
      var camLookAt = new THREE.Vector3(0, 0.44, -0.04);
      camera.position.set(0, 0.62, 2.42);
      camera.lookAt(camLookAt);

      // Spatial clip plane at y = 0.001 so emerging planes slice cleanly out of datum lines
      var clipPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.001);

      // -----------------------------------------------------------------------
      // 2. Bounded Razor-Sharp Architectural Perspective Grid Bench (y = 0)
      //    width = 2.6, z ∈ [-1.65, +0.78], pure #FFFFFF fwidth 1px lines
      //    Fades ONLY by natural distance for z < -1.0 into pure #000000.
      // -----------------------------------------------------------------------
      var BENCH_W = 2.6;
      var BENCH_Z_MIN = -1.65;
      var BENCH_Z_MAX = 0.78;
      var BENCH_D = BENCH_Z_MAX - BENCH_Z_MIN;
      var BENCH_Z_CENTER = (BENCH_Z_MIN + BENCH_Z_MAX) * 0.5;

      var gridGeo = new THREE.PlaneGeometry(BENCH_W, BENCH_D, 1, 1);
      gridGeo.rotateX(-Math.PI * 0.5);

      var gridMat = new THREE.ShaderMaterial({
        extensions: { derivatives: true },
        transparent: true,
        depthWrite: false,
        toneMapped: false,
        uniforms: {
          uMinorStep: { value: 0.13 },
          uMajorEvery: { value: 4.0 },
          uZMin: { value: BENCH_Z_MIN },
          uZMax: { value: BENCH_Z_MAX },
          uZFadeStart: { value: -1.0 },
          uHalfW: { value: BENCH_W * 0.5 }
        },
        vertexShader: [
          'varying vec3 vWorldPos;',
          'void main() {',
          '  vec4 wp = modelMatrix * vec4(position, 1.0);',
          '  vWorldPos = wp.xyz;',
          '  gl_Position = projectionMatrix * viewMatrix * wp;',
          '}'
        ].join('\n'),
        fragmentShader: [
          'precision highp float;',
          'varying vec3 vWorldPos;',
          'uniform float uMinorStep;',
          'uniform float uMajorEvery;',
          'uniform float uZMin;',
          'uniform float uZMax;',
          'uniform float uZFadeStart;',
          'uniform float uHalfW;',
          'float gridLine(vec2 coord, float stepSize) {',
          '  vec2 q = coord / stepSize;',
          '  vec2 d = fwidth(q);',
          '  vec2 g = abs(fract(q - 0.5) - 0.5) / max(d, vec2(1e-5));',
          '  float m = min(g.x, g.y);',
          '  return 1.0 - clamp(m, 0.0, 1.0);',
          '}',
          'void main() {',
          '  vec2 xz = vWorldPos.xz;',
          '  float minor = gridLine(xz, uMinorStep);',
          '  float major = gridLine(xz, uMinorStep * uMajorEvery);',
          '  float edgeX = min(uHalfW - abs(xz.x), uHalfW);',
          '  float dxW = max(fwidth(xz.x), 1e-5);',
          '  float borderX = 1.0 - clamp(edgeX / dxW, 0.0, 1.0);',
          '  float dzW = max(fwidth(xz.y), 1e-5);',
          '  float borderFront = 1.0 - clamp((uZMax - xz.y) / dzW, 0.0, 1.0);',
          '  float alpha = max(minor * 0.24, major * 0.34);',
          '  alpha = max(alpha, max(borderX * 0.42, borderFront * 0.46));',
          '  float distFade = smoothstep(uZMin, uZFadeStart, xz.y);',
          '  alpha *= distFade;',
          '  if (alpha < 0.004) discard;',
          '  gl_FragColor = vec4(1.0, 1.0, 1.0, alpha);',
          '}'
        ].join('\n')
      });

      var gridMesh = new THREE.Mesh(gridGeo, gridMat);
      gridMesh.position.set(0, 0.0, BENCH_Z_CENTER);
      gridMesh.renderOrder = 1;
      scene.add(gridMesh);

      // -----------------------------------------------------------------------
      // 3. Concentric 1px White Robot Datum Circle (y = 0.001, fixed at origin)
      // -----------------------------------------------------------------------
      function buildConcentricDatum() {
        var group = new THREE.Group();
        group.position.set(0, 0.001, 0);

        function addRing(radius, segments, opacity) {
          var pts = [];
          for (var i = 0; i < segments; i++) {
            var a = (i / segments) * Math.PI * 2;
            pts.push(new THREE.Vector3(Math.cos(a) * radius, 0, Math.sin(a) * radius));
          }
          var geo = new THREE.BufferGeometry().setFromPoints(pts);
          var mat = new THREE.LineBasicMaterial({
            color: 0xffffff,
            transparent: opacity < 1,
            opacity: opacity,
            toneMapped: false,
            depthWrite: false
          });
          var loop = new THREE.LineLoop(geo, mat);
          loop.renderOrder = 3;
          group.add(loop);
        }

        addRing(0.088, 96, 0.92);
        addRing(0.146, 96, 0.48);

        var tickPts = [];
        for (var k = 0; k < 4; k++) {
          var ang = k * Math.PI * 0.5;
          var cx = Math.cos(ang), cz = Math.sin(ang);
          tickPts.push(new THREE.Vector3(cx * 0.146, 0, cz * 0.146));
          tickPts.push(new THREE.Vector3(cx * 0.178, 0, cz * 0.178));
        }
        // Subtle inner cross marks just outside plinth ring
        for (var m = 0; m < 4; m++) {
          var ma = m * Math.PI * 0.5 + Math.PI * 0.25;
          var mx = Math.cos(ma), mz = Math.sin(ma);
          tickPts.push(new THREE.Vector3(mx * 0.094, 0, mz * 0.094));
          tickPts.push(new THREE.Vector3(mx * 0.106, 0, mz * 0.106));
        }
        var tickGeo = new THREE.BufferGeometry().setFromPoints(tickPts);
        var tickMat = new THREE.LineBasicMaterial({
          color: 0xffffff,
          transparent: true,
          opacity: 0.72,
          toneMapped: false,
          depthWrite: false
        });
        var ticks = new THREE.LineSegments(tickGeo, tickMat);
        ticks.renderOrder = 3;
        group.add(ticks);

        return group;
      }

      scene.add(buildConcentricDatum());

      // -----------------------------------------------------------------------
      // 4. Zero-Thickness 1px Pure White Emergence Datum Lines
      //    z = +0.46 (front) and z = -0.56 (rear), split cleanly by ±0.006
      //    strictly across the width of any entry intersecting y = 0.001.
      // -----------------------------------------------------------------------
      var FRONT_Z = 0.46;
      var REAR_Z = -0.56;
      var DATUM_HALF_W = BENCH_W * 0.5;
      var DATUM_SPLIT = 0.006;

      function createDatumLine(zPos) {
        var maxSegs = 24;
        var positions = new Float32Array(maxSegs * 2 * 3);
        var geo = new THREE.BufferGeometry();
        var attr = new THREE.BufferAttribute(positions, 3);
        attr.setUsage(THREE.DynamicDrawUsage);
        geo.setAttribute('position', attr);
        geo.setDrawRange(0, 0);

        var mat = new THREE.LineBasicMaterial({
          color: 0xffffff,
          toneMapped: false,
          depthWrite: false
        });
        var line = new THREE.LineSegments(geo, mat);
        line.renderOrder = 4;
        line.frustumCulled = false;
        scene.add(line);

        function updateSplits(intervals) {
          // Merge overlapping [x0, x1] intervals cleanly
          var sorted = [];
          for (var i = 0; i < intervals.length; i++) {
            var a = Math.max(-DATUM_HALF_W, intervals[i][0]);
            var b = Math.min(DATUM_HALF_W, intervals[i][1]);
            if (b - a > 0.002) sorted.push([a, b]);
          }
          sorted.sort(function (u, v) { return u[0] - v[0]; });

          var merged = [];
          for (var j = 0; j < sorted.length; j++) {
            if (merged.length === 0 || sorted[j][0] > merged[merged.length - 1][1] + 0.001) {
              merged.push([sorted[j][0], sorted[j][1]]);
            } else if (sorted[j][1] > merged[merged.length - 1][1]) {
              merged[merged.length - 1][1] = sorted[j][1];
            }
          }

          var ptr = 0;
          function pushSeg(x0, z0, x1, z1) {
            if (ptr + 6 > positions.length) return;
            positions[ptr++] = x0; positions[ptr++] = 0.001; positions[ptr++] = z0;
            positions[ptr++] = x1; positions[ptr++] = 0.001; positions[ptr++] = z1;
          }

          var cursor = -DATUM_HALF_W;
          for (var k = 0; k < merged.length; k++) {
            var x0 = merged[k][0];
            var x1 = merged[k][1];
            if (x0 > cursor + 0.0005) {
              pushSeg(cursor, zPos, x0, zPos);
            }
            // Mathematical hairline split opening: ±0.006 strictly over [x0, x1]
            pushSeg(x0, zPos - DATUM_SPLIT, x1, zPos - DATUM_SPLIT);
            pushSeg(x0, zPos + DATUM_SPLIT, x1, zPos + DATUM_SPLIT);
            pushSeg(x0, zPos - DATUM_SPLIT, x0, zPos + DATUM_SPLIT);
            pushSeg(x1, zPos - DATUM_SPLIT, x1, zPos + DATUM_SPLIT);
            cursor = x1;
          }
          if (cursor < DATUM_HALF_W - 0.0005) {
            pushSeg(cursor, zPos, DATUM_HALF_W, zPos);
          }

          geo.setDrawRange(0, ptr / 3);
          attr.needsUpdate = true;
        }

        updateSplits([]);
        return { line: line, updateSplits: updateSplits };
      }

      var frontDatumLine = createDatumLine(FRONT_Z);
      var rearDatumLine = createDatumLine(REAR_Z);

      // -----------------------------------------------------------------------
      // 5. Hyper-Real Chrome-Steel Continuum Robot (only PBR-lit object)
      // -----------------------------------------------------------------------
      var envRT = IR.createIndustrialEnv(THREE, renderer, 'dark');
      scene.environment = envRT.texture;
      var lightRig = IR.createRobotLightRig(THREE, scene, 'dark');

      robot = IR.buildRobotAssembly(THREE, state.preset, 'dark');
      robot.root.position.set(0, 0, 0);
      robot.setVisible(state.robotVisible);
      scene.add(robot.root);

      var motionState = IR.createSpatialMotionState([0.28, 0.14, -0.52, -0.18]);

      // -----------------------------------------------------------------------
      // 6. High-DPI Pure B&W Swiss Modernist CanvasTexture Generators
      //    5 distinct proportions & polarities — zero repetitive templates!
      // -----------------------------------------------------------------------
      var maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy ? renderer.capabilities.getMaxAnisotropy() : 4);
      var FONT = '"Helvetica Neue","Arial","PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif';

      function withCanvasCtx(canvasEl, fn) {
        var ctx = canvasEl.getContext('2d');
        ctx.clearRect(0, 0, canvasEl.width, canvasEl.height);
        ctx.save();
        ctx.textAlign = 'left';
        ctx.textBaseline = 'alphabetic';
        fn(ctx, canvasEl.width, canvasEl.height);
        ctx.restore();
        ctx.textAlign = 'left';
        ctx.textBaseline = 'alphabetic';
      }

      function makeTextureFromCanvas(c) {
        var tex = new THREE.CanvasTexture(c);
        tex.encoding = THREE.sRGBEncoding;
        tex.anisotropy = maxAniso;
        tex.minFilter = THREE.LinearMipmapLinearFilter;
        tex.magFilter = THREE.LinearFilter;
        tex.needsUpdate = true;
        return tex;
      }

      function drawCrosshair(ctx, cx, cy, r, color, lw) {
        ctx.save();
        ctx.strokeStyle = color;
        ctx.lineWidth = lw;
        ctx.beginPath();
        ctx.moveTo(cx - r, cy);
        ctx.lineTo(cx + r, cy);
        ctx.moveTo(cx, cy - r);
        ctx.lineTo(cx, cy + r);
        ctx.stroke();
        ctx.restore();
      }

      // 1) TRAVEL — Wide transparent wireframe plane (0.58 × 0.32)
      function paintTravel(canvasEl, hovered) {
        withCanvasCtx(canvasEl, function (ctx, W, H) {
          var pad = Math.round(W * 0.058);
          // Flush-top-right solid white inverted CTA [ 登录使用 ↗ ] (only on TRAVEL)
          var tagLabel = '登录使用 ↗';
          ctx.font = '700 ' + Math.round(H * 0.060) + 'px ' + FONT;
          var tw = ctx.measureText(tagLabel).width;
          var tagPadX = Math.round(W * 0.028);
          var tagH = Math.round(H * 0.128);
          var tagW = Math.round(tw + tagPadX * 2);
          var tagX = W - tagW;
          var tagY = 0;

          if (hovered) {
            ctx.fillStyle = '#FFFFFF';
            ctx.fillRect(0, 0, W, Math.max(6, Math.round(H * 0.016)));
            ctx.fillRect(tagX, tagY, tagW, tagH);
            ctx.fillStyle = '#000000';
          } else {
            ctx.fillStyle = '#FFFFFF';
            ctx.fillRect(tagX, tagY, tagW, tagH);
            ctx.fillStyle = '#000000';
          }
          ctx.textBaseline = 'middle';
          ctx.textAlign = 'center';
          ctx.fillText(tagLabel, tagX + tagW * 0.5, tagY + tagH * 0.52);

          // Bold flush-left grotesque TRAVEL
          ctx.textAlign = 'left';
          ctx.textBaseline = 'alphabetic';
          ctx.fillStyle = '#FFFFFF';
          ctx.font = '800 ' + Math.round(H * 0.315) + 'px ' + FONT;
          ctx.fillText('TRAVEL', pad - 4, Math.round(H * 0.49));

          // Crisp horizontal hairline rule
          var ruleY = Math.round(H * 0.59);
          ctx.fillStyle = hovered ? '#FFFFFF' : 'rgba(255,255,255,0.88)';
          ctx.fillRect(pad, ruleY, W - pad * 2, hovered ? 5 : 3);

          // Lower Chinese title & 1-line subtitle
          ctx.fillStyle = '#FFFFFF';
          ctx.font = '700 ' + Math.round(H * 0.108) + 'px ' + FONT;
          ctx.fillText('旅行地图', pad, Math.round(H * 0.755));

          ctx.fillStyle = 'rgba(255,255,255,0.88)';
          ctx.font = '400 ' + Math.round(H * 0.060) + 'px ' + FONT;
          ctx.fillText('行程规划 · 路线编辑 · 多人协作', pad, Math.round(H * 0.88));

          // Crisp registration crosshair bottom-right
          drawCrosshair(ctx, W - pad - 12, Math.round(H * 0.825), Math.round(H * 0.036), '#FFFFFF', 2.5);

          // Subtle hover bottom bar
          if (hovered) {
            ctx.fillStyle = '#FFFFFF';
            ctx.fillRect(0, H - 8, W, 8);
          }
        });
      }

      // 2) NOTES — Tall vertical Swiss wireframe column (0.34 × 0.42)
      //    Bold title block anchored cleanly in the upper-middle field.
      function paintNotes(canvasEl, hovered) {
        withCanvasCtx(canvasEl, function (ctx, W, H) {
          var pad = Math.round(W * 0.09);

          if (hovered) {
            ctx.fillStyle = '#FFFFFF';
            ctx.fillRect(0, 0, W, 10);
          }

          // Clean upper datum hairline & corner crosshairs
          ctx.strokeStyle = 'rgba(255,255,255,0.34)';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(pad, H * 0.12);
          ctx.lineTo(W - pad, H * 0.12);
          ctx.stroke();
          drawCrosshair(ctx, pad, H * 0.12, 12, 'rgba(255,255,255,0.88)', 2.5);
          drawCrosshair(ctx, W - pad, H * 0.12, 12, 'rgba(255,255,255,0.88)', 2.5);

          // Bold grotesque NOTES anchored in upper-middle
          ctx.fillStyle = '#FFFFFF';
          ctx.font = '800 ' + Math.round(W * 0.212) + 'px ' + FONT;
          ctx.fillText('NOTES', pad - 2, Math.round(H * 0.315));

          // Crisp horizontal rule
          var ruleY = Math.round(H * 0.385);
          ctx.fillStyle = hovered ? '#FFFFFF' : 'rgba(255,255,255,0.88)';
          ctx.fillRect(pad, ruleY, W - pad * 2, hovered ? 5 : 3);

          // Chinese title & 1-line subtitle
          ctx.fillStyle = '#FFFFFF';
          ctx.font = '700 ' + Math.round(W * 0.104) + 'px ' + FONT;
          ctx.fillText('个人知识库', pad, Math.round(H * 0.495));

          ctx.fillStyle = 'rgba(255,255,255,0.88)';
          ctx.font = '400 ' + Math.round(W * 0.056) + 'px ' + FONT;
          ctx.fillText('方法推导 · 笔记沉淀', pad, Math.round(H * 0.568));

          // Minimal architectural lower-column vertical axis & graduation ticks
          ctx.strokeStyle = 'rgba(255,255,255,0.24)';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(W * 0.5, H * 0.65);
          ctx.lineTo(W * 0.5, H * 0.90);
          ctx.moveTo(pad, H * 0.775);
          ctx.lineTo(W - pad, H * 0.775);
          ctx.stroke();

          ctx.fillStyle = 'rgba(255,255,255,0.48)';
          for (var i = 0; i < 6; i++) {
            var ty = Math.round(H * (0.65 + i * 0.05));
            ctx.fillRect(0, ty, i % 2 === 0 ? 22 : 12, 2);
          }

          drawCrosshair(ctx, W * 0.5, H * 0.775, 18, 'rgba(255,255,255,0.88)', 2.5);
          drawCrosshair(ctx, W - pad, H * 0.90, 10, 'rgba(255,255,255,0.72)', 2);
        });
      }

      // 3) TOOLS — Horizontal Swiss typographic ribbon (0.50 × 0.24)
      //    Top & bottom pure white rules ONLY — open left/right edges!
      function paintTools(canvasEl, hovered) {
        withCanvasCtx(canvasEl, function (ctx, W, H) {
          var pad = Math.round(W * 0.028);
          var barH = hovered ? 10 : 4;

          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, W, barH);
          ctx.fillRect(0, H - barH, W, barH);

          // Huge grotesque band title
          ctx.fillStyle = '#FFFFFF';
          ctx.font = '800 ' + Math.round(H * 0.40) + 'px ' + FONT;
          ctx.fillText('TOOLS', pad - 4, Math.round(H * 0.515));

          // Crisp right-edge geometric tick pair (no side border!)
          ctx.fillRect(W - pad - 30, Math.round(H * 0.37), 30, 3);
          ctx.fillRect(W - pad - 16, Math.round(H * 0.37) - 14, 3, 30);

          // Subtle mid-band divider
          ctx.fillStyle = 'rgba(255,255,255,0.48)';
          ctx.fillRect(pad, Math.round(H * 0.64), W - pad * 2, 2);

          // Subtitle row
          ctx.fillStyle = '#FFFFFF';
          ctx.font = '700 ' + Math.round(H * 0.132) + 'px ' + FONT;
          ctx.fillText('个人工具', pad, Math.round(H * 0.845));

          ctx.fillStyle = 'rgba(255,255,255,0.88)';
          ctx.font = '400 ' + Math.round(H * 0.076) + 'px ' + FONT;
          ctx.textAlign = 'right';
          ctx.fillText('日常效率 · 私人工作台', W - pad, Math.round(H * 0.845));
        });
      }

      // 4) RESEARCH — Solid unlit pure #FFFFFF plane with razor #000000 typography (0.50 × 0.42)
      function paintResearch(canvasEl, hovered) {
        withCanvasCtx(canvasEl, function (ctx, W, H) {
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, W, H);

          var pad = Math.round(W * 0.072);

          // Hover state: stark inverted top bar + inner hairline frame
          if (hovered) {
            ctx.fillStyle = '#000000';
            ctx.fillRect(0, 0, W, 16);
            ctx.strokeStyle = '#000000';
            ctx.lineWidth = 6;
            ctx.strokeRect(3, 3, W - 6, H - 6);
          }

          // Display grotesque RESEARCH
          ctx.fillStyle = '#000000';
          ctx.font = '800 ' + Math.round(H * 0.156) + 'px ' + FONT;
          ctx.fillText('RESEARCH', pad - 4, Math.round(H * 0.255));

          // Solid black divider
          ctx.fillRect(pad, Math.round(H * 0.315), W - pad * 2, 4);

          // Minimal pure-black geometric 2-section PCC arc diagram in middle open field
          var ox = W * 0.72;
          var oy = H * 0.505;
          ctx.save();
          ctx.strokeStyle = '#000000';
          ctx.lineWidth = 4;
          ctx.beginPath();
          ctx.moveTo(ox - 105, oy + 90);
          ctx.bezierCurveTo(ox - 110, oy - 12, ox - 4, oy - 40, ox + 18, oy - 130);
          ctx.stroke();

          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.moveTo(ox - 135, oy + 90);
          ctx.lineTo(ox - 75, oy + 90);
          ctx.stroke();

          // Subtle section node circles
          var nodes = [[ox - 105, oy + 90], [ox - 52, oy + 4], [ox + 18, oy - 130]];
          for (var i = 0; i < nodes.length; i++) {
            ctx.fillStyle = '#FFFFFF';
            ctx.beginPath();
            ctx.arc(nodes[i][0], nodes[i][1], 10, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = '#000000';
            ctx.lineWidth = 3.5;
            ctx.stroke();
          }
          ctx.restore();

          // Crisp geometric crosshair mark mid-left balanced against PCC arc
          drawCrosshair(ctx, pad + 18, Math.round(H * 0.505), 18, '#000000', 3);

          // Single-line high-DPI Chinese title (never wraps!)
          ctx.fillStyle = '#000000';
          ctx.font = '800 ' + Math.round(H * 0.082) + 'px ' + FONT;
          ctx.fillText('连续体机器人研究', pad, Math.round(H * 0.745));

          // Strong-contrast 1-line Chinese subtitle
          ctx.fillStyle = 'rgba(0,0,0,0.92)';
          ctx.font = '600 ' + Math.round(H * 0.048) + 'px ' + FONT;
          ctx.fillText('空间运动学 · 多骨架构型', pad, Math.round(H * 0.858));
        });
      }

      // 5) MUSIC — Pure #000000 plane framed by crisp 1px white border + quarter-circle mark (0.42 × 0.36)
      function paintMusic(canvasEl, hovered) {
        withCanvasCtx(canvasEl, function (ctx, W, H) {
          ctx.fillStyle = '#000000';
          ctx.fillRect(0, 0, W, H);

          var pad = Math.round(W * 0.085);

          // Pure white geometric quarter-circle mark (Bauhaus / Swiss anchor, top-right)
          var qr = Math.round(Math.min(W, H) * 0.42);
          ctx.fillStyle = '#FFFFFF';
          ctx.beginPath();
          ctx.moveTo(W, 0);
          ctx.lineTo(W - qr, 0);
          ctx.arc(W, 0, qr, Math.PI, Math.PI * 0.5, true);
          ctx.closePath();
          ctx.fill();

          // Tiny negative-space center circle cutout inside the quarter wedge
          ctx.fillStyle = '#000000';
          ctx.beginPath();
          ctx.arc(W - qr * 0.34, qr * 0.34, qr * 0.095, 0, Math.PI * 2);
          ctx.fill();

          // Display grotesque MUSIC
          ctx.fillStyle = '#FFFFFF';
          ctx.font = '800 ' + Math.round(H * 0.228) + 'px ' + FONT;
          ctx.fillText('MUSIC', pad - 4, Math.round(H * 0.58));

          // Crisp horizontal hairline
          ctx.fillRect(pad, Math.round(H * 0.665), W - pad * 2, hovered ? 5 : 3);

          // Lower Chinese title & 1-line subtitle
          ctx.font = '700 ' + Math.round(H * 0.105) + 'px ' + FONT;
          ctx.fillText('音乐', pad, Math.round(H * 0.805));

          ctx.fillStyle = 'rgba(255,255,255,0.88)';
          ctx.font = '400 ' + Math.round(H * 0.056) + 'px ' + FONT;
          ctx.fillText('声景探索 · 听觉节律', pad, Math.round(H * 0.895));

          // Crisp inverted hover bottom bar
          if (hovered) {
            ctx.fillStyle = '#FFFFFF';
            ctx.fillRect(0, H - 10, W, 10);
          }
        });
      }

      // -----------------------------------------------------------------------
      // 7. Build the 5 Non-Repetitive Architectural Entry Planes
      //    Front datum (z = +0.46): ~1.54x faster visual speed than rear datum
      //    Strictly zero-overlap screen-space corridors across s ∈ [0, 1]
      // -----------------------------------------------------------------------
      var FRONT_SPEED = 0.74;
      var REAR_SPEED = 0.48; // 0.74 / 0.48 = 1.542x differential!
      var MOBILE_FRONT_SPEED = 0.72;
      var MOBILE_REAR_SPEED = 0.44; // 0.72 / 0.44 = 1.636x differential!

      var canonicalById = {};
      for (var ci = 0; ci < IR.SITE_ENTRIES.length; ci++) {
        canonicalById[IR.SITE_ENTRIES[ci].id] = IR.SITE_ENTRIES[ci];
      }

      var ENTRY_SPECS = [
        {
          id: 'travel',
          layer: 'front',
          z: FRONT_Z,
          x: 0.48,
          w: 0.58,
          h: 0.32,
          yBase: 0.56,
          speed: FRONT_SPEED,
          transparent: true,
          borderType: 'full',
          paint: paintTravel,
          texW: 1450,
          mobileX: 0.14,
          mobileYBase: 0.68,
          mobileSpeed: MOBILE_FRONT_SPEED,
          mobileScale: 0.64
        },
        {
          id: 'notes',
          layer: 'front',
          z: FRONT_Z,
          x: -0.30,
          w: 0.34,
          h: 0.42,
          yBase: 0.215,
          speed: FRONT_SPEED,
          transparent: true,
          borderType: 'full',
          paint: paintNotes,
          texW: 1020,
          mobileX: -0.26,
          mobileYBase: 0.25,
          mobileSpeed: MOBILE_FRONT_SPEED,
          mobileScale: 0.56
        },
        {
          id: 'tools',
          layer: 'front',
          z: FRONT_Z,
          x: 0.24,
          w: 0.50,
          h: 0.24,
          yBase: -0.34,
          speed: FRONT_SPEED,
          transparent: true,
          borderType: 'none', // Top & bottom rules rendered razor-sharp directly on canvas, open left/right edges!
          paint: paintTools,
          texW: 1250,
          mobileX: -0.02,
          mobileYBase: -0.34,
          mobileSpeed: MOBILE_FRONT_SPEED,
          mobileScale: 0.54
        },
        {
          id: 'research',
          layer: 'back',
          z: REAR_Z,
          x: -1.02,
          w: 0.50,
          h: 0.42,
          yBase: 0.74,
          speed: REAR_SPEED,
          transparent: false,
          borderType: 'none', // Stark borderless pure #FFFFFF Swiss monolith
          paint: paintResearch,
          texW: 1250,
          mobileX: -0.32,
          mobileYBase: 1.00,
          mobileSpeed: MOBILE_REAR_SPEED,
          mobileScale: 0.62
        },
        {
          id: 'music',
          layer: 'back',
          z: REAR_Z,
          x: 1.07,
          w: 0.42,
          h: 0.36,
          yBase: -0.20,
          speed: REAR_SPEED,
          transparent: false,
          borderType: 'full',
          paint: paintMusic,
          texW: 1120,
          mobileX: 0.42,
          mobileYBase: -0.22,
          mobileSpeed: MOBILE_REAR_SPEED,
          mobileScale: 0.54
        }
      ];

      function buildBorderLines(w, h, colorHex, zOffset) {
        var hw = w * 0.5;
        var hh = h * 0.5;
        var pts = [
          new THREE.Vector3(-hw, -hh, zOffset), new THREE.Vector3( hw, -hh, zOffset),
          new THREE.Vector3( hw, -hh, zOffset), new THREE.Vector3( hw,  hh, zOffset),
          new THREE.Vector3( hw,  hh, zOffset), new THREE.Vector3(-hw,  hh, zOffset),
          new THREE.Vector3(-hw,  hh, zOffset), new THREE.Vector3(-hw, -hh, zOffset)
        ];
        var geo = new THREE.BufferGeometry().setFromPoints(pts);
        var mat = new THREE.LineBasicMaterial({
          color: colorHex,
          clippingPlanes: [clipPlane],
          toneMapped: false,
          depthWrite: false
        });
        return new THREE.LineSegments(geo, mat);
      }

      var entries = [];
      var hitMeshes = [];

      for (var ei = 0; ei < ENTRY_SPECS.length; ei++) {
        var sp = ENTRY_SPECS[ei];
        var group = new THREE.Group();
        group.name = 'Entry_' + sp.id;

        var texW = sp.texW || Math.round(sp.w * 2500);
        var texH = Math.round(texW * (sp.h / sp.w));

        var cDefault = document.createElement('canvas');
        cDefault.width = texW; cDefault.height = texH;
        sp.paint(cDefault, false);
        var texDefault = makeTextureFromCanvas(cDefault);

        var cHover = document.createElement('canvas');
        cHover.width = texW; cHover.height = texH;
        sp.paint(cHover, true);
        var texHover = makeTextureFromCanvas(cHover);

        var geo = new THREE.PlaneGeometry(sp.w, sp.h);
        var mat = new THREE.MeshBasicMaterial({
          map: texDefault,
          transparent: sp.transparent,
          depthWrite: !sp.transparent,
          side: THREE.DoubleSide,
          clippingPlanes: [clipPlane],
          toneMapped: false
        });

        var mesh = new THREE.Mesh(geo, mat);
        mesh.userData.entryId = sp.id;
        mesh.renderOrder = sp.layer === 'front' ? 8 : 5;
        group.add(mesh);

        var border = null;
        var hoverBorder = null;
        if (sp.borderType === 'full') {
          border = buildBorderLines(sp.w, sp.h, 0xffffff, 0.0006);
          border.renderOrder = mesh.renderOrder + 1;
          group.add(border);

          // Crisp architectural double-hairline frame shown on hover (zero glow!)
          hoverBorder = buildBorderLines(sp.w + 0.012, sp.h + 0.012, 0xffffff, 0.0008);
          hoverBorder.visible = false;
          hoverBorder.renderOrder = mesh.renderOrder + 1;
          group.add(hoverBorder);
        }

        scene.add(group);
        hitMeshes.push(mesh);

        entries.push({
          id: sp.id,
          meta: canonicalById[sp.id] || { id: sp.id },
          spec: sp,
          group: group,
          mesh: mesh,
          mat: mat,
          texDefault: texDefault,
          texHover: texHover,
          border: border,
          hoverBorder: hoverBorder,
          hoverZ: 0,
          isHovered: false,
          effX: sp.x,
          effW: sp.w,
          effH: sp.h,
          effY: sp.yBase,
          effYBase: sp.yBase,
          effSpeed: sp.speed,
          effScale: 1.0
        });
      }

      // -----------------------------------------------------------------------
      // 8. Responsive Camera & Mobile Framing (390×844 safe)
      // -----------------------------------------------------------------------
      var isMobileLayout = false;

      function applyResponsiveLayout() {
        var w = window.innerWidth;
        var h = Math.max(1, window.innerHeight);
        var aspect = w / h;
        isMobileLayout = aspect < 0.85;

        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        renderer.setSize(w, h, false);
        camera.aspect = aspect;

        if (isMobileLayout) {
          camera.fov = 38;
          camera.position.set(0, 0.68, 3.25);
          camLookAt.set(0, 0.44, -0.04);
        } else {
          camera.fov = 34;
          camera.position.set(0, 0.62, 2.42);
          camLookAt.set(0, 0.44, -0.04);
        }
        camera.lookAt(camLookAt);
        camera.updateProjectionMatrix();

        for (var i = 0; i < entries.length; i++) {
          var e = entries[i];
          var sc = isMobileLayout ? e.spec.mobileScale : 1.0;
          e.effScale = sc;
          e.effW = e.spec.w * sc;
          e.effH = e.spec.h * sc;
          e.effX = isMobileLayout ? e.spec.mobileX : e.spec.x;
          e.effYBase = (isMobileLayout && typeof e.spec.mobileYBase === 'number') ? e.spec.mobileYBase : e.spec.yBase;
          e.effSpeed = (isMobileLayout && typeof e.spec.mobileSpeed === 'number') ? e.spec.mobileSpeed : e.spec.speed;
          e.group.scale.set(sc, sc, 1.0);
        }
      }

      applyResponsiveLayout();
      window.addEventListener('resize', applyResponsiveLayout);

      // -----------------------------------------------------------------------
      // 9. Interaction: Wheel + Touch Scroll, Hover Raycasting, Tap/Click, Keys
      // -----------------------------------------------------------------------
      var pointerNDC = new THREE.Vector2(0, 0);
      var pointerActive = false;
      var lastPointerMoveAt = 0;
      var raycaster = new THREE.Raycaster();
      var trackingPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
      var trackingHit = new THREE.Vector3();

      function updateNDC(clientX, clientY) {
        pointerNDC.x = (clientX / Math.max(1, window.innerWidth)) * 2 - 1;
        pointerNDC.y = -(clientY / Math.max(1, window.innerHeight)) * 2 + 1;
      }

      function isOverlayTarget(target) {
        return Boolean(target && target.closest && target.closest('[data-ui-overlay="true"]'));
      }

      window.addEventListener('wheel', function (ev) {
        if (modal && modal.isOpen()) return;
        if (isOverlayTarget(ev.target)) return;
        ev.preventDefault();
        var delta = ev.deltaY;
        if (ev.deltaMode === 1) delta *= 32;
        else if (ev.deltaMode === 2) delta *= window.innerHeight;
        state.targetScroll = IR.clamp(state.targetScroll + delta * 0.00072, 0, 1);
      }, { passive: false });

      window.addEventListener('pointermove', function (ev) {
        updateNDC(ev.clientX, ev.clientY);
        pointerActive = true;
        lastPointerMoveAt = performance.now();
      }, { passive: true });

      window.addEventListener('pointerleave', function () {
        pointerActive = false;
      }, { passive: true });

      // Touch drag scroll + clean tap detection
      var touchStartY = 0;
      var touchStartX = 0;
      var touchLastY = 0;
      var touchMoved = false;

      canvas.addEventListener('touchstart', function (ev) {
        if (modal && modal.isOpen()) return;
        if (!ev.touches || ev.touches.length === 0) return;
        var t = ev.touches[0];
        touchStartX = t.clientX;
        touchStartY = t.clientY;
        touchLastY = t.clientY;
        touchMoved = false;
        updateNDC(t.clientX, t.clientY);
        pointerActive = true;
        lastPointerMoveAt = performance.now();
      }, { passive: true });

      canvas.addEventListener('touchmove', function (ev) {
        if (modal && modal.isOpen()) return;
        if (!ev.touches || ev.touches.length === 0) return;
        var t = ev.touches[0];
        var dy = touchLastY - t.clientY;
        if (Math.hypot(t.clientX - touchStartX, t.clientY - touchStartY) > 8) {
          touchMoved = true;
        }
        touchLastY = t.clientY;
        ev.preventDefault();
        state.targetScroll = IR.clamp(state.targetScroll + dy * 0.0024, 0, 1);
        updateNDC(t.clientX, t.clientY);
        lastPointerMoveAt = performance.now();
      }, { passive: false });

      canvas.addEventListener('touchend', function (ev) {
        if (modal && modal.isOpen()) return;
        if (touchMoved) return;
        if (ev.changedTouches && ev.changedTouches.length > 0) {
          var t = ev.changedTouches[0];
          updateNDC(t.clientX, t.clientY);
        }
        var hitEntry = pickHoveredEntry();
        if (hitEntry) openEntry(hitEntry);
      }, { passive: true });

      canvas.addEventListener('click', function (ev) {
        if (modal && modal.isOpen()) return;
        updateNDC(ev.clientX, ev.clientY);
        var hitEntry = pickHoveredEntry();
        if (hitEntry) openEntry(hitEntry);
      });

      window.addEventListener('keydown', function (ev) {
        var tag = (ev.target && ev.target.tagName) ? ev.target.tagName.toLowerCase() : '';
        if (tag === 'input' || tag === 'textarea') return;
        if (ev.key === 'r' || ev.key === 'R') {
          setRobotVisible(!state.robotVisible);
        } else if (ev.key === 'ArrowDown' || ev.key === 'PageDown') {
          state.targetScroll = IR.clamp(state.targetScroll + 0.14, 0, 1);
        } else if (ev.key === 'ArrowUp' || ev.key === 'PageUp') {
          state.targetScroll = IR.clamp(state.targetScroll - 0.14, 0, 1);
        } else if (ev.key === 'Home') {
          resetScroll();
        }
      });

      function openEntry(entry) {
        if (!entry || !modal) return;
        modal.openCardPreview(entry.meta);
      }

      function pickHoveredEntry() {
        raycaster.setFromCamera(pointerNDC, camera);
        var hits = raycaster.intersectObjects(hitMeshes, false);
        for (var i = 0; i < hits.length; i++) {
          var h = hits[i];
          // Strictly ignore clipped geometry below y = 0.001
          if (h.point.y < 0.001) continue;
          var id = h.object.userData.entryId;
          for (var j = 0; j < entries.length; j++) {
            if (entries[j].id === id) return entries[j];
          }
        }
        return null;
      }

      // -----------------------------------------------------------------------
      // 10. Main Render Loop: Differential Scroll, Datum Split, 3D Kinematics
      // -----------------------------------------------------------------------
      var prevTime = performance.now();
      var elapsedSec = 0;
      var frontIntervals = [];
      var rearIntervals = [];
      var clearancePlanes = [];
      var baseOffsetZero = { x: 0, y: 0, z: 0 };

      function setEntryHoverState(entry, hovered) {
        if (entry.isHovered === hovered) return;
        entry.isHovered = hovered;
        entry.mat.map = hovered ? entry.texHover : entry.texDefault;
        entry.mat.needsUpdate = true;
        if (entry.hoverBorder) {
          entry.hoverBorder.visible = hovered;
        }
      }

      function updateScrollThumb() {
        if (!scrollThumb || !scrollThumb.parentNode) return;
        var trackH = scrollThumb.parentNode.clientHeight || 1;
        var travel = Math.max(0, trackH - scrollThumb.clientHeight);
        scrollThumb.style.transform = 'translateY(' + (state.scroll * travel).toFixed(1) + 'px)';
      }

      function tick(now) {
        requestAnimationFrame(tick);
        var dt = IR.clamp((now - prevTime) * 0.001, 0.001, 0.05);
        prevTime = now;
        elapsedSec += dt;

        // Smooth inertia scroll
        state.scroll += (state.targetScroll - state.scroll) * (1 - Math.exp(-8.5 * dt));
        if (Math.abs(state.targetScroll - state.scroll) < 0.0002) {
          state.scroll = state.targetScroll;
        }
        updateScrollThumb();

        // Update entry positions & datum line split intervals
        frontIntervals.length = 0;
        rearIntervals.length = 0;
        clearancePlanes.length = 0;

        for (var i = 0; i < entries.length; i++) {
          var e = entries[i];
          var yCenter = e.effYBase + e.effSpeed * state.scroll;
          e.effY = yCenter;

          var targetHoverZ = e.isHovered ? 0.012 : 0.0;
          e.hoverZ += (targetHoverZ - e.hoverZ) * (1 - Math.exp(-14.0 * dt));

          e.group.position.set(e.effX, yCenter, e.spec.z + e.hoverZ);

          var bottomY = yCenter - e.effH * 0.5;
          var topY = yCenter + e.effH * 0.5;

          // Split datum line strictly across width while plane crosses y = 0.001
          if (bottomY <= 0.008 && topY >= 0.001) {
            var iv = [e.effX - e.effW * 0.5, e.effX + e.effW * 0.5];
            if (e.spec.layer === 'front') frontIntervals.push(iv);
            else rearIntervals.push(iv);
          }

          // Only active visible portions constrain the robot arm
          if (topY > 0.02) {
            clearancePlanes.push({
              x: e.effX,
              y: yCenter,
              z: e.spec.z + e.hoverZ,
              w: e.effW,
              h: e.effH,
              side: e.spec.layer === 'front' ? 'front' : 'back',
              halfThickness: 0.008,
              margin: 0.032,
              needleMargin: 0.024
            });
          }
        }

        frontDatumLine.updateSplits(frontIntervals);
        rearDatumLine.updateSplits(rearIntervals);

        // Per-frame Raycaster hover & 3D robot target update (even when mouse is stationary during scroll!)
        var hovered = (!modal || !modal.isOpen()) ? pickHoveredEntry() : null;
        var hoveredId = hovered ? hovered.id : null;
        state.hoveredId = hoveredId;
        for (var j = 0; j < entries.length; j++) {
          setEntryHoverState(entries[j], entries[j].id === hoveredId);
        }
        canvas.style.cursor = hovered ? 'pointer' : 'default';

        // Compute 3D continuum robot target
        var useAuto = state.interactionMode === 'auto' || (!pointerActive && (now - lastPointerMoveAt > 1800));
        var goal = { x: 0.14, y: 0.72, z: 0.04 };

        if (hovered) {
          // Bend deliberately toward the hovered plane in true 3D XYZ space
          var zOff = hovered.spec.layer === 'front' ? -0.18 : 0.18;
          goal.x = IR.clamp(hovered.effX * 0.62, -0.58, 0.58);
          goal.y = IR.clamp(hovered.effY + 0.04, 0.34, 0.88);
          goal.z = IR.clamp(hovered.spec.z + zOff, -0.44, 0.34);
        } else if (!useAuto) {
          raycaster.setFromCamera(pointerNDC, camera);
          if (raycaster.ray.intersectPlane(trackingPlane, trackingHit)) {
            goal.x = IR.clamp(trackingHit.x, -0.62, 0.62);
            goal.y = IR.clamp(trackingHit.y, 0.28, 0.90);
            goal.z = IR.clamp(0.14 * Math.sin(pointerNDC.x * 1.6) + 0.08 * (0.5 - state.scroll), -0.34, 0.26);
          }
        } else {
          // Calm museum-grade autonomous 3D figure-8 sweep reacting subtly to scroll
          goal.x = 0.28 * Math.sin(elapsedSec * 0.52);
          goal.y = 0.70 + 0.12 * Math.sin(elapsedSec * 0.78 + 0.6);
          goal.z = 0.20 * Math.cos(elapsedSec * 0.44) - 0.06 * state.scroll;
        }

        // Enforce strict collision clearance against both front & rear entry planes
        var probeSol = IR.solveSpatialIK(goal.x, goal.y, goal.z, motionState.targetU);
        var safeGoal = IR.enforcePlaneClearance(probeSol, goal, clearancePlanes, baseOffsetZero);

        IR.stepSpatialMotion(motionState, dt, safeGoal);
        if (robot) {
          robot.update(
            motionState.u[0],
            motionState.u[1],
            motionState.u[2],
            motionState.u[3],
            elapsedSec
          );
        }

        renderer.render(scene, camera);
      }

      syncAllUI();
      requestAnimationFrame(tick);
    })();
