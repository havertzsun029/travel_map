(function () {
      'use strict';

      var IR = window.IndustrialRobot;
      var THREE = window.THREE;
      var canvas = document.getElementById('stage');

      if (!THREE || !IR) {
        var fb = document.getElementById('webgl-fallback');
        if (fb) fb.classList.add('is-visible');
        return;
      }

      // -----------------------------------------------------------------------
      // 1. Renderer, Scene & Pure #000000 Void Setup
      // -----------------------------------------------------------------------

      var renderer;
      try {
        renderer = new THREE.WebGLRenderer({
          canvas: canvas,
          antialias: true,
          alpha: false,
          powerPreference: 'high-performance'
        });
      } catch (e) {
        var fb2 = document.getElementById('webgl-fallback');
        if (fb2) fb2.classList.add('is-visible');
        return;
      }

      renderer.outputEncoding = THREE.sRGBEncoding;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.08;
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.localClippingEnabled = true;
      renderer.setClearColor(0x000000, 1.0);

      var scene = new THREE.Scene();
      scene.background = new THREE.Color(0x000000);

      var camera = new THREE.PerspectiveCamera(34, window.innerWidth / window.innerHeight, 0.08, 40);
      camera.position.set(0, 0.65, 2.38);
      camera.lookAt(0, 0.46, -0.04);

      var floorClipPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.001);

      var dpr = Math.min(window.devicePixelRatio || 1, 2);
      var rtWidth = Math.max(1, Math.floor(window.innerWidth * dpr));
      var rtHeight = Math.max(1, Math.floor(window.innerHeight * dpr));

      var bgRT = new THREE.WebGLRenderTarget(rtWidth, rtHeight, {
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        format: THREE.RGBAFormat,
        type: THREE.UnsignedByteType,
        depthBuffer: true,
        stencilBuffer: false
      });

      // -----------------------------------------------------------------------
      // 2. State, Modal, Portal Bridge & Standard Controls
      // -----------------------------------------------------------------------

      var state = {
        preset: window.sitePreset || 'chrome-steel',
        motionMode: 'mouse',
        robotVisible: true,
        scrollTarget: 0,
        scrollCur: 0,
        pointerActive: false,
        lastPointerTime: 0,
        hoveredId: null
      };

      var modal = IR.createModalController({ theme: 'dark' });
      var robotToggleBtn = document.getElementById('btn-robot-toggle');

      function updateToggleLabel() {
        if (!robotToggleBtn) return;
        robotToggleBtn.textContent = state.robotVisible ? '隐藏机械臂' : '显示机械臂';
      }

      function getPublicState() {
        return {
          preset: state.preset,
          mode: 'dark',
          motionMode: state.motionMode,
          robotVisible: state.robotVisible,
          scroll: Number(state.scrollCur.toFixed(3))
        };
      }

      var stdControls = null;
      var bridge = null;

      function emitCurrentState() {
        if (stdControls) {
          stdControls.syncUI({
            preset: state.preset,
            mode: 'dark',
            robotVisible: state.robotVisible
          });
        }
        updateToggleLabel();
        if (bridge) bridge.emitState(getPublicState());
      }

      var robotFade = {
        value: 1,
        target: 1,
        duration: 0.18,
        defaults: []
      };

      function captureRobotMatDefaults() {
        robotFade.defaults = [];
        if (typeof robot === 'undefined' || !robot || !robot.materials) return;
        var keys = Object.keys(robot.materials);
        for (var i = 0; i < keys.length; i++) {
          var m = robot.materials[keys[i]];
          if (!m) continue;
          robotFade.defaults.push({
            mat: m,
            transparent: Boolean(m.transparent),
            opacity: (typeof m.opacity === 'number') ? m.opacity : 1,
            depthWrite: (typeof m.depthWrite === 'boolean') ? m.depthWrite : true
          });
        }
      }

      function applyRobotFade(v) {
        if (typeof robot === 'undefined' || !robot) return;
        var c = IR.clamp(v, 0, 1);
        if (c <= 0.002) {
          robot.root.visible = false;
          return;
        }
        robot.root.visible = true;
        var full = c >= 0.998;
        for (var i = 0; i < robotFade.defaults.length; i++) {
          var d = robotFade.defaults[i];
          if (full) {
            if (d.mat.transparent !== d.transparent) {
              d.mat.transparent = d.transparent;
              d.mat.needsUpdate = true;
            }
            d.mat.opacity = d.opacity;
            d.mat.depthWrite = d.depthWrite;
          } else {
            if (!d.mat.transparent) {
              d.mat.transparent = true;
              d.mat.needsUpdate = true;
            }
            d.mat.opacity = d.opacity * c;
            d.mat.depthWrite = false;
          }
        }
      }

      function setPreset(nextPreset) {
        if (!IR.PRESETS[nextPreset]) return;
        state.preset = nextPreset;
        robot.applyPreset(nextPreset, 'dark');
        captureRobotMatDefaults();
        applyRobotFade(robotFade.value);
        emitCurrentState();
      }

      function setMotionMode(nextMode) {
        if (nextMode === 'mouse' || nextMode === 'auto') {
          state.motionMode = nextMode;
          if (nextMode === 'auto') state.pointerActive = false;
          emitCurrentState();
        }
      }

      function setRobotVisible(vis) {
        state.robotVisible = Boolean(vis);
        robotFade.target = state.robotVisible ? 1 : 0;
        if (state.robotVisible) {
          robot.root.visible = true;
        }
        emitCurrentState();
      }

      function resetScroll() {
        state.scrollTarget = 0;
        emitCurrentState();
      }

      bridge = IR.createPortalBridge({
        setPreset: setPreset,
        setMode: function (m) {
          if (m === 'mouse' || m === 'auto') setMotionMode(m);
          else emitCurrentState();
        },
        setRobotVisible: setRobotVisible,
        resetScroll: resetScroll,
        requestState: getPublicState
      });

      // Handle geo3d:setMode with 'mouse' | 'auto' directly (since core bridge filters light/dark)


      stdControls = IR.bindStandardControls({
        setPreset: setPreset,
        toggleRobot: function () { setRobotVisible(!state.robotVisible); },
        setRobotVisible: setRobotVisible,
        openLogin: function () { if (modal) modal.openLogin(); },
        resetScroll: resetScroll
      });

      // -----------------------------------------------------------------------
      // 3. Dedicated Monochrome Studio PMREM, Light Rig & Robot Assembly
      // -----------------------------------------------------------------------

      var envRT = IR.createIndustrialEnv(THREE, renderer, 'dark');
      scene.environment = envRT.texture;
      IR.createRobotLightRig(THREE, scene, 'dark');

      var robot = IR.buildRobotAssembly(THREE, state.preset, 'dark');
      robot.root.position.set(0, 0, 0);
      scene.add(robot.root);
      captureRobotMatDefaults();
      applyRobotFade(robotFade.value);

      // Initial pose gracefully cuts behind BOTH Travel (upper-left) & Notes (mid-right)
      var motion = IR.createSpatialMotionState([-1.15, 0.22, 1.48, -0.34]);
      robot.update(motion.u[0], motion.u[1], motion.u[2], motion.u[3], 0);

      // -----------------------------------------------------------------------
      // 4. Localized Crisp White Perspective Tabletop Grid (y = 0, Zero Fog)
      // -----------------------------------------------------------------------

      var TABLE_W = 2.30;
      var TABLE_Z_MIN = -1.25;
      var TABLE_Z_MAX = 0.72;
      var TABLE_DEPTH = TABLE_Z_MAX - TABLE_Z_MIN;
      var TABLE_CENTER_Z = (TABLE_Z_MIN + TABLE_Z_MAX) * 0.5;

      var gridGeo = new THREE.PlaneGeometry(TABLE_W, TABLE_DEPTH, 1, 1);
      gridGeo.rotateX(-Math.PI * 0.5);

      var gridMat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.FrontSide,
        extensions: { derivatives: true },
        uniforms: {
          uTableW: { value: TABLE_W },
          uZMin: { value: TABLE_Z_MIN },
          uZMax: { value: TABLE_Z_MAX }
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
          'uniform float uTableW;',
          'uniform float uZMin;',
          'uniform float uZMax;',
          'varying vec3 vWorldPos;',
          '',
          'float crispLine(float coord, float spacing, float widthPx) {',
          '  float g = coord / spacing;',
          '  float dist = abs(fract(g - 0.5) - 0.5) / max(fwidth(g), 1e-5);',
          '  return 1.0 - smoothstep(widthPx - 0.45, widthPx + 0.55, dist);',
          '}',
          '',
          'float exactRule(float pos, float target, float widthPx) {',
          '  float d = abs(pos - target) / max(fwidth(pos), 1e-5);',
          '  return 1.0 - smoothstep(widthPx - 0.4, widthPx + 0.6, d);',
          '}',
          '',
          'void main() {',
          '  float x = vWorldPos.x;',
          '  float z = vWorldPos.z;',
          '',
          '  float cell = crispLine(x, 0.23, 0.65);',
          '  cell = max(cell, crispLine(z, 0.22, 0.65));',
          '',
          '  float borderX = max(exactRule(x, -uTableW * 0.5, 0.85), exactRule(x, uTableW * 0.5, 0.85));',
          '  float borderZ = max(exactRule(z, uZMin, 0.85), exactRule(z, uZMax, 0.85));',
          '  float border = max(borderX, borderZ);',
          '',
          '  // Front (+0.46) and rear (-0.56) razor-thin datum hairlines',
          '  float datumFront = exactRule(z, 0.46, 0.95);',
          '  float datumRear = exactRule(z, -0.56, 0.95);',
          '  float axisX = exactRule(x, 0.0, 0.72);',
          '  float axisZ = exactRule(z, 0.0, 0.72);',
          '',
          '  float originCross = 0.0;',
          '  if (abs(x) < 0.14 && abs(z) < 0.14) {',
          '    originCross = max(exactRule(x, 0.0, 1.05), exactRule(z, 0.0, 1.05));',
          '  }',
          '',
          '  float alpha = cell * 0.42;',
          '  alpha = max(alpha, border * 0.78);',
          '  alpha = max(alpha, max(axisX, axisZ) * 0.48);',
          '  alpha = max(alpha, max(datumFront, datumRear) * 0.96);',
          '  alpha = max(alpha, originCross * 0.95);',
          '',
          '  if (alpha < 0.01) discard;',
          '  gl_FragColor = vec4(1.0, 1.0, 1.0, alpha);',
          '}'
        ].join('\n')
      });

      var gridMesh = new THREE.Mesh(gridGeo, gridMat);
      gridMesh.position.set(0, 0.0, TABLE_CENTER_Z);
      gridMesh.renderOrder = 1;
      scene.add(gridMesh);

      // Dedicated crisp white 3D datum hairlines at y = 0.0015 for razor clarity at grazing angle
      function createDatumLine(zPos, opacity) {
        var pts = [
          new THREE.Vector3(-TABLE_W * 0.5, 0.0015, zPos),
          new THREE.Vector3(TABLE_W * 0.5, 0.0015, zPos)
        ];
        var g = new THREE.BufferGeometry().setFromPoints(pts);
        var m = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: opacity });
        return new THREE.Line(g, m);
      }
      scene.add(createDatumLine(0.46, 0.92));
      scene.add(createDatumLine(-0.56, 0.84));

      // -----------------------------------------------------------------------
      // 5. High-DPI Grotesque Typography Texture Generators (Experimental Jetset)
      // -----------------------------------------------------------------------

      var FONT_SANS = '"Helvetica Neue", "Helvetica", "Arial", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';

      function makeFgCanvasTexture(wPx, hPx, drawFn) {
        var c = document.createElement('canvas');
        c.width = wPx;
        c.height = hPx;
        var ctx = c.getContext('2d');
        ctx.clearRect(0, 0, wPx, hPx);
        drawFn(ctx, wPx, hPx);
        var tex = new THREE.CanvasTexture(c);
        tex.encoding = THREE.sRGBEncoding;
        tex.minFilter = THREE.LinearMipmapLinearFilter;
        tex.magFilter = THREE.LinearFilter;
        tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy() || 1);
        tex.needsUpdate = true;
        return tex;
      }

      /**
       * Foreground Boolean masks use exact channel encoding on pure black bg:
       *   R = XOR-able ink/typography/rules (black on white void, flips pure white on dark negative steel)
       *   G = Solid locked #000000 button/block fill (never flips!)
       *   B = Solid locked #FFFFFF text inside button block
       */
      function makeBooleanMaskTexture(wPx, hPx, drawFn) {
        var c = document.createElement('canvas');
        c.width = wPx;
        c.height = hPx;
        var ctx = c.getContext('2d');
        ctx.globalCompositeOperation = 'source-over';
        ctx.fillStyle = '#000000';
        ctx.fillRect(0, 0, wPx, hPx);
        drawFn(ctx, wPx, hPx);
        var tex = new THREE.CanvasTexture(c);
        tex.minFilter = THREE.LinearMipmapLinearFilter;
        tex.magFilter = THREE.LinearFilter;
        tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy() || 1);
        tex.generateMipmaps = true;
        tex.needsUpdate = true;
        return tex;
      }

      function drawTravelMask(ctx, W, H) {
        var padX = Math.round(W * 0.068);
        var padY = Math.round(H * 0.092);

        // Channel R = XOR typography & hairlines (#FF0000 with 'lighter' so channels never overwrite)
        ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = '#FF0000';
        ctx.strokeStyle = '#FF0000';

        // Clean top architectural hairline (zero decorative numbers or micro-English clutter)
        ctx.lineWidth = Math.max(2, Math.round(H * 0.0045));
        ctx.beginPath();
        ctx.moveTo(padX, padY);
        ctx.lineTo(W - padX, padY);
        ctx.stroke();

        // Oversized Experimental-Jetset grotesque headline
        ctx.textAlign = 'left';
        ctx.textBaseline = 'alphabetic';
        ctx.font = '800 ' + Math.round(H * 0.36) + 'px ' + FONT_SANS;
        ctx.fillText('travel', padX - 4, Math.round(H * 0.45));

        // Chinese title + concise 1-line capability subtitle
        ctx.textBaseline = 'top';
        ctx.font = '700 ' + Math.round(H * 0.094) + 'px ' + FONT_SANS;
        ctx.fillText('旅行地图', padX, Math.round(H * 0.505));

        ctx.font = '500 ' + Math.round(H * 0.056) + 'px ' + FONT_SANS;
        ctx.fillText('行程规划 · 路线编辑 · 多人协作', padX, Math.round(H * 0.625));

        // Minimal geometric crosshair on right
        var cx = W - padX - Math.round(H * 0.068);
        var cy = Math.round(H * 0.555);
        var cr = Math.round(H * 0.044);
        ctx.lineWidth = Math.max(2, Math.round(H * 0.004));
        ctx.beginPath();
        ctx.moveTo(cx - cr, cy);
        ctx.lineTo(cx + cr, cy);
        ctx.moveTo(cx, cy - cr);
        ctx.lineTo(cx, cy + cr);
        ctx.stroke();

        // Solid crisp #000000 CTA block (Channel G) with locked #FFFFFF text (Channel B)
        var btnW = Math.round(W * 0.36);
        var btnH = Math.round(H * 0.14);
        var btnX = padX;
        var btnY = H - padY - btnH + Math.round(H * 0.01);

        ctx.globalCompositeOperation = 'source-over';
        ctx.fillStyle = '#00FF00';
        ctx.fillRect(btnX, btnY, btnW, btnH);

        ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = '#0000FF';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = '700 ' + Math.round(H * 0.064) + 'px ' + FONT_SANS;
        ctx.fillText('登录使用 ↗', btnX + btnW * 0.5, btnY + btnH * 0.52);

        ctx.globalCompositeOperation = 'source-over';
      }

      function drawNotesMask(ctx, W, H) {
        var cx = W * 0.5;
        var cy = H * 0.5;
        var rad = W * 0.485;

        ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = '#FF0000';
        ctx.strokeStyle = '#FF0000';

        // Subtle 4 cardinal registration ticks
        ctx.lineWidth = Math.max(2, Math.round(W * 0.004));
        var tick = W * 0.032;
        ctx.beginPath();
        ctx.moveTo(cx, cy - rad);
        ctx.lineTo(cx, cy - rad + tick);
        ctx.moveTo(cx, cy + rad);
        ctx.lineTo(cx, cy + rad - tick);
        ctx.moveTo(cx - rad, cy);
        ctx.lineTo(cx - rad + tick, cy);
        ctx.moveTo(cx + rad, cy);
        ctx.lineTo(cx + rad - tick, cy);
        ctx.stroke();

        // Typography raised cleanly into the upper/center half above the floor grid horizon
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = '800 ' + Math.round(H * 0.23) + 'px ' + FONT_SANS;
        ctx.fillText('notes', cx, Math.round(H * 0.345));

        // Horizontal crisp divider
        var lineY = Math.round(H * 0.485);
        ctx.lineWidth = Math.max(2, Math.round(H * 0.0045));
        ctx.beginPath();
        ctx.moveTo(cx - W * 0.24, lineY);
        ctx.lineTo(cx + W * 0.24, lineY);
        ctx.stroke();

        // Chinese title + concise 1-line subtitle
        ctx.textBaseline = 'top';
        ctx.font = '700 ' + Math.round(H * 0.072) + 'px ' + FONT_SANS;
        ctx.fillText('个人知识库', cx, Math.round(H * 0.525));

        ctx.font = '500 ' + Math.round(H * 0.044) + 'px ' + FONT_SANS;
        ctx.fillText('方法推导 · 笔记沉淀', cx, Math.round(H * 0.625));

        ctx.globalCompositeOperation = 'source-over';
      }

      function drawToolsMask(ctx, W, H) {
        var padX = Math.round(W * 0.056);
        var padY = Math.round(H * 0.13);
        var splitX = Math.round(W * 0.54);

        ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = '#FF0000';
        ctx.strokeStyle = '#FF0000';

        // Vertical architectural divider rule
        ctx.lineWidth = Math.max(2, Math.round(H * 0.007));
        ctx.beginPath();
        ctx.moveTo(splitX, padY);
        ctx.lineTo(splitX, H - padY);
        ctx.stroke();

        // Left block: monumental lowercase tools centered vertically
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.font = '800 ' + Math.round(H * 0.44) + 'px ' + FONT_SANS;
        ctx.fillText('tools', padX - 4, Math.round(H * 0.52));

        // Right block: Chinese title + 1-line subtitle + crisp hairline status
        var rx = splitX + Math.round(W * 0.045);
        ctx.textBaseline = 'top';
        ctx.font = '700 ' + Math.round(H * 0.16) + 'px ' + FONT_SANS;
        ctx.fillText('个人工具', rx, padY + Math.round(H * 0.03));

        ctx.font = '500 ' + Math.round(H * 0.088) + 'px ' + FONT_SANS;
        ctx.fillText('日常效率 · 私人工作台', rx, Math.round(H * 0.44));

        // Hairline tag
        var tagW = Math.round(W * 0.16);
        var tagH = Math.round(H * 0.17);
        var tagY = H - padY - tagH;
        ctx.lineWidth = Math.max(2, Math.round(H * 0.006));
        ctx.strokeRect(rx, tagY, tagW, tagH);

        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = '700 ' + Math.round(H * 0.078) + 'px ' + FONT_SANS;
        ctx.fillText('筹备中', rx + tagW * 0.5, tagY + tagH * 0.53);

        ctx.globalCompositeOperation = 'source-over';
      }

      function drawResearchSolid(ctx, W, H) {
        ctx.fillStyle = '#000000';
        ctx.fillRect(0, 0, W, H);

        var pad = Math.round(W * 0.055);
        var brk = Math.round(W * 0.078);
        ctx.strokeStyle = '#FFFFFF';
        ctx.fillStyle = '#FFFFFF';
        ctx.lineWidth = Math.max(3, Math.round(W * 0.0055));

        // 4 crisp white L-brackets
        ctx.beginPath();
        ctx.moveTo(pad, pad + brk); ctx.lineTo(pad, pad); ctx.lineTo(pad + brk, pad);
        ctx.moveTo(W - pad - brk, pad); ctx.lineTo(W - pad, pad); ctx.lineTo(W - pad, pad + brk);
        ctx.moveTo(pad, H - pad - brk); ctx.lineTo(pad, H - pad); ctx.lineTo(pad + brk, H - pad);
        ctx.moveTo(W - pad - brk, H - pad); ctx.lineTo(W - pad, H - pad); ctx.lineTo(W - pad, H - pad - brk);
        ctx.stroke();

        var inner = pad + Math.round(W * 0.042);

        // Minimalist geometric concentric target motif in upper-right
        var cx = W - inner - Math.round(W * 0.095);
        var cy = inner + Math.round(H * 0.145);
        ctx.strokeStyle = 'rgba(255,255,255,0.82)';
        ctx.lineWidth = Math.max(2, Math.round(W * 0.003));
        ctx.beginPath(); ctx.arc(cx, cy, W * 0.072, 0, Math.PI * 2); ctx.stroke();
        ctx.beginPath(); ctx.arc(cx, cy, W * 0.034, 0, Math.PI * 2); ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(cx - W * 0.092, cy); ctx.lineTo(cx + W * 0.092, cy);
        ctx.moveTo(cx, cy - W * 0.092); ctx.lineTo(cx, cy + W * 0.092);
        ctx.stroke();

        // Oversized white grotesque title
        ctx.fillStyle = '#FFFFFF';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'alphabetic';
        ctx.font = '800 ' + Math.round(H * 0.215) + 'px ' + FONT_SANS;
        ctx.fillText('research', inner - 3, Math.round(H * 0.56));

        // Hairline
        var ry = Math.round(H * 0.625);
        ctx.strokeStyle = 'rgba(255,255,255,0.75)';
        ctx.lineWidth = Math.max(2, Math.round(W * 0.003));
        ctx.beginPath(); ctx.moveTo(inner, ry); ctx.lineTo(W - inner, ry); ctx.stroke();

        // Chinese labels
        ctx.fillStyle = '#FFFFFF';
        ctx.textBaseline = 'top';
        ctx.font = '700 ' + Math.round(H * 0.076) + 'px ' + FONT_SANS;
        ctx.fillText('连续体机器人研究', inner, ry + Math.round(H * 0.05));

        ctx.fillStyle = 'rgba(255,255,255,0.72)';
        ctx.font = '500 ' + Math.round(H * 0.050) + 'px ' + FONT_SANS;
        ctx.fillText('空间运动学 · 多骨架构型', inner, ry + Math.round(H * 0.16));
      }

      function drawMusicSolid(ctx, W, H) {
        ctx.fillStyle = '#000000';
        ctx.fillRect(0, 0, W, H);

        var pad = Math.round(W * 0.082);
        ctx.strokeStyle = 'rgba(255,255,255,0.92)';
        ctx.lineWidth = Math.max(3, Math.round(W * 0.005));
        ctx.strokeRect(Math.round(W * 0.03), Math.round(H * 0.03), W - Math.round(W * 0.06), H - Math.round(H * 0.06));

        // Pure white horizontal harmonic bars motif (zero decorative numbers)
        var barWidths = [0.46, 0.84, 0.34, 0.68, 0.54, 0.24, 0.74];
        var barStartY = Math.round(H * 0.13);
        var barStep = Math.round(H * 0.050);
        var barH = Math.max(6, Math.round(H * 0.025));
        var availW = W - pad * 2;
        ctx.fillStyle = '#FFFFFF';
        for (var i = 0; i < barWidths.length; i++) {
          ctx.fillRect(pad, barStartY + i * barStep, Math.round(availW * barWidths[i]), barH);
        }

        // Oversized white grotesque title
        ctx.textAlign = 'left';
        ctx.textBaseline = 'alphabetic';
        ctx.font = '800 ' + Math.round(H * 0.235) + 'px ' + FONT_SANS;
        ctx.fillText('music', pad - 2, Math.round(H * 0.70));

        ctx.textBaseline = 'top';
        ctx.font = '700 ' + Math.round(H * 0.078) + 'px ' + FONT_SANS;
        ctx.fillText('音乐', pad, Math.round(H * 0.74));

        ctx.fillStyle = 'rgba(255,255,255,0.72)';
        ctx.font = '500 ' + Math.round(H * 0.052) + 'px ' + FONT_SANS;
        ctx.fillText('声景探索 · 听觉节律', pad, Math.round(H * 0.845));
      }

      // -----------------------------------------------------------------------
      // 6. Exact Boolean Negative Inversion Shader Factory (ZERO .clone()!)
      // -----------------------------------------------------------------------

      function createBooleanMaterial(bgRenderTarget, fgMaskTex, shapeType) {
        return new THREE.ShaderMaterial({
          transparent: true,
          depthWrite: true,
          depthTest: true,
          side: THREE.FrontSide,
          clippingPlanes: [floorClipPlane],
          clipping: true,
          extensions: { derivatives: true },
          uniforms: {
            uBgTex: { value: bgRenderTarget.texture },
            uFgTex: { value: fgMaskTex },
            uResolution: { value: new THREE.Vector2(rtWidth, rtHeight) },
            uShapeType: { value: shapeType },
            uHover: { value: 0.0 },
            uTime: { value: 0.0 }
          },
          vertexShader: [
            'varying vec2 vUv;',
            'varying vec3 vWorldPos;',
            'void main() {',
            '  vUv = uv;',
            '  vec4 wp = modelMatrix * vec4(position, 1.0);',
            '  vWorldPos = wp.xyz;',
            '  gl_Position = projectionMatrix * viewMatrix * wp;',
            '}'
          ].join('\n'),
          fragmentShader: [
            'uniform sampler2D uBgTex;',
            'uniform sampler2D uFgTex;',
            'uniform vec2 uResolution;',
            'uniform float uShapeType;',
            'uniform float uHover;',
            'uniform float uTime;',
            'varying vec2 vUv;',
            'varying vec3 vWorldPos;',
            '',
            'vec3 linearToSRGBApprox(vec3 c) {',
            '  vec3 lo = c * 12.92;',
            '  vec3 hi = 1.055 * pow(max(c, vec3(0.00001)), vec3(1.0 / 2.4)) - 0.055;',
            '  return mix(lo, hi, step(vec3(0.0031308), c));',
            '}',
            '',
            'void main() {',
            '  if (vWorldPos.y < 0.001) discard;',
            '',
            '  float shapeAlpha = 1.0;',
            '  float edgeBorder = 0.0;',
            '',
            '  if (uShapeType > 0.5 && uShapeType < 1.5) {',
            '    // shapeType 1: Pure analytic geometric circle (Notes)',
            '    vec2 p = vUv - vec2(0.5);',
            '    float d = length(p) - 0.494;',
            '    float fw = max(fwidth(d), 0.0015);',
            '    shapeAlpha = 1.0 - smoothstep(-fw, fw, d);',
            '    if (shapeAlpha < 0.02) discard;',
            '    edgeBorder = (1.0 - smoothstep(0.0, fw * 2.2, abs(d + fw * 1.4))) * uHover;',
            '  } else {',
            '    // shapeType 0 (Rectangle - Travel) & shapeType 2 (Horizontal Bar - Tools)',
            '    vec2 edgeDist = min(vUv, vec2(1.0) - vUv);',
            '    float minE = min(edgeDist.x, edgeDist.y);',
            '    float fw = max(fwidth(minE), 0.0012);',
            '    edgeBorder = (1.0 - smoothstep(0.0, fw * 2.8, minE)) * uHover;',
            '  }',
            '',
            '  // Razor-sharp exact screen-space Boolean sample (ZERO blur, ZERO refraction)',
            '  vec2 screenUV = clamp(gl_FragCoord.xy / max(uResolution, vec2(1.0)), vec2(0.0), vec2(1.0));',
            '  vec4 bg = texture2D(uBgTex, screenUV);',
            '',
            '  // Convert linear RT radiance to perceptual sRGB before silver-gelatin inversion',
            '  vec3 bgLin = clamp(bg.rgb, 0.0, 1.0);',
            '  float hasBg = smoothstep(0.002, 0.018, max(bg.a, max(bgLin.r, max(bgLin.g, bgLin.b))));',
            '',
            '  // Gently dampen semi-transparent floor grid lines behind notes typography band (leaving 1.0-alpha steel 100% razor sharp)',
            '  float gridDamp = 1.0;',
            '  if (uShapeType > 0.5 && uShapeType < 1.5) {',
            '    float bandX = 1.0 - smoothstep(0.28, 0.42, abs(vUv.x - 0.5));',
            '    float bandY = smoothstep(0.26, 0.34, vUv.y) * (1.0 - smoothstep(0.68, 0.78, vUv.y));',
            '    float isSoftGrid = 1.0 - smoothstep(0.965, 0.996, bg.a);',
            '    gridDamp = 1.0 - bandX * bandY * isSoftGrid * 0.88;',
            '  }',
            '',
            '  vec3 srgb = linearToSRGBApprox(bgLin) * hasBg * gridDamp;',
            '  float lum = dot(srgb, vec3(0.2126, 0.7152, 0.0722));',
            '',
            '  // Exact monochrome negative film inversion: void (0) -> pure #FFFFFF (1),',
            '  // white grid line (1) -> pure #000000 (0), bright steel -> stark dark photogram negative',
            '  float negRaw = 1.0 - lum;',
            '  float negContrast = smoothstep(0.07, 0.91, negRaw);',
            '  float negVal = mix(negRaw, negContrast, 0.56);',
            '',
            '  // Keep unoccluded void pure #FFFFFF and peak specular/lines pure #000000',
            '  vec3 outCol = vec3(clamp(negVal, 0.0, 1.0));',
            '',
            '  // Sample crisp foreground typography & button masks (R=XOR ink, G=solid black block, B=solid white ink)',
            '  vec3 fg = texture2D(uFgTex, vUv).rgb;',
            '  float inkXOR = smoothstep(0.22, 0.78, fg.r);',
            '  float solidBlk = smoothstep(0.30, 0.72, fg.g);',
            '  float solidWht = smoothstep(0.22, 0.78, fg.b);',
            '',
            '  // Adaptive high-contrast optical XOR so typography stays 100% legible over dark negative steel',
            '  vec3 xorInkColor = (negVal < 0.52) ? vec3(1.0) : vec3(0.0);',
            '  outCol = mix(outCol, xorInkColor, inkXOR);',
            '',
            '  // Locked solid black CTA button with crisp white text (never muddied by background)',
            '  outCol = mix(outCol, vec3(0.0), solidBlk);',
            '  outCol = mix(outCol, vec3(1.0), solidWht);',
            '',
            '  // Subtle hover hairline pulse strictly inside geometric boundary',
            '  if (edgeBorder > 0.01) {',
            '    vec3 borderCol = (negVal < 0.5) ? vec3(1.0) : vec3(0.0);',
            '    outCol = mix(outCol, borderCol, edgeBorder * 0.92);',
            '  }',
            '',
            '  gl_FragColor = vec4(outCol, shapeAlpha);',
            '}'
          ].join('\n')
        });
      }

      // -----------------------------------------------------------------------
      // 7. Build All 5 Distinct Geometric Boolean Compositions
      // -----------------------------------------------------------------------

      var fgGroup = new THREE.Group();
      fgGroup.name = 'BooleanForegroundPlanes';
      scene.add(fgGroup);

      var bgGroup = new THREE.Group();
      bgGroup.name = 'SolidBackgroundMonoliths';
      scene.add(bgGroup);

      var entries = [];
      var fgEntries = [];
      var fgMeshes = [];
      var allHitMeshes = [];

      function findSiteEntry(id) {
        for (var i = 0; i < IR.SITE_ENTRIES.length; i++) {
          if (IR.SITE_ENTRIES[i].id === id) return IR.SITE_ENTRIES[i];
        }
        return { id: id };
      }

      function addForegroundBoolean(cfg) {
        var tex = makeBooleanMaskTexture(cfg.texW, cfg.texH, cfg.draw);
        var mat = createBooleanMaterial(bgRT, tex, cfg.shapeType);
        var geo = new THREE.PlaneGeometry(cfg.w, cfg.h, 1, 1);
        var mesh = new THREE.Mesh(geo, mat);
        mesh.position.set(cfg.x, cfg.yBase, cfg.z);
        mesh.renderOrder = 20 + cfg.order;
        mesh.userData.entryId = cfg.id;
        fgGroup.add(mesh);

        var rec = {
          id: cfg.id,
          layer: 'front',
          shapeType: cfg.shapeType,
          xBase: cfg.x,
          yBase: cfg.yBase,
          zBase: cfg.z,
          speed: (typeof cfg.speed === 'number') ? cfg.speed : 0.62,
          w: cfg.w,
          h: cfg.h,
          mesh: mesh,
          mat: mat,
          hoverVal: 0,
          site: findSiteEntry(cfg.id)
        };
        entries.push(rec);
        fgEntries.push(rec);
        fgMeshes.push(mesh);
        allHitMeshes.push(mesh);
      }

      function addBackgroundSolid(cfg) {
        var tex = makeFgCanvasTexture(cfg.texW, cfg.texH, cfg.draw);
        var mat = new THREE.MeshBasicMaterial({
          map: tex,
          side: THREE.FrontSide,
          toneMapped: false,
          clippingPlanes: [floorClipPlane]
        });
        var geo = new THREE.PlaneGeometry(cfg.w, cfg.h, 1, 1);
        var mesh = new THREE.Mesh(geo, mat);
        mesh.position.set(cfg.x, cfg.yBase, cfg.z);
        mesh.renderOrder = 2 + cfg.order;
        mesh.userData.entryId = cfg.id;
        bgGroup.add(mesh);

        // Crisp hairline border frame for hover highlight
        var bGeo = new THREE.EdgesGeometry(geo);
        var bMat = new THREE.LineBasicMaterial({
          color: 0xffffff,
          transparent: true,
          opacity: 0.0,
          clippingPlanes: [floorClipPlane]
        });
        var bLine = new THREE.LineSegments(bGeo, bMat);
        mesh.add(bLine);

        var rec = {
          id: cfg.id,
          layer: 'back',
          shapeType: 0,
          xBase: cfg.x,
          yBase: cfg.yBase,
          zBase: cfg.z,
          speed: (typeof cfg.speed === 'number') ? cfg.speed : 0.45,
          w: cfg.w,
          h: cfg.h,
          mesh: mesh,
          mat: mat,
          borderMat: bMat,
          hoverVal: 0,
          site: findSiteEntry(cfg.id)
        };
        entries.push(rec);
        allHitMeshes.push(mesh);
      }

      // --- Foreground Boolean Negative Shapes (z = +0.46) ---
      addForegroundBoolean({
        id: 'travel',
        shapeType: 0,
        order: 1,
        x: -0.34,
        yBase: 0.64,
        z: 0.46,
        speed: 0.62,
        w: 0.60,
        h: 0.36,
        texW: 1200,
        texH: 720,
        draw: drawTravelMask
      });

      addForegroundBoolean({
        id: 'notes',
        shapeType: 1,
        order: 2,
        x: 0.44,
        yBase: 0.24,
        z: 0.46,
        speed: 0.62,
        w: 0.44,
        h: 0.44,
        texW: 1024,
        texH: 1024,
        draw: drawNotesMask
      });

      addForegroundBoolean({
        id: 'tools',
        shapeType: 2,
        order: 3,
        x: -0.26,
        yBase: -0.34,
        z: 0.46,
        speed: 0.62,
        w: 0.54,
        h: 0.21,
        texW: 1080,
        texH: 420,
        draw: drawToolsMask
      });

      // --- Background High-Contrast Solid Shapes (z = -0.56) ---
      // Parallax-matched research speed keeps notes cleanly below research across 100% of scroll!
      addBackgroundSolid({
        id: 'research',
        order: 1,
        x: 0.58,
        yBase: 0.78,
        z: -0.56,
        speed: 0.95,
        w: 0.50,
        h: 0.42,
        texW: 1000,
        texH: 840,
        draw: drawResearchSolid
      });

      addBackgroundSolid({
        id: 'music',
        order: 2,
        x: -1.00,
        yBase: -0.16,
        z: -0.56,
        speed: 0.66,
        w: 0.32,
        h: 0.32,
        texW: 800,
        texH: 800,
        draw: drawMusicSolid
      });

      // Subtle crisp floor datum tick line segments strictly beneath each column
      var tickGeo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(-0.34, 0.002, 0.44), new THREE.Vector3(-0.34, 0.002, 0.48),
        new THREE.Vector3( 0.44, 0.002, 0.44), new THREE.Vector3( 0.44, 0.002, 0.48),
        new THREE.Vector3(-0.26, 0.002, 0.44), new THREE.Vector3(-0.26, 0.002, 0.48),
        new THREE.Vector3( 0.58, 0.002, -0.58), new THREE.Vector3( 0.58, 0.002, -0.54),
        new THREE.Vector3(-1.00, 0.002, -0.58), new THREE.Vector3(-1.00, 0.002, -0.54)
      ]);
      scene.add(new THREE.LineSegments(tickGeo, new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85 })));

      // -----------------------------------------------------------------------
      // 8. Responsive Camera & Mobile Layout (Zero Clipping at 390×844)
      // -----------------------------------------------------------------------

      var layoutScale = { fgScale: 1, fgX: 1, bgScale: 1, bgX: 1, isNarrow: false, fgHalfW: 2, bgHalfW: 2 };

      function updateResponsiveLayout() {
        var vw = Math.max(1, window.innerWidth);
        var vh = Math.max(1, window.innerHeight);
        var aspect = vw / vh;
        var isNarrow = aspect < 0.85;

        dpr = Math.min(window.devicePixelRatio || 1, 2);
        renderer.setPixelRatio(dpr);
        renderer.setSize(vw, vh, false);

        rtWidth = Math.max(1, Math.floor(vw * dpr));
        rtHeight = Math.max(1, Math.floor(vh * dpr));
        bgRT.setSize(rtWidth, rtHeight);

        camera.aspect = aspect;
        if (isNarrow) {
          camera.fov = 38;
          camera.position.set(0, 0.68, 3.12);
          camera.lookAt(0, 0.44, -0.04);
        } else {
          camera.fov = 34;
          camera.position.set(0, 0.65, 2.38);
          camera.lookAt(0, 0.46, -0.04);
        }
        camera.updateProjectionMatrix();

        // Compute visible horizontal half-widths at z = +0.46 and z = -0.56
        var halfTan = Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5));
        var dFg = camera.position.z - 0.46;
        var dBg = camera.position.z - (-0.56);
        var fgHalfW = dFg * halfTan * aspect;
        var bgHalfW = dBg * halfTan * aspect;

        layoutScale.isNarrow = isNarrow;
        layoutScale.fgHalfW = fgHalfW;
        layoutScale.bgHalfW = bgHalfW;

        if (isNarrow) {
          var sFg = Math.min(1.0, (fgHalfW * 0.90) / 0.56);
          var xFg = Math.min(1.0, Math.max(0.32, (fgHalfW - 0.30 * sFg - 0.025) / 0.44));
          layoutScale.fgScale = IR.clamp(sFg, 0.54, 1.0);
          layoutScale.fgX = IR.clamp(xFg, 0.32, 1.0);

          var sBg = Math.min(1.0, (bgHalfW * 0.88) / 0.56);
          var xBg = Math.min(1.0, Math.max(0.38, (bgHalfW - 0.25 * sBg - 0.025) / 0.58));
          layoutScale.bgScale = IR.clamp(sBg, 0.56, 1.0);
          layoutScale.bgX = IR.clamp(xBg, 0.38, 1.0);
        } else {
          layoutScale.fgScale = 1.0;
          layoutScale.fgX = 1.0;
          layoutScale.bgScale = 1.0;
          layoutScale.bgX = 1.0;
        }

        for (var i = 0; i < fgEntries.length; i++) {
          fgEntries[i].mat.uniforms.uResolution.value.set(rtWidth, rtHeight);
        }
        applyEntryTransforms();
      }

      function applyEntryTransforms() {
        var sc = state.scrollCur;
        for (var i = 0; i < entries.length; i++) {
          var e = entries[i];
          var yShift = sc * e.speed;
          if (e.layer === 'front') {
            var sF = layoutScale.fgScale;
            var cxF = e.xBase * layoutScale.fgX;
            if (layoutScale.isNarrow && e.id === 'travel') {
              cxF = Math.max(-layoutScale.fgHalfW + e.w * sF * 0.5 + 0.02, cxF);
            }
            e.mesh.scale.set(sF, sF, 1);
            e.mesh.position.set(cxF, e.yBase + yShift, e.zBase);
          } else {
            var sB = layoutScale.bgScale;
            var cxB = e.xBase * layoutScale.bgX;
            if (layoutScale.isNarrow) {
              var hwB = e.w * sB * 0.5;
              if (e.id === 'music') {
                cxB = Math.max(-layoutScale.bgHalfW + hwB + 0.02, cxB);
              } else if (e.id === 'research') {
                cxB = Math.min(layoutScale.bgHalfW - hwB - 0.02, cxB);
              }
            }
            e.mesh.scale.set(sB, sB, 1);
            e.mesh.position.set(cxB, e.yBase + yShift, e.zBase);
          }
        }
      }

      // -----------------------------------------------------------------------
      // 9. Pointer, Scroll, Touch-Drag & 3D Raycaster Interaction
      // -----------------------------------------------------------------------

      var raycaster = new THREE.Raycaster();
      var pointerNDC = new THREE.Vector2(0, 0);
      var trackPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -0.02);
      var hitPoint = new THREE.Vector3();
      var goalLocal = { x: -0.22, y: 0.72, z: 0.14 };

      function isOverlayTarget(target) {
        if (!target || !target.closest) return false;
        return Boolean(target.closest('[data-ui-overlay="true"]'));
      }

      function updatePointerNDC(clientX, clientY) {
        pointerNDC.x = (clientX / Math.max(1, window.innerWidth)) * 2 - 1;
        pointerNDC.y = -(clientY / Math.max(1, window.innerHeight)) * 2 + 1;
      }

      function hitTestEntries() {
        raycaster.setFromCamera(pointerNDC, camera);
        var hits = raycaster.intersectObjects(allHitMeshes, false);
        for (var i = 0; i < hits.length; i++) {
          var h = hits[i];
          if (h.point.y < 0.001) continue;
          var id = h.object.userData.entryId;
          var rec = findRecordById(id);
          if (!rec) continue;
          // Exact circular hit test for Notes circle
          if (rec.shapeType === 1 && h.uv) {
            var dx = h.uv.x - 0.5;
            var dy = h.uv.y - 0.5;
            if (dx * dx + dy * dy > 0.494 * 0.494) continue;
          }
          return rec;
        }
        return null;
      }

      function findRecordById(id) {
        for (var i = 0; i < entries.length; i++) {
          if (entries[i].id === id) return entries[i];
        }
        return null;
      }

      function activateEntry(rec) {
        if (!rec) return;
        if (rec.id === 'travel') {
          window.open('https://map.hzsun.top', '_blank', 'noopener,noreferrer');
        } else if (modal) {
          modal.openCardPreview(rec.site);
        }
      }

      function onPointerMove(ev) {
        if (modal && modal.isOpen()) return;
        if (isOverlayTarget(ev.target)) {
          state.hoveredId = null;
          canvas.style.cursor = 'default';
          return;
        }
        updatePointerNDC(ev.clientX, ev.clientY);
        state.pointerActive = true;
        state.lastPointerTime = performance.now();
        if (state.motionMode !== 'auto') {
          var hit = hitTestEntries();
          state.hoveredId = hit ? hit.id : null;
          canvas.style.cursor = hit ? 'pointer' : 'default';
        }
      }

      function onWheel(ev) {
        if (modal && modal.isOpen()) return;
        ev.preventDefault();
        var delta = ev.deltaY * (ev.deltaMode === 1 ? 26 : 1);
        state.scrollTarget = IR.clamp(state.scrollTarget + delta * 0.00145, 0, 1);
      }

      var touchStartY = 0;
      var touchStartX = 0;
      var touchMoved = false;
      var touchScrollStart = 0;

      function onPointerDown(ev) {
        if (modal && modal.isOpen()) return;
        if (isOverlayTarget(ev.target)) return;
        updatePointerNDC(ev.clientX, ev.clientY);
        state.pointerActive = true;
        state.lastPointerTime = performance.now();
        touchStartX = ev.clientX;
        touchStartY = ev.clientY;
        touchMoved = false;
        touchScrollStart = state.scrollTarget;
      }

      function onPointerDrag(ev) {
        if (ev.pointerType === 'touch' && !touchMoved) {
          var dist = Math.hypot(ev.clientX - touchStartX, ev.clientY - touchStartY);
          if (dist > 8) touchMoved = true;
        }
        if (ev.pointerType === 'touch' && touchMoved && !(modal && modal.isOpen())) {
          var dy = touchStartY - ev.clientY;
          state.scrollTarget = IR.clamp(touchScrollStart + dy * 0.0028, 0, 1);
        }
      }

      function onPointerUp(ev) {
        if (modal && modal.isOpen()) return;
        if (isOverlayTarget(ev.target)) return;
        if (touchMoved) {
          touchMoved = false;
          return;
        }
        var dClick = Math.hypot(ev.clientX - touchStartX, ev.clientY - touchStartY);
        if (dClick > 10) return;
        updatePointerNDC(ev.clientX, ev.clientY);
        var hit = hitTestEntries();
        if (hit) activateEntry(hit);
      }

      function onPointerLeave() {
        state.hoveredId = null;
        canvas.style.cursor = 'default';
      }

      window.addEventListener('keydown', function (e) {
        if (!e || e.ctrlKey || e.metaKey || e.altKey) return;
        if (modal && modal.isOpen()) return;
        var tgt = e.target;
        if (tgt && (tgt.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/i.test(tgt.tagName))) return;
        if (e.key === 'r' || e.key === 'R') {
          e.preventDefault();
          setRobotVisible(!state.robotVisible);
        }
      });

      window.addEventListener('resize', updateResponsiveLayout);
      window.addEventListener('pointermove', onPointerMove, { passive: true });
      window.addEventListener('pointermove', onPointerDrag, { passive: true });
      window.addEventListener('pointerdown', onPointerDown, { passive: true });
      window.addEventListener('pointerup', onPointerUp, { passive: true });
      window.addEventListener('pointerleave', onPointerLeave, { passive: true });
      window.addEventListener('wheel', onWheel, { passive: false });

      // Wire .sr-only accessible entry buttons
      var srBtns = document.querySelectorAll('[data-sr-entry]');
      for (var si = 0; si < srBtns.length; si++) {
        srBtns[si].addEventListener('click', function () {
          var id = this.getAttribute('data-sr-entry');
          var rec = findRecordById(id);
          if (rec) activateEntry(rec);
        });
      }

      // -----------------------------------------------------------------------
      // 10. Obstacle Clearance & Two-Pass Exact Render Loop
      // -----------------------------------------------------------------------

      function buildClearancePlanes() {
        var planes = [];
        for (var i = 0; i < entries.length; i++) {
          var e = entries[i];
          var curY = e.mesh.position.y;
          var curS = e.layer === 'front' ? layoutScale.fgScale : layoutScale.bgScale;
          if (curY + e.h * curS * 0.5 < 0.01) continue;
          planes.push({
            x: e.mesh.position.x,
            y: curY,
            z: e.zBase,
            w: e.w * curS,
            h: e.h * curS,
            side: e.layer,
            halfThickness: 0.004,
            margin: e.layer === 'front' ? 0.032 : 0.028,
            needleMargin: e.layer === 'front' ? 0.024 : 0.022,
            pad: 1.04
          });
        }
        return planes;
      }

      var clockLast = performance.now();
      var elapsed = 0;
      var lastEmittedScroll = -1;
      var smoothGoal = { x: goalLocal.x, y: goalLocal.y, z: goalLocal.z };

      function clampCurvLocal(ux, uz, maxK) {
        var k = Math.hypot(ux, uz);
        if (k > maxK && k > 0) {
          var sc = maxK / k;
          return [ux * sc, uz * sc];
        }
        return [ux, uz];
      }

      function stepCrispMotion(mState, dt, target3D) {
        var clampedDt = IR.clamp(dt, 0.001, 0.05);
        mState.t += clampedDt;
        if (target3D) {
          var sol = IR.solveSpatialIK(target3D.x, target3D.y, target3D.z, mState.targetU);
          mState.targetU[0] = sol.u1x;
          mState.targetU[1] = sol.u1z;
          mState.targetU[2] = sol.u2x;
          mState.targetU[3] = sol.u2z;
          mState.targetXYZ = sol.tip;
          mState.lastIKError = sol.error;
        }
        var subSteps = clampedDt > 0.016 ? 3 : 2;
        var h = clampedDt / subSteps;
        var w1 = 12.5, z1 = 0.86;
        var w2 = 10.6, z2 = 0.82;
        var w1sq = w1 * w1, d1 = 2 * z1 * w1;
        var w2sq = w2 * w2, d2 = 2 * z2 * w2;
        for (var s = 0; s < subSteps; s++) {
          var a0 = w1sq * (mState.targetU[0] - mState.u[0]) - d1 * mState.v[0];
          var a1 = w1sq * (mState.targetU[1] - mState.u[1]) - d1 * mState.v[1];
          mState.v[0] += a0 * h;
          mState.v[1] += a1 * h;
          mState.u[0] += mState.v[0] * h;
          mState.u[1] += mState.v[1] * h;

          var a2 = w2sq * (mState.targetU[2] - mState.u[2]) - d2 * mState.v[2];
          var a3 = w2sq * (mState.targetU[3] - mState.u[3]) - d2 * mState.v[3];
          mState.v[2] += a2 * h;
          mState.v[3] += a3 * h;
          mState.u[2] += mState.v[2] * h;
          mState.u[3] += mState.v[3] * h;

          var cl1 = clampCurvLocal(mState.u[0], mState.u[1], IR.MAX_K1);
          var cl2 = clampCurvLocal(mState.u[2], mState.u[3], IR.MAX_K2);
          mState.u[0] = cl1[0]; mState.u[1] = cl1[1];
          mState.u[2] = cl2[0]; mState.u[3] = cl2[1];
        }
      }

      function animate(now) {
        requestAnimationFrame(animate);
        var dt = IR.clamp((now - clockLast) * 0.001, 0.001, 0.05);
        clockLast = now;
        elapsed += dt;

        // Snappy ~180ms robot darkroom visibility toggle
        if (Math.abs(robotFade.target - robotFade.value) > 0.001) {
          var fadeStep = dt / robotFade.duration;
          if (robotFade.target > robotFade.value) {
            robotFade.value = Math.min(robotFade.target, robotFade.value + fadeStep);
          } else {
            robotFade.value = Math.max(robotFade.target, robotFade.value - fadeStep);
          }
          applyRobotFade(robotFade.value);
        }

        // Smooth inertial scroll
        var prevScroll = state.scrollCur;
        state.scrollCur += (state.scrollTarget - state.scrollCur) * Math.min(1, dt * 8.5);
        if (Math.abs(state.scrollTarget - state.scrollCur) < 0.0005) {
          state.scrollCur = state.scrollTarget;
        }
        if (Math.abs(state.scrollCur - prevScroll) > 0.0001) {
          applyEntryTransforms();
        }
        if (Math.abs(state.scrollCur - lastEmittedScroll) > 0.04) {
          lastEmittedScroll = state.scrollCur;
        }

        // Update hover visuals
        for (var i = 0; i < entries.length; i++) {
          var e = entries[i];
          var targetH = (state.hoveredId === e.id) ? 1.0 : 0.0;
          e.hoverVal += (targetH - e.hoverVal) * Math.min(1, dt * 14.0);
          if (e.layer === 'front') {
            e.mat.uniforms.uHover.value = e.hoverVal;
            e.mat.uniforms.uTime.value = elapsed;
          } else if (e.borderMat) {
            e.borderMat.opacity = e.hoverVal * 0.92;
          }
        }

        // Robot target: raycast cursor OR hypnotic sweeping figure-8 cutting across Travel & Notes
        var useAuto = state.motionMode === 'auto' || !state.pointerActive || (now - state.lastPointerTime > 4500);
        if (useAuto) {
          var ax = Math.sin(elapsed * 0.62) * 0.44 + Math.sin(elapsed * 1.13) * 0.06;
          var ay = 0.62 + Math.sin(elapsed * 0.88 + 0.5) * 0.22;
          var az = Math.cos(elapsed * 0.48) * 0.34 + 0.04;
          goalLocal.x = ax;
          goalLocal.y = IR.clamp(ay, 0.24, 0.92);
          goalLocal.z = IR.clamp(az, -0.44, 0.39);
        } else {
          raycaster.setFromCamera(pointerNDC, camera);
          if (raycaster.ray.intersectPlane(trackPlane, hitPoint)) {
            goalLocal.x = IR.clamp(hitPoint.x * 1.06, -0.62, 0.62);
            goalLocal.y = IR.clamp(hitPoint.y, 0.16, 0.94);
            // Rich depth modulation: forward toward Boolean glass in upper/center, deep back toward monoliths on flanks
            var edgeBias = Math.abs(pointerNDC.x) * 0.55;
            var yBias = IR.clamp((0.25 - pointerNDC.y) * 0.38, -0.30, 0.30);
            goalLocal.z = IR.clamp(0.32 - edgeBias * 0.82 - yBias * 0.52, -0.46, 0.40);
          }
        }

        // Snappy pointer IK smoothing (tauXY = 0.055, tauZ = 0.10) + crisp 2nd-order spring
        var alphaXY = 1 - Math.exp(-dt / 0.055);
        var alphaZ = 1 - Math.exp(-dt / 0.10);
        smoothGoal.x += (goalLocal.x - smoothGoal.x) * alphaXY;
        smoothGoal.y += (goalLocal.y - smoothGoal.y) * alphaXY;
        smoothGoal.z += (goalLocal.z - smoothGoal.z) * alphaZ;

        // Solve IK and strictly enforce clearance behind foreground Boolean planes & ahead of rear monoliths
        var solProbe = IR.solveSpatialIK(smoothGoal.x, smoothGoal.y, smoothGoal.z, motion.targetU);
        var safeGoal = IR.enforcePlaneClearance(solProbe, smoothGoal, buildClearancePlanes());
        stepCrispMotion(motion, dt, safeGoal);
        robot.update(motion.u[0], motion.u[1], motion.u[2], motion.u[3], elapsed);

        // PASS 1: Hide foreground Boolean planes, render pure void + grid + rear monoliths + real robot -> bgRT
        fgGroup.visible = false;
        var prevBg = scene.background;
        scene.background = null;
        renderer.shadowMap.autoUpdate = true;
        renderer.setRenderTarget(bgRT);
        renderer.setClearColor(0x000000, 0.0);
        renderer.clear(true, true, true);
        renderer.render(scene, camera);

        // PASS 2: Restore foreground Boolean planes and render crisp exact negative film inversion -> screen
        fgGroup.visible = true;
        scene.background = prevBg;
        renderer.shadowMap.autoUpdate = false;
        renderer.setRenderTarget(null);
        renderer.setClearColor(0x000000, 1.0);
        renderer.render(scene, camera);
        renderer.shadowMap.autoUpdate = true;
      }

      // Initialize responsive sizing & emit initial state
      updateResponsiveLayout();
      applyEntryTransforms();
      emitCurrentState();

      requestAnimationFrame(animate);
    })();
