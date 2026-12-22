(function () {
      'use strict';

      var IR = window.IndustrialRobot;
      if (!window.THREE || !IR) {
        var failEl = document.getElementById('noWebgl');
        if (failEl) failEl.style.display = 'flex';
        return;
      }

      var THREE = window.THREE;
      var EDITION_ID = '05-spatial-typography';
      var FONT_LATIN = '"Helvetica Neue", Arial, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';
      var FONT_CN = '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Arial, sans-serif';
      var FONT_MONO = 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace';

      // -----------------------------------------------------------------------
      // 1. State & Query Initialization
      // -----------------------------------------------------------------------
      var query = IR.parseQueryParams();
      var state = {
        edition: EDITION_ID,
        preset: (query.preset && IR.PRESETS[query.preset]) ? query.preset : 'horology-brass',
        themeMode: query.theme === 'light' ? 'light' : 'dark',
        trackingMode: query.mode === 'auto' ? 'auto' : 'mouse',
        robotVisible: query.robot !== '0' && query.robot !== 'false',
        scrollTarget: 0,
        scrollCurrent: 0,
        introT: 0,
        hoveredId: null
      };

      try {
        var savedTrack = window.localStorage.getItem(IR.STORAGE_MODE_KEY);
        if (!query.mode && (savedTrack === 'auto' || savedTrack === 'mouse')) {
          state.trackingMode = savedTrack;
        }
      } catch (_) {}

      document.documentElement.setAttribute('data-theme', state.themeMode);

      // -----------------------------------------------------------------------
      // 2. Renderer, Scene, Clipping Plane & Camera
      // -----------------------------------------------------------------------
      var canvas = document.getElementById('stage');
      var renderer;
      try {
        renderer = new THREE.WebGLRenderer({
          canvas: canvas,
          antialias: true,
          alpha: false,
          powerPreference: 'high-performance'
        });
      } catch (_) {
        var nw = document.getElementById('noWebgl');
        if (nw) nw.style.display = 'flex';
        return;
      }

      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(window.innerWidth, window.innerHeight, false);
      renderer.outputEncoding = THREE.sRGBEncoding;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.05;
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.localClippingEnabled = true;
      renderer.setClearColor(state.themeMode === 'dark' ? 0x000000 : 0xFFFFFF, 1.0);

      var scene = new THREE.Scene();
      // Deliberately NO fog, NO glow, NO box frames.

      // Horizontal baseline clipping plane: keeps y >= 0.001 so words rise cleanly out of desktop rules
      var clipPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.001);

      var camera = new THREE.PerspectiveCamera(34, window.innerWidth / window.innerHeight, 0.05, 40);
      var camBasePos = { x: 0, y: 0.58, z: 2.36 };
      var camBaseTgt = { x: 0, y: 0.44, z: -0.04 };
      var isMobileLayout = false;

      function applyCameraLayout() {
        var w = Math.max(1, window.innerWidth);
        var h = Math.max(1, window.innerHeight);
        var aspect = w / h;
        isMobileLayout = aspect < 0.85;
        camera.aspect = aspect;
        if (isMobileLayout) {
          camera.fov = 38;
          camBasePos.x = 0;
          camBasePos.y = 0.62;
          camBasePos.z = 3.12;
          camBaseTgt.x = 0;
          camBaseTgt.y = 0.44;
          camBaseTgt.z = -0.04;
        } else {
          camera.fov = 34;
          camBasePos.x = 0;
          camBasePos.y = 0.58;
          camBasePos.z = 2.36;
          camBaseTgt.x = 0;
          camBaseTgt.y = 0.44;
          camBaseTgt.z = -0.04;
        }
        camera.updateProjectionMatrix();
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        renderer.setSize(w, h, false);
      }

      // -----------------------------------------------------------------------
      // 3. Minimal Localized Pure-#000000 Perspective Grid & Baseline Rules
      // -----------------------------------------------------------------------
      var FRONT_Z = 0.46;
      var REAR_Z = -0.56;

      var gridUniforms = {
        uLineColor: { value: new THREE.Color(state.themeMode === 'dark' ? 0xFFFFFF : 0x000000) }
      };

      var gridGeo = new THREE.PlaneGeometry(2.5, 2.07, 1, 1);
      gridGeo.rotateX(-Math.PI * 0.5);
      var gridMat = new THREE.ShaderMaterial({
        uniforms: gridUniforms,
        extensions: { derivatives: true },
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        vertexShader: [
          'varying vec3 vLocalPos;',
          'void main() {',
          '  vLocalPos = position;',
          '  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);',
          '}'
        ].join('\n'),
        fragmentShader: [
          'uniform vec3 uLineColor;',
          'varying vec3 vLocalPos;',
          'void main() {',
          '  vec2 coord = vLocalPos.xz;',
          '  vec2 fwMinor = max(fwidth(coord / 0.125), vec2(1e-5));',
          '  vec2 gMinor = abs(fract(coord / 0.125 - 0.5) - 0.5) / fwMinor;',
          '  float lineMinor = 1.0 - min(min(gMinor.x, gMinor.y), 1.0);',
          '',
          '  vec2 fwMajor = max(fwidth(coord / 0.50), vec2(1e-5));',
          '  vec2 gMajor = abs(fract(coord / 0.50 - 0.5) - 0.5) / fwMajor;',
          '  float lineMajor = 1.0 - min(min(gMajor.x, gMajor.y), 1.0);',
          '',
          '  float fadeX = smoothstep(0.0, 0.24, 1.25 - abs(vLocalPos.x));',
          '  float fadeZFront = smoothstep(0.0, 0.18, 1.035 - vLocalPos.z);',
          '  float fadeZBack = smoothstep(0.0, 0.34, vLocalPos.z + 1.035);',
          '  float mask = fadeX * fadeZFront * fadeZBack;',
          '',
          '  float alpha = clamp((lineMajor * 0.21 + lineMinor * 0.08) * mask, 0.0, 1.0);',
          '  if (alpha < 0.004) discard;',
          '  gl_FragColor = vec4(uLineColor, alpha);',
          '}'
        ].join('\n')
      });

      var gridMesh = new THREE.Mesh(gridGeo, gridMat);
      // Local z in [-1.035, +1.035] shifted by -0.315 => world z in [-1.35, +0.72]
      gridMesh.position.set(0, 0.0, -0.315);
      gridMesh.renderOrder = 1;
      scene.add(gridMesh);

      var frontRuleMat = new THREE.LineBasicMaterial({
        color: 0xFFFFFF,
        transparent: true,
        opacity: 0.78,
        toneMapped: false
      });
      var rearRuleMat = new THREE.LineBasicMaterial({
        color: 0xFFFFFF,
        transparent: true,
        opacity: 0.42,
        toneMapped: false
      });
      var datumMat = new THREE.LineBasicMaterial({
        color: 0xFFFFFF,
        transparent: true,
        opacity: 0.52,
        toneMapped: false
      });

      function makeLine(points, material, renderOrder) {
        var geo = new THREE.BufferGeometry().setFromPoints(points);
        var line = new THREE.Line(geo, material);
        line.renderOrder = renderOrder || 2;
        return line;
      }

      // Front (z = +0.46) and Rear (z = -0.56) 1px baseline rules
      var frontRule = makeLine([
        new THREE.Vector3(-1.24, 0.0016, FRONT_Z),
        new THREE.Vector3(1.24, 0.0016, FRONT_Z)
      ], frontRuleMat, 2);
      scene.add(frontRule);

      var rearRule = makeLine([
        new THREE.Vector3(-1.24, 0.0016, REAR_Z),
        new THREE.Vector3(1.24, 0.0016, REAR_Z)
      ], rearRuleMat, 2);
      scene.add(rearRule);

      // Minimal 1px white cross-axis datum mark centered beneath the fixed robot base (0,0,0)
      var datumGroup = new THREE.Group();
      datumGroup.renderOrder = 2;
      datumGroup.add(makeLine([
        new THREE.Vector3(-0.22, 0.0014, 0),
        new THREE.Vector3(0.22, 0.0014, 0)
      ], datumMat, 2));
      datumGroup.add(makeLine([
        new THREE.Vector3(0, 0.0014, -0.22),
        new THREE.Vector3(0, 0.0014, 0.22)
      ], datumMat, 2));
      var ringPts = [];
      for (var ri = 0; ri <= 64; ri++) {
        var ang = (ri / 64) * Math.PI * 2;
        ringPts.push(new THREE.Vector3(Math.cos(ang) * 0.112, 0.0014, Math.sin(ang) * 0.112));
      }
      datumGroup.add(makeLine(ringPts, datumMat, 2));
      scene.add(datumGroup);

      // -----------------------------------------------------------------------
      // 4. Hyper-Real Industrial Continuum Robot (Default: Horology Brass)
      // -----------------------------------------------------------------------
      var envRT = IR.createIndustrialEnv(THREE, renderer, state.themeMode);
      scene.environment = envRT.texture;
      var lightRig = IR.createRobotLightRig(THREE, scene, state.themeMode);

      var robot = IR.buildRobotAssembly(THREE, state.preset, state.themeMode);
      robot.root.position.set(0, 0, 0);
      robot.root.visible = state.robotVisible;
      scene.add(robot.root);

      var motion = IR.createSpatialMotionState([0.06, 0.08, -0.16, 0.10]);

      // -----------------------------------------------------------------------
      // 5. Pure Geometric Vector Symbols & High-DPI Frameless Typography Canvas
      // -----------------------------------------------------------------------
      function drawVectorGlyph(ctx, id, cx, cy, r, fgColor, alpha) {
        ctx.save();
        ctx.strokeStyle = fgColor;
        ctx.fillStyle = fgColor;
        ctx.globalAlpha = alpha;
        ctx.lineWidth = 2.6;
        ctx.lineCap = 'square';
        ctx.lineJoin = 'miter';

        if (id === 'travel') {
          // 1px circle-with-diagonal-arrow vector mark
          ctx.beginPath();
          ctx.arc(cx, cy, r * 0.78, 0, Math.PI * 2);
          ctx.stroke();

          ctx.beginPath();
          ctx.moveTo(cx - r * 1.18, cy);
          ctx.lineTo(cx - r * 0.78, cy);
          ctx.moveTo(cx + r * 0.78, cy);
          ctx.lineTo(cx + r * 1.18, cy);
          ctx.moveTo(cx, cy - r * 1.18);
          ctx.lineTo(cx, cy - r * 0.78);
          ctx.moveTo(cx, cy + r * 0.78);
          ctx.lineTo(cx, cy + r * 1.18);
          ctx.stroke();

          ctx.lineWidth = 3.2;
          ctx.beginPath();
          ctx.moveTo(cx - r * 0.32, cy + r * 0.32);
          ctx.lineTo(cx + r * 0.34, cy - r * 0.34);
          ctx.stroke();

          ctx.beginPath();
          ctx.moveTo(cx + r * 0.04, cy - r * 0.34);
          ctx.lineTo(cx + r * 0.34, cy - r * 0.34);
          ctx.lineTo(cx + r * 0.34, cy - r * 0.04);
          ctx.stroke();
        } else if (id === 'notes') {
          // 1px geometric split-line / vertical rule vector mark
          ctx.beginPath();
          ctx.moveTo(cx, cy - r * 1.05);
          ctx.lineTo(cx, cy + r * 1.05);
          ctx.stroke();

          ctx.beginPath();
          ctx.moveTo(cx - r * 0.95, cy - r * 0.42);
          ctx.lineTo(cx - r * 0.18, cy - r * 0.42);
          ctx.moveTo(cx + r * 0.18, cy);
          ctx.lineTo(cx + r * 0.95, cy);
          ctx.moveTo(cx - r * 0.72, cy + r * 0.42);
          ctx.lineTo(cx + r * 0.42, cy + r * 0.42);
          ctx.stroke();

          ctx.beginPath();
          ctx.arc(cx, cy, r * 0.12, 0, Math.PI * 2);
          ctx.fill();
        } else if (id === 'tools') {
          // 1px geometric square-grid cross mark
          var s = r * 0.84;
          ctx.strokeRect(cx - s, cy - s, s * 2, s * 2);
          ctx.beginPath();
          ctx.moveTo(cx - s * 1.28, cy);
          ctx.lineTo(cx + s * 1.28, cy);
          ctx.moveTo(cx, cy - s * 1.28);
          ctx.lineTo(cx, cy + s * 1.28);
          ctx.stroke();

          ctx.lineWidth = 2.0;
          ctx.beginPath();
          ctx.moveTo(cx - s * 0.45, cy - s * 0.45);
          ctx.lineTo(cx + s * 0.45, cy + s * 0.45);
          ctx.stroke();
        } else if (id === 'research') {
          // 1px geometric double-arc continuum curvature glyph
          ctx.lineWidth = 2.8;
          ctx.beginPath();
          ctx.arc(cx + r * 0.55, cy + r * 0.65, r * 1.35, Math.PI * 1.02, Math.PI * 1.56);
          ctx.stroke();

          ctx.beginPath();
          ctx.arc(cx - r * 0.58, cy - r * 0.25, r * 1.15, Math.PI * 0.08, Math.PI * 0.62);
          ctx.stroke();

          // Tangent construction cross
          ctx.lineWidth = 2.2;
          ctx.beginPath();
          ctx.arc(cx - r * 0.08, cy + r * 0.02, r * 0.18, 0, Math.PI * 2);
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(cx - r * 1.05, cy + r * 0.85);
          ctx.lineTo(cx + r * 1.05, cy + r * 0.85);
          ctx.stroke();
        } else if (id === 'music') {
          // 1px pure parallel wave-line glyph
          ctx.lineWidth = 2.6;
          for (var w = 0; w < 3; w++) {
            var yOff = (w - 1) * r * 0.44;
            var amp = r * (0.28 + w * 0.05);
            var phase = w * 0.68;
            ctx.beginPath();
            for (var px = -40; px <= 40; px++) {
              var t = px / 40;
              var gx = cx + t * r * 1.35;
              var gy = cy + yOff + Math.sin(t * Math.PI * 2.0 + phase) * amp;
              if (px === -40) ctx.moveTo(gx, gy);
              else ctx.lineTo(gx, gy);
            }
            ctx.stroke();
          }
        }
        ctx.restore();
      }

      function drawTrackedText(ctx, text, x, y, tracking, mode) {
        ctx.save();
        var chars = String(text).split('');
        if (chars.length === 0) {
          ctx.restore();
          return 0;
        }
        var total = 0;
        var widths = new Array(chars.length);
        for (var i = 0; i < chars.length; i++) {
          widths[i] = ctx.measureText(chars[i]).width;
          total += widths[i] + (i < chars.length - 1 ? tracking : 0);
        }
        var align = ctx.textAlign;
        var curX = x;
        if (align === 'center') curX = x - total * 0.5;
        else if (align === 'right' || align === 'end') curX = x - total;
        ctx.textAlign = 'left';

        for (var j = 0; j < chars.length; j++) {
          if (mode === 'stroke') ctx.strokeText(chars[j], curX, y);
          else ctx.fillText(chars[j], curX, y);
          curX += widths[j] + tracking;
        }
        ctx.restore();
        return total;
      }

      function renderSculptureCanvas(entry, themeMode) {
        var isDark = themeMode === 'dark';
        var fg = isDark ? '#FFFFFF' : '#000000';
        var W = 1400;
        var H = entry.canvasH;
        var c = document.createElement('canvas');
        c.width = W;
        c.height = H;
        var ctx = c.getContext('2d');
        ctx.clearRect(0, 0, W, H);

        if (entry.id === 'travel') {
          // Monumental bold tight-tracked grotesque TRAVEL + 旅行地图 + flush-left [ 登录使用 ↗ ]
          drawVectorGlyph(ctx, 'travel', 68, 78, 38, fg, 0.96);

          // Top hairline rule
          ctx.save();
          ctx.strokeStyle = fg;
          ctx.globalAlpha = 0.28;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(132, 78);
          ctx.lineTo(W - 24, 78);
          ctx.stroke();
          ctx.restore();

          // Giant tight-tracked display word
          ctx.save();
          ctx.fillStyle = fg;
          ctx.font = '800 264px ' + FONT_LATIN;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'alphabetic';
          drawTrackedText(ctx, 'TRAVEL', 16, 356, -10, 'fill');
          ctx.restore();

          // Flush-left bilingual descriptor & action stacked cleanly on the left edge
          ctx.save();
          ctx.fillStyle = fg;
          ctx.globalAlpha = 0.96;
          ctx.font = '500 58px ' + FONT_CN;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'alphabetic';
          ctx.fillText('旅行地图', 22, 462);
          ctx.restore();

          ctx.save();
          ctx.fillStyle = fg;
          ctx.globalAlpha = 0.92;
          ctx.font = '500 44px ' + FONT_MONO;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'alphabetic';
          ctx.fillText('[ 登录使用 ↗ ]', 22, 534);
          ctx.restore();

          // Crisp thin baseline rule
          ctx.save();
          ctx.strokeStyle = fg;
          ctx.globalAlpha = 0.36;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(22, 582);
          ctx.lineTo(W - 24, 582);
          ctx.stroke();
          ctx.restore();
        } else if (entry.id === 'notes') {
          // Monumental horizontal NOTES + 个人知识库 + 1px vertical geometric split mark
          ctx.save();
          ctx.strokeStyle = fg;
          ctx.globalAlpha = 0.94;
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.moveTo(32, 34);
          ctx.lineTo(32, 534);
          ctx.stroke();
          // Crisp geometric split tick marks along the vertical datum
          ctx.lineWidth = 2;
          ctx.globalAlpha = 0.62;
          ctx.beginPath();
          ctx.moveTo(18, 78);
          ctx.lineTo(46, 78);
          ctx.moveTo(18, 462);
          ctx.lineTo(46, 462);
          ctx.stroke();
          ctx.restore();

          drawVectorGlyph(ctx, 'notes', 102, 78, 36, fg, 0.96);

          // Top hairline rule
          ctx.save();
          ctx.strokeStyle = fg;
          ctx.globalAlpha = 0.28;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(160, 78);
          ctx.lineTo(W - 24, 78);
          ctx.stroke();
          ctx.restore();

          // Bold monumental horizontal wordmark matching TRAVEL & MUSIC authority
          ctx.save();
          ctx.fillStyle = fg;
          ctx.font = '800 278px ' + FONT_LATIN;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'alphabetic';
          drawTrackedText(ctx, 'NOTES', 66, 368, -10, 'fill');
          ctx.restore();

          // Crisp high-contrast bilingual descriptor
          ctx.save();
          ctx.fillStyle = fg;
          ctx.globalAlpha = 0.96;
          ctx.font = '500 58px ' + FONT_CN;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'alphabetic';
          ctx.fillText('个人知识库', 72, 482);
          ctx.restore();

          // Clean bottom datum line
          ctx.save();
          ctx.strokeStyle = fg;
          ctx.globalAlpha = 0.36;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(32, 534);
          ctx.lineTo(W - 24, 534);
          ctx.stroke();
          ctx.restore();
        } else if (entry.id === 'tools') {
          // Crisp bold horizontal TOOLS + 个人工具 + square-grid cross mark
          drawVectorGlyph(ctx, 'tools', 68, 78, 34, fg, 0.96);

          ctx.save();
          ctx.strokeStyle = fg;
          ctx.globalAlpha = 0.28;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(128, 78);
          ctx.lineTo(W - 24, 78);
          ctx.stroke();
          ctx.restore();

          ctx.save();
          ctx.fillStyle = fg;
          ctx.font = '700 248px ' + FONT_LATIN;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'alphabetic';
          drawTrackedText(ctx, 'TOOLS', 18, 356, 32, 'fill');
          ctx.restore();

          ctx.save();
          ctx.fillStyle = fg;
          ctx.globalAlpha = 0.94;
          ctx.font = '500 58px ' + FONT_CN;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'alphabetic';
          ctx.fillText('个人工具', 24, 482);
          ctx.restore();

          ctx.save();
          ctx.strokeStyle = fg;
          ctx.globalAlpha = 0.36;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(24, 534);
          ctx.lineTo(W - 24, 534);
          ctx.stroke();
          ctx.restore();
        } else if (entry.id === 'research') {
          // Rear layer: monumental outlined/solid RESEARCH + 连续体机器人研究 + double-arc glyph
          drawVectorGlyph(ctx, 'research', 78, 70, 38, fg, 0.78);

          ctx.save();
          ctx.strokeStyle = fg;
          ctx.globalAlpha = 0.28;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(148, 70);
          ctx.lineTo(W - 20, 70);
          ctx.stroke();
          ctx.restore();

          // Architectural hollow outlined + crisp subtle solid fill for instant legibility
          ctx.save();
          ctx.font = '800 226px ' + FONT_LATIN;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'alphabetic';
          ctx.strokeStyle = fg;
          ctx.globalAlpha = 0.86;
          ctx.lineWidth = 3.2;
          drawTrackedText(ctx, 'RESEARCH', 14, 324, 4, 'stroke');

          ctx.fillStyle = fg;
          ctx.globalAlpha = 0.24;
          drawTrackedText(ctx, 'RESEARCH', 14, 324, 4, 'fill');
          ctx.restore();

          ctx.save();
          ctx.fillStyle = fg;
          ctx.globalAlpha = 0.88;
          ctx.font = '500 54px ' + FONT_CN;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'alphabetic';
          ctx.fillText('连续体机器人研究', 20, 426);
          ctx.restore();

          ctx.save();
          ctx.strokeStyle = fg;
          ctx.globalAlpha = 0.28;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(20, 468);
          ctx.lineTo(W - 20, 468);
          ctx.stroke();
          ctx.restore();
        } else if (entry.id === 'music') {
          // Rear layer: monumental MUSIC + 音乐 + pure parallel wave-line glyph
          drawVectorGlyph(ctx, 'music', 88, 68, 36, fg, 0.80);

          ctx.save();
          ctx.strokeStyle = fg;
          ctx.globalAlpha = 0.28;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(160, 68);
          ctx.lineTo(W - 22, 68);
          ctx.stroke();
          ctx.restore();

          ctx.save();
          ctx.font = '800 264px ' + FONT_LATIN;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'alphabetic';
          ctx.fillStyle = fg;
          ctx.globalAlpha = 0.80;
          drawTrackedText(ctx, 'MUSIC', 16, 332, 26, 'fill');

          // Architectural 1px horizontal bisecting razor stroke
          ctx.strokeStyle = isDark ? '#000000' : '#FFFFFF';
          ctx.globalAlpha = 0.92;
          ctx.lineWidth = 5;
          ctx.beginPath();
          ctx.moveTo(10, 242);
          ctx.lineTo(W - 10, 242);
          ctx.stroke();
          ctx.restore();

          ctx.save();
          ctx.fillStyle = fg;
          ctx.globalAlpha = 0.86;
          ctx.font = '500 56px ' + FONT_CN;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'alphabetic';
          ctx.fillText('音乐', 22, 432);
          ctx.restore();

          ctx.save();
          ctx.strokeStyle = fg;
          ctx.globalAlpha = 0.28;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(22, 470);
          ctx.lineTo(W - 22, 470);
          ctx.stroke();
          ctx.restore();
        }

        return c;
      }

      // -----------------------------------------------------------------------
      // 6. Build the 5 Frameless Spatial Typographic Sculptures
      // -----------------------------------------------------------------------
      var siteMap = {};
      for (var si = 0; si < IR.SITE_ENTRIES.length; si++) {
        siteMap[IR.SITE_ENTRIES[si].id] = IR.SITE_ENTRIES[si];
      }

      var SCULPTURE_DEFS = [
        {
          id: 'travel',
          layer: 'front',
          z: FRONT_Z,
          w: 0.54,
          h: 0.240,
          canvasH: 622,
          baselineFrac: -0.4357,
          stemAnchorX: -0.470,
          desktop: { x: -0.52, y: 0.60, scale: 1.0 },
          mobile: { x: -0.18, y: 0.56, scale: 0.72 },
          scrollDy: 0.34,
          scrollDx: -0.040,
          stemOpacity: 0.22,
          introDelay: 0.0
        },
        {
          id: 'notes',
          layer: 'front',
          z: FRONT_Z,
          w: 0.50,
          h: 0.205,
          canvasH: 574,
          baselineFrac: -0.4303,
          stemAnchorX: -0.477,
          desktop: { x: 0.52, y: 0.26, scale: 1.0 },
          mobile: { x: 0.20, y: 0.24, scale: 0.72 },
          scrollDy: 0.40,
          scrollDx: 0.030,
          stemOpacity: 0.24,
          introDelay: 0.08
        },
        {
          id: 'tools',
          layer: 'front',
          z: FRONT_Z,
          w: 0.50,
          h: 0.205,
          canvasH: 574,
          baselineFrac: -0.4303,
          stemAnchorX: -0.483,
          desktop: { x: -0.44, y: -0.34, scale: 1.0 },
          mobile: { x: -0.16, y: -0.34, scale: 0.72 },
          scrollDy: 0.72,
          scrollDx: -0.020,
          stemOpacity: 0.24,
          introDelay: 0.14
        },
        {
          id: 'research',
          layer: 'rear',
          z: REAR_Z,
          w: 0.84,
          h: 0.300,
          canvasH: 500,
          baselineFrac: -0.4360,
          stemAnchorX: -0.485,
          desktop: { x: 0.62, y: 0.76, scale: 1.0 },
          mobile: { x: 0.20, y: 0.80, scale: 0.74 },
          scrollDy: 0.26,
          scrollDx: 0.040,
          stemOpacity: 0.16,
          introDelay: 0.18
        },
        {
          id: 'music',
          layer: 'rear',
          z: REAR_Z,
          w: 0.74,
          h: 0.265,
          canvasH: 501,
          baselineFrac: -0.4381,
          stemAnchorX: -0.484,
          desktop: { x: -0.62, y: -0.14, scale: 1.0 },
          mobile: { x: -0.22, y: -0.14, scale: 0.74 },
          scrollDy: 0.68,
          scrollDx: 0.020,
          stemOpacity: 0.16,
          introDelay: 0.24
        }
      ];

      var maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy ? renderer.capabilities.getMaxAnisotropy() : 4);
      var sculptures = [];
      var hitMeshes = [];
      var hitMat = new THREE.MeshBasicMaterial({
        transparent: true,
        opacity: 0,
        depthWrite: false,
        side: THREE.DoubleSide
      });

      function buildSculpture(def) {
        var entryData = siteMap[def.id] || { id: def.id };
        var texCanvas = renderSculptureCanvas(def, state.themeMode);
        var tex = new THREE.CanvasTexture(texCanvas);
        tex.encoding = THREE.sRGBEncoding;
        tex.anisotropy = maxAniso;
        tex.generateMipmaps = true;
        tex.minFilter = THREE.LinearMipmapLinearFilter;
        tex.magFilter = THREE.LinearFilter;
        tex.needsUpdate = true;

        var group = new THREE.Group();
        group.name = 'TypographySculpture_' + def.id;

        var mat = new THREE.MeshBasicMaterial({
          map: tex,
          transparent: true,
          opacity: 1.0,
          depthWrite: false,
          side: THREE.DoubleSide,
          clippingPlanes: [clipPlane],
          toneMapped: false
        });

        var planeMesh = new THREE.Mesh(new THREE.PlaneGeometry(def.w, def.h), mat);
        planeMesh.renderOrder = def.layer === 'front' ? 12 : 4;
        group.add(planeMesh);

        // Generous invisible raycast hit plane behind typography for effortless interaction
        var hitMesh = new THREE.Mesh(new THREE.PlaneGeometry(def.w * 1.08, def.h * 1.12), hitMat);
        hitMesh.position.z = -0.002;
        hitMesh.userData.sculptureId = def.id;
        group.add(hitMesh);
        hitMeshes.push(hitMesh);

        // Razor-sharp 1px baseline underline that draws horizontally on hover (scale.x: 0 -> 1)
        var underlineMat = new THREE.MeshBasicMaterial({
          color: state.themeMode === 'dark' ? 0xFFFFFF : 0x000000,
          transparent: true,
          opacity: 0.96,
          depthWrite: false,
          side: THREE.DoubleSide,
          clippingPlanes: [clipPlane],
          toneMapped: false
        });
        var underlineMesh = new THREE.Mesh(new THREE.PlaneGeometry(def.w * 0.96, 0.0026), underlineMat);
        underlineMesh.position.set(0, def.baselineFrac * def.h, 0.003);
        underlineMesh.scale.x = 0.0001;
        underlineMesh.visible = false;
        underlineMesh.renderOrder = def.layer === 'front' ? 14 : 6;
        group.add(underlineMesh);

        // Delicate 1px vertical plumb hairline anchoring each sculpture straight to y = 0 baseline rule
        var stemMat = new THREE.LineBasicMaterial({
          color: state.themeMode === 'dark' ? 0xFFFFFF : 0x000000,
          transparent: true,
          opacity: def.stemOpacity,
          toneMapped: false
        });
        var stemGeo = new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(0, 0.0016, def.z),
          new THREE.Vector3(0, 0.1, def.z)
        ]);
        var stemLine = new THREE.Line(stemGeo, stemMat);
        stemLine.renderOrder = def.layer === 'front' ? 10 : 3;
        scene.add(stemLine);

        // Subtle baseline tick right on the horizontal white baseline at sculpture X
        var tickGeo = new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(0, 0.0018, def.z - 0.018),
          new THREE.Vector3(0, 0.0018, def.z + 0.018)
        ]);
        var tickLine = new THREE.Line(tickGeo, stemMat);
        tickLine.renderOrder = 3;
        scene.add(tickLine);

        scene.add(group);

        return {
          def: def,
          entry: entryData,
          group: group,
          mesh: planeMesh,
          mat: mat,
          texture: tex,
          hitMesh: hitMesh,
          underlineMesh: underlineMesh,
          underlineMat: underlineMat,
          stemLine: stemLine,
          stemGeo: stemGeo,
          tickLine: tickLine,
          stemMat: stemMat,
          hoverT: 0,
          curX: def.desktop.x,
          curY: def.desktop.y,
          curZ: def.z,
          curScale: 1
        };
      }

      for (var bi = 0; bi < SCULPTURE_DEFS.length; bi++) {
        sculptures.push(buildSculpture(SCULPTURE_DEFS[bi]));
      }

      function getSculptureById(id) {
        for (var i = 0; i < sculptures.length; i++) {
          if (sculptures[i].def.id === id) return sculptures[i];
        }
        return null;
      }

      function refreshThemeColors() {
        var isDark = state.themeMode === 'dark';
        var lineHex = isDark ? 0xFFFFFF : 0x000000;
        document.documentElement.setAttribute('data-theme', state.themeMode);
        renderer.setClearColor(isDark ? 0x000000 : 0xFFFFFF, 1.0);
        gridUniforms.uLineColor.value.setHex(lineHex);
        frontRuleMat.color.setHex(lineHex);
        rearRuleMat.color.setHex(lineHex);
        datumMat.color.setHex(lineHex);

        // Rebuild studio environment & robot lighting for dark/light parity
        if (envRT && typeof envRT.dispose === 'function') envRT.dispose();
        envRT = IR.createIndustrialEnv(THREE, renderer, state.themeMode);
        scene.environment = envRT.texture;
        lightRig.setMode(state.themeMode);
        robot.applyPreset(state.preset, state.themeMode);

        for (var i = 0; i < sculptures.length; i++) {
          var sc = sculptures[i];
          var newCanvas = renderSculptureCanvas(sc.def, state.themeMode);
          sc.texture.image = newCanvas;
          sc.texture.needsUpdate = true;
          sc.underlineMat.color.setHex(lineHex);
          sc.stemMat.color.setHex(lineHex);
        }
      }

      // -----------------------------------------------------------------------
      // 7. Modals, Portal Bridge & Standard Controls
      // -----------------------------------------------------------------------
      var modal = IR.createModalController({ theme: state.themeMode });
      var controlsAPI = null;
      var bridgeAPI = null;

      function getPublicState() {
        return {
          edition: EDITION_ID,
          preset: state.preset,
          mode: state.themeMode,
          trackingMode: state.trackingMode,
          robotVisible: state.robotVisible,
          scrollProgress: Number(state.scrollCurrent.toFixed(3))
        };
      }

      function syncAllUI() {
        if (controlsAPI) {
          controlsAPI.syncUI({
            preset: state.preset,
            mode: state.themeMode,
            robotVisible: state.robotVisible
          });
        }
        var rBtn = document.querySelector('[data-toggle-robot]');
        if (rBtn) {
          rBtn.textContent = state.robotVisible ? '隐藏机械臂' : '显示机械臂';
        }
        if (bridgeAPI) bridgeAPI.emitState(getPublicState());
      }

      function setPreset(presetKey) {
        if (!IR.PRESETS[presetKey]) return;
        state.preset = presetKey;
        robot.applyPreset(presetKey, state.themeMode);
        syncAllUI();
      }

      function setThemeMode(mode) {
        if (mode !== 'dark' && mode !== 'light') return;
        if (state.themeMode === mode) {
          syncAllUI();
          return;
        }
        state.themeMode = mode;
        if (modal) modal.setTheme(mode);
        refreshThemeColors();
        syncAllUI();
      }

      function setTrackingMode(mode) {
        if (mode !== 'mouse' && mode !== 'auto') return;
        state.trackingMode = mode;
        try { window.localStorage.setItem(IR.STORAGE_MODE_KEY, mode); } catch (_) {}
        syncAllUI();
      }

      function setRobotVisible(visible) {
        state.robotVisible = Boolean(visible);
        robot.setVisible(state.robotVisible);
        syncAllUI();
      }

      function resetScroll() {
        state.scrollTarget = 0;
        syncAllUI();
      }

      function activateEntry(id) {
        var sc = getSculptureById(id);
        if (!sc) return;
        if (sc.entry.id === 'travel' && sc.entry.href) {
          window.open(sc.entry.href, '_blank', 'noopener,noreferrer');
          return;
        }
        if (modal) modal.openCardPreview(sc.entry);
      }

      bridgeAPI = IR.createPortalBridge({
        setPreset: setPreset,
        setMode: setThemeMode,
        setRobotVisible: setRobotVisible,
        resetScroll: resetScroll,
        requestState: getPublicState
      });

      // Also listen cleanly for tracking mode messages ('mouse' | 'auto')


      controlsAPI = IR.bindStandardControls({
        setPreset: setPreset,
        setMode: setThemeMode,
        toggleMode: function () { setThemeMode(state.themeMode === 'dark' ? 'light' : 'dark'); },
        setRobotVisible: setRobotVisible,
        toggleRobot: function () { setRobotVisible(!state.robotVisible); },
        openLogin: function () { if (modal) modal.openLogin(); },
        resetScroll: resetScroll
      });

      // Bind sr-only nav buttons
      var navBtns = document.querySelectorAll('[data-nav-entry]');
      for (var ni = 0; ni < navBtns.length; ni++) {
        navBtns[ni].addEventListener('click', function (ev) {
          activateEntry(ev.currentTarget.getAttribute('data-nav-entry'));
        });
      }

      // -----------------------------------------------------------------------
      // 8. Pointer Raycasting, Wheel Parallax Scroll & Touch Controls
      // -----------------------------------------------------------------------
      var raycaster = new THREE.Raycaster();
      var pointerNDC = new THREE.Vector2(0, 0.15);
      var pointerActive = false;
      var aimPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0); // z = 0 plane for free pointing
      var rayHitPt = new THREE.Vector3();
      var pointerDownInfo = null;
      var lastTouchY = null;

      function updatePointerNDC(clientX, clientY) {
        var rect = canvas.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;
        pointerNDC.x = ((clientX - rect.left) / rect.width) * 2 - 1;
        pointerNDC.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      }

      function pickSculpture() {
        raycaster.setFromCamera(pointerNDC, camera);
        var hits = raycaster.intersectObjects(hitMeshes, false);
        if (hits.length > 0) {
          return hits[0].object.userData.sculptureId || null;
        }
        return null;
      }

      canvas.addEventListener('pointermove', function (ev) {
        if (modal && modal.isOpen()) return;
        pointerActive = true;
        updatePointerNDC(ev.clientX, ev.clientY);

        if (ev.pointerType === 'touch' && lastTouchY !== null) {
          var dy = lastTouchY - ev.clientY;
          lastTouchY = ev.clientY;
          state.scrollTarget = IR.clamp(state.scrollTarget + dy * 0.0024, 0, 1);
        }

        var nextHover = pickSculpture();
        if (nextHover !== state.hoveredId) {
          state.hoveredId = nextHover;
          canvas.classList.toggle('is-hovering', Boolean(nextHover));
        }
      });

      canvas.addEventListener('pointerdown', function (ev) {
        if (modal && modal.isOpen()) return;
        pointerActive = true;
        updatePointerNDC(ev.clientX, ev.clientY);
        pointerDownInfo = { x: ev.clientX, y: ev.clientY, t: performance.now() };
        if (ev.pointerType === 'touch') lastTouchY = ev.clientY;
        var nextHover = pickSculpture();
        if (nextHover !== state.hoveredId) {
          state.hoveredId = nextHover;
          canvas.classList.toggle('is-hovering', Boolean(nextHover));
        }
      });

      canvas.addEventListener('pointerup', function (ev) {
        lastTouchY = null;
        if (!pointerDownInfo || (modal && modal.isOpen())) {
          pointerDownInfo = null;
          return;
        }
        var dist = Math.hypot(ev.clientX - pointerDownInfo.x, ev.clientY - pointerDownInfo.y);
        var dt = performance.now() - pointerDownInfo.t;
        pointerDownInfo = null;
        if (dist < 10 && dt < 500) {
          updatePointerNDC(ev.clientX, ev.clientY);
          var hitId = pickSculpture();
          if (hitId) activateEntry(hitId);
        }
      });

      canvas.addEventListener('pointerleave', function () {
        pointerActive = false;
        lastTouchY = null;
        state.hoveredId = null;
        canvas.classList.remove('is-hovering');
      });

      window.addEventListener('wheel', function (ev) {
        if (modal && modal.isOpen()) return;
        var delta = ev.deltaY;
        if (ev.deltaMode === 1) delta *= 32;
        else if (ev.deltaMode === 2) delta *= window.innerHeight;
        state.scrollTarget = IR.clamp(state.scrollTarget + delta * 0.0009, 0, 1);
      }, { passive: true });

      window.addEventListener('resize', applyCameraLayout);

      window.addEventListener('keydown', function (ev) {
        if (ev.metaKey || ev.ctrlKey || ev.altKey || ev.repeat) return;
        if (modal && modal.isOpen()) return;
        var tgt = ev.target;
        if (tgt && (tgt.tagName === 'INPUT' || tgt.tagName === 'TEXTAREA' || tgt.tagName === 'SELECT' || tgt.isContentEditable)) return;
        if (ev.key === 'r' || ev.key === 'R') {
          ev.preventDefault();
          setRobotVisible(!state.robotVisible);
        }
      });

      // -----------------------------------------------------------------------
      // 9. Animation Loop — Kinetic Clipping, Differential Parallax & 3D IK
      // -----------------------------------------------------------------------
      var scrollThumbEl = document.getElementById('scrollThumb');
      var clearancePlanes = [];
      var lastTimeMs = performance.now();
      var elapsedSec = 0;

      function easeOutCubic(t) {
        var inv = 1 - IR.clamp(t, 0, 1);
        return 1 - inv * inv * inv;
      }

      function computeRobotTarget(timeSec) {
        var hovered = state.hoveredId ? getSculptureById(state.hoveredId) : null;
        if (hovered && state.trackingMode === 'mouse') {
          // Bend cleanly in 3D space to point right at the hovered letterform!
          var hx = hovered.curX;
          var hy = IR.clamp(hovered.curY + 0.02, 0.24, 0.90);
          var hz = hovered.def.layer === 'front' ? 0.28 : -0.34;
          return { x: hx * 0.88, y: hy, z: hz };
        }

        if (state.trackingMode === 'mouse' && pointerActive) {
          raycaster.setFromCamera(pointerNDC, camera);
          if (raycaster.ray.intersectPlane(aimPlane, rayHitPt)) {
            return {
              x: IR.clamp(rayHitPt.x, -0.78, 0.78),
              y: IR.clamp(rayHitPt.y, 0.24, 0.92),
              z: 0.04 + Math.sin(timeSec * 0.8) * 0.04
            };
          }
        }

        // Autonomous graceful figure-eight spatial choreography within the central corridor
        return {
          x: Math.sin(timeSec * 0.58) * 0.14,
          y: 0.84 + Math.sin(timeSec * 1.16) * 0.06 + state.scrollCurrent * 0.08,
          z: Math.cos(timeSec * 0.46) * 0.12
        };
      }

      function updateClearancePlanes() {
        clearancePlanes.length = 0;
        for (var i = 0; i < sculptures.length; i++) {
          var sc = sculptures[i];
          clearancePlanes.push({
            x: sc.curX,
            y: sc.curY,
            z: sc.curZ,
            w: sc.def.w * sc.curScale,
            h: sc.def.h * sc.curScale,
            side: sc.def.layer === 'front' ? 'front' : 'back',
            halfThickness: 0.008,
            margin: 0.026,
            needleMargin: 0.018
          });
        }
      }

      applyCameraLayout();
      syncAllUI();

      function animate(nowMs) {
        requestAnimationFrame(animate);
        var dt = IR.clamp((nowMs - lastTimeMs) * 0.001, 0.001, 0.05);
        lastTimeMs = nowMs;
        elapsedSec += dt;

        // Smooth entrance emerging out of y = 0.001 baseline clipping plane
        state.introT = Math.min(1, state.introT + dt * 1.05);

        // Damped scroll inertia
        var sLerp = 1 - Math.exp(-8.5 * dt);
        state.scrollCurrent += (state.scrollTarget - state.scrollCurrent) * sLerp;
        if (Math.abs(state.scrollTarget - state.scrollCurrent) < 0.0002) {
          state.scrollCurrent = state.scrollTarget;
        }

        // Update subtle scroll hairline indicator
        if (scrollThumbEl) {
          var trackH = isMobileLayout ? 52 : 76;
          scrollThumbEl.style.transform = 'translateY(' + (state.scrollCurrent * (trackH - 14)).toFixed(2) + 'px)';
        }

        // Subtle camera elevation follows scroll smoothly so top sculptures stay crisp
        var camScrollLift = state.scrollCurrent * (isMobileLayout ? 0.14 : 0.16);
        camera.position.set(
          camBasePos.x,
          camBasePos.y + camScrollLift,
          camBasePos.z
        );
        camera.lookAt(
          camBaseTgt.x,
          camBaseTgt.y + camScrollLift * 1.05,
          camBaseTgt.z
        );

        // Update all 5 frameless typographic sculptures
        for (var i = 0; i < sculptures.length; i++) {
          var sc = sculptures[i];
          var def = sc.def;
          var layout = isMobileLayout ? def.mobile : def.desktop;
          var isHovered = state.hoveredId === def.id;

          var hTarget = isHovered ? 1 : 0;
          sc.hoverT += (hTarget - sc.hoverT) * (1 - Math.exp(-12 * dt));

          var introLocal = IR.clamp((state.introT - def.introDelay) / (1 - def.introDelay), 0, 1);
          var introEase = easeOutCubic(introLocal);
          // Rise cleanly out of baseline rule on initial load
          var introOffsetY = (1 - introEase) * -(def.h * 0.72 + layout.y * 0.35);

          var scrollFactor = isMobileLayout ? 0.72 : 1.0;
          var hoverScale = 1 + sc.hoverT * 0.045;
          var finalScale = layout.scale * hoverScale;
          var nudgeZ = sc.hoverT * 0.025;

          var posX = layout.x + def.scrollDx * state.scrollCurrent * scrollFactor;
          var posY = layout.y + def.scrollDy * state.scrollCurrent * scrollFactor + (layout.y > 0 ? introOffsetY : 0);
          var posZ = def.z + nudgeZ;

          sc.curX = posX;
          sc.curY = posY;
          sc.curZ = posZ;
          sc.curScale = finalScale;

          sc.group.position.set(posX, posY, posZ);
          sc.group.scale.set(finalScale, finalScale, 1);

          // Razor-sharp 1px baseline underline draws cleanly underneath hovered word
          var showLine = sc.hoverT > 0.008;
          sc.underlineMesh.visible = showLine;
          if (showLine) {
            sc.underlineMesh.scale.x = Math.max(0.0001, easeOutCubic(sc.hoverT));
          }

          // Update delicate 1px vertical plumb hairline terminating strictly at entry's own bottom baseline
          var topY = posY + (def.h * finalScale) * 0.5;
          var bottomY = posY + def.baselineFrac * (def.h * finalScale);
          var stemX = posX + def.stemAnchorX * (def.w * finalScale);
          var stemVisible = topY > 0.0022 && bottomY > 0.0022;
          sc.stemLine.visible = stemVisible;
          sc.tickLine.visible = topY > 0.0022;

          if (stemVisible) {
            var stemAttr = sc.stemGeo.attributes.position;
            stemAttr.setXYZ(0, stemX, 0.0016, def.z);
            stemAttr.setXYZ(1, stemX, bottomY, def.z);
            stemAttr.needsUpdate = true;
          }

          if (topY > 0.0022) {
            var tickAttr = sc.tickLine.geometry.attributes.position;
            tickAttr.setXYZ(0, stemX, 0.0018, def.z - 0.02);
            tickAttr.setXYZ(1, stemX, 0.0018, def.z + 0.02);
            tickAttr.needsUpdate = true;
          }

          sc.stemMat.opacity = def.stemOpacity + sc.hoverT * (0.86 - def.stemOpacity);
        }

        // Solve 3D continuum robot bending with exact plane clearance
        if (state.robotVisible) {
          updateClearancePlanes();
          var rawTarget = computeRobotTarget(elapsedSec);
          var preSol = IR.solveSpatialIK(rawTarget.x, rawTarget.y, rawTarget.z, motion.targetU);
          var safeGoal = IR.enforcePlaneClearance(preSol, rawTarget, clearancePlanes, { x: 0, y: 0, z: 0 });
          IR.stepSpatialMotion(motion, dt, safeGoal);
          robot.update(motion.u[0], motion.u[1], motion.u[2], motion.u[3], elapsedSec);
        }

        renderer.render(scene, camera);
      }

      requestAnimationFrame(animate);

      // Expose lightweight read-only inspection handle for verification
      window.__SPATIAL_TYPO_EDITION__ = {
        id: EDITION_ID,
        getState: getPublicState,
        setScroll: function (v) { state.scrollTarget = IR.clamp(Number(v) || 0, 0, 1); state.scrollCurrent = state.scrollTarget; },
        setHover: function (id) { state.hoveredId = id || null; },
        setIntroComplete: function () { state.introT = 1; },
        setPreset: setPreset,
        setThemeMode: setThemeMode,
        setTrackingMode: setTrackingMode,
        setRobotVisible: setRobotVisible,
        getSculptures: function () {
          return sculptures.map(function (s) {
            return { id: s.def.id, layer: s.def.layer, x: s.curX, y: s.curY, z: s.curZ, scale: s.curScale };
          });
        }
      };
    })();
