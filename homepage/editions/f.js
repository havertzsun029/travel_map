(function () {
      'use strict';

      var IKB_HEX = '#002FA7';
      var IKB_NUM = 0x002FA7;
      var WHITE_HEX = '#FFFFFF';
      var WHITE_NUM = 0xFFFFFF;
      var BLACK_HEX = '#000000';
      var BLACK_NUM = 0x000000;

      var FONT_STACK = '"Helvetica Neue","Arial","PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif';
      var FRONT_Z = 0.46;
      var REAR_Z = -0.56;

      var canvas = document.getElementById('stage');
      var scrollThumb = document.getElementById('scrollThumb');
      var fallbackEl = document.getElementById('webglFallback');
      var robotToggleBtn = document.querySelector('[data-toggle-robot]');

      if (!window.THREE || !window.IndustrialRobot) {
        fallbackEl.classList.add('is-visible');
        return;
      }

      var IR = window.IndustrialRobot;
      var THREE = window.THREE;

      // -----------------------------------------------------------------------
      // State & Query Params
      // -----------------------------------------------------------------------
      var query = IR.parseQueryParams();
      var state = {
        preset: (query.preset && IR.PRESETS[query.preset]) ? query.preset : 'horology-brass',
        mode: 'dark',
        motionMode: (query.motion === 'auto') ? 'auto' : 'mouse',
        robotVisible: query.robot === '0' || query.robot === 'false' ? false : true,
        scrollTarget: 0,
        scrollCurrent: 0,
        hasScrolled: false,
        hoveredId: null,
        isMobile: false
      };

      // -----------------------------------------------------------------------
      // Renderer & Scene (Pure #000000 Void, ZERO Fog, Local Clipping Enabled)
      // -----------------------------------------------------------------------
      var renderer;
      try {
        renderer = new THREE.WebGLRenderer({
          canvas: canvas,
          antialias: true,
          alpha: false,
          powerPreference: 'high-performance'
        });
      } catch (err) {
        fallbackEl.classList.add('is-visible');
        return;
      }

      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(window.innerWidth, window.innerHeight, false);
      renderer.setClearColor(BLACK_NUM, 1.0);
      renderer.outputEncoding = THREE.sRGBEncoding;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.08;
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.localClippingEnabled = true;

      var scene = new THREE.Scene();
      scene.background = new THREE.Color(BLACK_NUM);
      // Explicitly NO scene.fog (pure silent black void)

      var clipPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.001);

      var camera = new THREE.PerspectiveCamera(34, window.innerWidth / window.innerHeight, 0.08, 40);
      camera.position.set(0, 0.65, 2.38);
      camera.lookAt(0, 0.46, -0.04);

      var maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy ? renderer.capabilities.getMaxAnisotropy() : 4);

      // -----------------------------------------------------------------------
      // Dedicated Studio Environment & Light Rig for Hyper-Real Metal Robot
      // -----------------------------------------------------------------------
      var envRT = IR.createIndustrialEnv(THREE, renderer, 'dark');
      scene.environment = envRT.texture;
      var lightRig = IR.createRobotLightRig(THREE, scene, 'dark');

      var robot = IR.buildRobotAssembly(THREE, state.preset, 'dark');
      robot.root.position.set(0, 0, 0);
      robot.setVisible(state.robotVisible);
      scene.add(robot.root);

      // -----------------------------------------------------------------------
      // Helpers: Crisp CanvasTexture, Text Alignment Safety & Hairlines
      // -----------------------------------------------------------------------
      function configureTexture(tex) {
        tex.encoding = THREE.sRGBEncoding;
        tex.anisotropy = maxAniso;
        tex.minFilter = THREE.LinearMipmapLinearFilter;
        tex.magFilter = THREE.LinearFilter;
        tex.needsUpdate = true;
        return tex;
      }

      function makeUnlitMaterial(opts) {
        var o = opts || {};
        return new THREE.MeshBasicMaterial({
          color: o.color !== undefined ? o.color : WHITE_NUM,
          map: o.map || null,
          transparent: Boolean(o.transparent),
          opacity: o.opacity !== undefined ? o.opacity : 1.0,
          side: THREE.DoubleSide,
          toneMapped: false,
          depthWrite: o.depthWrite !== undefined ? o.depthWrite : !o.transparent,
          clippingPlanes: o.clipped === false ? [] : [clipPlane]
        });
      }

      function makeLineMaterial(colorHex, opacity, clipped) {
        return new THREE.LineBasicMaterial({
          color: colorHex,
          transparent: opacity !== undefined && opacity < 1.0,
          opacity: opacity !== undefined ? opacity : 1.0,
          toneMapped: false,
          depthWrite: false,
          clippingPlanes: clipped === false ? [] : [clipPlane]
        });
      }

      function drawTextAligned(ctx, text, x, y, font, color, align, baseline) {
        ctx.save();
        ctx.font = font;
        ctx.fillStyle = color;
        ctx.textAlign = align || 'left';
        ctx.textBaseline = baseline || 'alphabetic';
        ctx.fillText(text, x, y);
        ctx.restore();
      }

      function makeLineFromPoints(pts, mat) {
        var geo = new THREE.BufferGeometry().setFromPoints(pts);
        return new THREE.Line(geo, mat);
      }

      function makeSegmentsFromPairs(pts, mat) {
        var geo = new THREE.BufferGeometry().setFromPoints(pts);
        return new THREE.LineSegments(geo, mat);
      }

      function makeRectOutline(w, h, z, mat) {
        var hw = w * 0.5;
        var hh = h * 0.5;
        return makeLineFromPoints([
          new THREE.Vector3(-hw, -hh, z),
          new THREE.Vector3( hw, -hh, z),
          new THREE.Vector3( hw,  hh, z),
          new THREE.Vector3(-hw,  hh, z),
          new THREE.Vector3(-hw, -hh, z)
        ], mat);
      }

      function makeCornerBrackets(w, h, z, len, mat) {
        var hw = w * 0.5;
        var hh = h * 0.5;
        var L = Math.min(len, hw * 0.45, hh * 0.45);
        var pts = [
          // Top-left
          new THREE.Vector3(-hw, hh, z), new THREE.Vector3(-hw + L, hh, z),
          new THREE.Vector3(-hw, hh, z), new THREE.Vector3(-hw, hh - L, z),
          // Top-right
          new THREE.Vector3(hw, hh, z), new THREE.Vector3(hw - L, hh, z),
          new THREE.Vector3(hw, hh, z), new THREE.Vector3(hw, hh - L, z),
          // Bottom-left
          new THREE.Vector3(-hw, -hh, z), new THREE.Vector3(-hw + L, -hh, z),
          new THREE.Vector3(-hw, -hh, z), new THREE.Vector3(-hw, -hh + L, z),
          // Bottom-right
          new THREE.Vector3(hw, -hh, z), new THREE.Vector3(hw - L, -hh, z),
          new THREE.Vector3(hw, -hh, z), new THREE.Vector3(hw, -hh + L, z)
        ];
        return makeSegmentsFromPairs(pts, mat);
      }

      function makeCircleLine(radius, segs, startAngle, arcSpan, z, mat) {
        var pts = [];
        for (var i = 0; i <= segs; i++) {
          var a = startAngle + (i / segs) * arcSpan;
          pts.push(new THREE.Vector3(Math.cos(a) * radius, Math.sin(a) * radius, z));
        }
        return makeLineFromPoints(pts, mat);
      }

      function makeFloorCircleLine(radius, segs, y, mat) {
        var pts = [];
        for (var i = 0; i <= segs; i++) {
          var a = (i / segs) * Math.PI * 2;
          pts.push(new THREE.Vector3(Math.cos(a) * radius, y, Math.sin(a) * radius));
        }
        return makeLineFromPoints(pts, mat);
      }

      function makeHitMesh(w, h, z) {
        var geo = new THREE.PlaneGeometry(w, h);
        var mat = new THREE.MeshBasicMaterial({
          color: 0xffffff,
          transparent: true,
          opacity: 0.0,
          side: THREE.DoubleSide,
          depthWrite: false,
          colorWrite: false,
          clippingPlanes: [clipPlane]
        });
        var m = new THREE.Mesh(geo, mat);
        m.position.z = z;
        return m;
      }

      function makeDiscHitMesh(r, z) {
        var geo = new THREE.CircleGeometry(r, 48);
        var mat = new THREE.MeshBasicMaterial({
          color: 0xffffff,
          transparent: true,
          opacity: 0.0,
          side: THREE.DoubleSide,
          depthWrite: false,
          colorWrite: false,
          clippingPlanes: [clipPlane]
        });
        var m = new THREE.Mesh(geo, mat);
        m.position.z = z;
        return m;
      }

      // -----------------------------------------------------------------------
      // 1. Pure #000000 Perspective Tabletop (fwidth 1px #FFFFFF Grid) & Horizon
      // -----------------------------------------------------------------------
      var tableGroup = new THREE.Group();
      scene.add(tableGroup);

      // Tabletop: width 3.0, z in [-1.6, +0.76] => depth 2.36, center z = -0.42
      var tableW = 3.0;
      var tableZMin = -1.6;
      var tableZMax = 0.76;
      var tableD = tableZMax - tableZMin;
      var tableCenterZ = (tableZMin + tableZMax) * 0.5;

      var tableGeo = new THREE.PlaneGeometry(tableW, tableD, 1, 1);
      tableGeo.rotateX(-Math.PI * 0.5);

      var tableGridMat = new THREE.ShaderMaterial({
        extensions: { derivatives: true },
        uniforms: {
          uLineColor: { value: new THREE.Color(WHITE_NUM) },
          uLineAlpha: { value: 0.22 },
          uGridStep: { value: 0.20 },
          uSubStep: { value: 0.10 }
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
          'uniform vec3 uLineColor;',
          'uniform float uLineAlpha;',
          'uniform float uGridStep;',
          'uniform float uSubStep;',
          'varying vec3 vWorldPos;',
          'float gridLine(vec2 p, float stepSize, float widthPx) {',
          '  vec2 coord = p / stepSize;',
          '  vec2 grid = abs(fract(coord - 0.5) - 0.5) / max(fwidth(coord), vec2(1e-5));',
          '  float d = min(grid.x, grid.y);',
          '  return 1.0 - smoothstep(0.0, widthPx, d);',
          '}',
          'void main() {',
          '  float major = gridLine(vWorldPos.xz, uGridStep, 1.15);',
          '  float minor = gridLine(vWorldPos.xz, uSubStep, 1.0) * 0.28;',
          '  float a = clamp(max(major, minor) * uLineAlpha, 0.0, 1.0);',
          '  vec3 col = mix(vec3(0.0), uLineColor, a);',
          '  gl_FragColor = vec4(col, 1.0);',
          '}'
        ].join('\n'),
        toneMapped: false,
        depthWrite: true
      });

      var tableMesh = new THREE.Mesh(tableGeo, tableGridMat);
      tableMesh.position.set(0, 0.0, tableCenterZ);
      tableGroup.add(tableMesh);

      // Tabletop perimeter razor-thin 1px white lines
      var tablePerimeterMat = makeLineMaterial(WHITE_NUM, 0.36, false);
      tableGroup.add(makeSegmentsFromPairs([
        new THREE.Vector3(-tableW * 0.5, 0.001, tableZMin), new THREE.Vector3(-tableW * 0.5, 0.001, tableZMax),
        new THREE.Vector3( tableW * 0.5, 0.001, tableZMin), new THREE.Vector3( tableW * 0.5, 0.001, tableZMax),
        new THREE.Vector3(-tableW * 0.5, 0.001, tableZMax), new THREE.Vector3( tableW * 0.5, 0.001, tableZMax)
      ], tablePerimeterMat));

      // Single crisp 1px pure white architectural horizon line at z = -1.6 spanning the entire frame
      var horizonLine = makeSegmentsFromPairs([
        new THREE.Vector3(-12.0, 0.0012, tableZMin),
        new THREE.Vector3( 12.0, 0.0012, tableZMin)
      ], makeLineMaterial(WHITE_NUM, 0.96, false));
      tableGroup.add(horizonLine);

      // Front Datum Line (z = +0.46) with flat #002FA7 Klein Blue registration segment (zero glow)
      tableGroup.add(makeSegmentsFromPairs([
        new THREE.Vector3(-tableW * 0.5, 0.0016, FRONT_Z),
        new THREE.Vector3( tableW * 0.5, 0.0016, FRONT_Z)
      ], makeLineMaterial(WHITE_NUM, 0.62, false)));

      var frontRegStrip = new THREE.Mesh(
        new THREE.PlaneGeometry(0.92, 0.0085),
        makeUnlitMaterial({ color: IKB_NUM, clipped: false })
      );
      frontRegStrip.rotation.x = -Math.PI * 0.5;
      frontRegStrip.position.set(0.24, 0.0018, FRONT_Z);
      tableGroup.add(frontRegStrip);

      // Rear Datum Line (z = -0.56)
      tableGroup.add(makeSegmentsFromPairs([
        new THREE.Vector3(-tableW * 0.5, 0.0016, REAR_Z),
        new THREE.Vector3( tableW * 0.5, 0.0016, REAR_Z)
      ], makeLineMaterial(WHITE_NUM, 0.52, false)));

      // Crisp Klein Blue registration segments beneath rear icons
      var rearRegLeft = new THREE.Mesh(
        new THREE.PlaneGeometry(0.32, 0.0075),
        makeUnlitMaterial({ color: IKB_NUM, clipped: false })
      );
      rearRegLeft.rotation.x = -Math.PI * 0.5;
      rearRegLeft.position.set(-0.58, 0.0018, REAR_Z);
      tableGroup.add(rearRegLeft);

      var rearRegRight = new THREE.Mesh(
        new THREE.PlaneGeometry(0.28, 0.0075),
        makeUnlitMaterial({ color: WHITE_NUM, clipped: false })
      );
      rearRegRight.rotation.x = -Math.PI * 0.5;
      rearRegRight.position.set(1.08, 0.0018, REAR_Z);
      tableGroup.add(rearRegRight);

      // Robot Concentric Klein Blue + White Target Ring etched at y = 0.001
      var targetRingGroup = new THREE.Group();
      targetRingGroup.position.set(0, 0.001, 0);
      tableGroup.add(targetRingGroup);

      // Flat Klein Blue annulus ring framing plinth (plinth radius is ~0.074)
      var ikbRingGeo = new THREE.RingGeometry(0.112, 0.128, 96);
      ikbRingGeo.rotateX(-Math.PI * 0.5);
      targetRingGroup.add(new THREE.Mesh(ikbRingGeo, makeUnlitMaterial({ color: IKB_NUM, clipped: false })));

      // Outer razor-thin white concentric target circles
      targetRingGroup.add(makeFloorCircleLine(0.172, 96, 0.0004, makeLineMaterial(WHITE_NUM, 0.85, false)));
      targetRingGroup.add(makeFloorCircleLine(0.258, 96, 0.0004, makeLineMaterial(WHITE_NUM, 0.28, false)));

      // Orthogonal hairline registration ticks around robot plinth
      targetRingGroup.add(makeSegmentsFromPairs([
        new THREE.Vector3(-0.30, 0.0005, 0), new THREE.Vector3(-0.185, 0.0005, 0),
        new THREE.Vector3( 0.185, 0.0005, 0), new THREE.Vector3( 0.30, 0.0005, 0),
        new THREE.Vector3(0, 0.0005, -0.30), new THREE.Vector3(0, 0.0005, -0.185),
        new THREE.Vector3(0, 0.0005,  0.185), new THREE.Vector3(0, 0.0005,  0.30)
      ], makeLineMaterial(WHITE_NUM, 0.55, false)));

      // Subtle architectural vertical center reference tick rising from rear datum
      tableGroup.add(makeSegmentsFromPairs([
        new THREE.Vector3(0, 0.0015, REAR_Z),
        new THREE.Vector3(0, 0.0015, FRONT_Z)
      ], makeLineMaterial(WHITE_NUM, 0.18, false)));

      // -----------------------------------------------------------------------
      // 2. CanvasTexture Generators (Exact Unlit #002FA7 / #FFFFFF / #000000)
      // -----------------------------------------------------------------------
      function makeTravelLeftTexture() {
        var c = document.createElement('canvas');
        c.width = 512;
        c.height = 654;
        var ctx = c.getContext('2d');

        // Pure flat International Klein Blue pigment block
        ctx.fillStyle = IKB_HEX;
        ctx.fillRect(0, 0, c.width, c.height);

        // Minimal Swiss rule
        ctx.fillStyle = 'rgba(255,255,255,0.48)';
        ctx.fillRect(42, 68, c.width - 84, 2);

        drawTextAligned(ctx, 'TRAVEL', 42, 204, '700 88px ' + FONT_STACK, WHITE_HEX, 'left', 'alphabetic');
        drawTextAligned(ctx, '旅行地图', 42, 286, '600 50px ' + FONT_STACK, WHITE_HEX, 'left', 'alphabetic');

        // Crisp bottom domain mark
        ctx.fillStyle = WHITE_HEX;
        ctx.fillRect(42, c.height - 118, 48, 3);
        drawTextAligned(ctx, 'map.hzsun.top', 42, c.height - 62, '500 28px ' + FONT_STACK, WHITE_HEX, 'left', 'alphabetic');

        return configureTexture(new THREE.CanvasTexture(c));
      }

      function makeTravelHeaderTexture(isHovered) {
        var c = document.createElement('canvas');
        c.width = 1160;
        c.height = 128;
        var ctx = c.getContext('2d');

        // Solid opaque #000000 top strip inside frame (zero detached white-on-white over MUSIC)
        ctx.fillStyle = BLACK_HEX;
        ctx.fillRect(0, 0, c.width, c.height);

        // Crisp white bottom rule dividing header strip from slab & open window
        ctx.fillStyle = 'rgba(255,255,255,0.52)';
        ctx.fillRect(0, c.height - 2, c.width, 2);

        // Left metadata subtitle inside frame
        drawTextAligned(ctx, '行程规划 · 路线编辑 · 多人协作', 32, c.height * 0.52, '500 34px ' + FONT_STACK, WHITE_HEX, 'left', 'middle');

        // Right crisp rectangular action tag [ 登录使用 ↗ ]
        var bx = c.width - 274;
        var by = 24;
        var bw = 248;
        var bh = 78;
        ctx.fillStyle = isHovered ? WHITE_HEX : IKB_HEX;
        ctx.fillRect(bx, by, bw, bh);
        ctx.strokeStyle = WHITE_HEX;
        ctx.lineWidth = 3;
        ctx.strokeRect(bx + 1.5, by + 1.5, bw - 3, bh - 3);
        drawTextAligned(
          ctx,
          '登录使用 ↗',
          bx + bw * 0.5,
          by + bh * 0.52,
          '700 32px ' + FONT_STACK,
          isHovered ? BLACK_HEX : WHITE_HEX,
          'center',
          'middle'
        );

        return configureTexture(new THREE.CanvasTexture(c));
      }

      function makeNotesLabelTexture() {
        var c = document.createElement('canvas');
        c.width = 768;
        c.height = 360;
        var ctx = c.getContext('2d');
        ctx.clearRect(0, 0, c.width, c.height);

        // Pure flat Klein Blue square mark + crisp hairline divider (zero decorative numbers)
        ctx.fillStyle = IKB_HEX;
        ctx.fillRect(24, 40, 20, 20);
        ctx.fillStyle = 'rgba(255,255,255,0.72)';
        ctx.fillRect(62, 49, 280, 2);

        drawTextAligned(ctx, 'NOTES', 20, 174, '700 108px ' + FONT_STACK, WHITE_HEX, 'left', 'alphabetic');
        drawTextAligned(ctx, '个人知识库', 24, 254, '600 52px ' + FONT_STACK, WHITE_HEX, 'left', 'alphabetic');
        drawTextAligned(ctx, '方法推导 · 笔记沉淀', 24, 318, '500 32px ' + FONT_STACK, 'rgba(255,255,255,0.88)', 'left', 'alphabetic');

        return configureTexture(new THREE.CanvasTexture(c));
      }

      function makeToolsTexture() {
        var c = document.createElement('canvas');
        c.width = 1080;
        c.height = 440;
        var ctx = c.getContext('2d');

        // Pure flat white strip
        ctx.fillStyle = WHITE_HEX;
        ctx.fillRect(0, 0, c.width, c.height);

        // Single flat #002FA7 Klein Blue corner square (pure pigment block, zero numbers)
        var sq = 132;
        ctx.fillStyle = IKB_HEX;
        ctx.fillRect(c.width - sq, 0, sq, sq);

        // Crisp black Swiss typography + high-contrast #262A33 subtitle
        drawTextAligned(ctx, 'TOOLS', 54, 198, '700 132px ' + FONT_STACK, BLACK_HEX, 'left', 'alphabetic');
        drawTextAligned(ctx, '个人工具', 58, 296, '600 58px ' + FONT_STACK, BLACK_HEX, 'left', 'alphabetic');
        drawTextAligned(ctx, '日常效率 · 私人工作台', 58, 368, '500 36px ' + FONT_STACK, '#262A33', 'left', 'alphabetic');

        // Minimal black architectural hairline rule near bottom-right
        ctx.fillStyle = BLACK_HEX;
        ctx.fillRect(c.width - 180, c.height - 62, 126, 4);

        return configureTexture(new THREE.CanvasTexture(c));
      }

      function makeResearchDiscTexture() {
        var c = document.createElement('canvas');
        c.width = 1024;
        c.height = 1024;
        var ctx = c.getContext('2d');

        // Pure flat International Klein Blue solid field
        ctx.fillStyle = IKB_HEX;
        ctx.fillRect(0, 0, c.width, c.height);

        // Single razor-thin pure white horizontal datum rule inside upper disc
        ctx.fillStyle = WHITE_HEX;
        ctx.fillRect(220, 296, 584, 4);

        // Tiny pure white registration dot
        ctx.beginPath();
        ctx.arc(512, 206, 11, 0, Math.PI * 2);
        ctx.fill();

        // Monumental stark white typography (zero decorative numbers or archive tags)
        drawTextAligned(ctx, 'RESEARCH', 512, 476, '700 116px ' + FONT_STACK, WHITE_HEX, 'center', 'alphabetic');
        drawTextAligned(ctx, '连续体机器人研究', 512, 582, '600 58px ' + FONT_STACK, WHITE_HEX, 'center', 'alphabetic');
        drawTextAligned(ctx, '空间运动学 · 多骨架构型', 512, 662, '500 38px ' + FONT_STACK, 'rgba(255,255,255,0.88)', 'center', 'alphabetic');

        // Quiet lower vertical white hairline tick
        ctx.fillStyle = 'rgba(255,255,255,0.62)';
        ctx.fillRect(510, 746, 4, 100);

        return configureTexture(new THREE.CanvasTexture(c));
      }

      function makeMusicMonolithTexture() {
        var c = document.createElement('canvas');
        c.width = 760;
        c.height = 880;
        var ctx = c.getContext('2d');

        // Pure flat white vertical monolith
        ctx.fillStyle = WHITE_HEX;
        ctx.fillRect(0, 0, c.width, c.height);

        // Single flat #002FA7 Klein Blue horizontal bar (pure Bauhaus gesture, zero numbers)
        ctx.fillStyle = IKB_HEX;
        ctx.fillRect(56, 98, c.width - 112, 28);

        // Crisp black Swiss typography + high-contrast #262A33 subtitle
        drawTextAligned(ctx, 'MUSIC', 52, 316, '700 144px ' + FONT_STACK, BLACK_HEX, 'left', 'alphabetic');
        drawTextAligned(ctx, '音乐', 58, 442, '600 84px ' + FONT_STACK, BLACK_HEX, 'left', 'alphabetic');
        drawTextAligned(ctx, '声景探索 · 听觉节律', 58, 532, '500 40px ' + FONT_STACK, '#262A33', 'left', 'alphabetic');

        // Subtle crisp architectural hairline marker near base
        ctx.fillStyle = BLACK_HEX;
        ctx.fillRect(56, c.height - 96, 120, 4);

        return configureTexture(new THREE.CanvasTexture(c));
      }

      // -----------------------------------------------------------------------
      // 3. Build the 5 Monumental Unlit Pigment & Arc Compositions
      // -----------------------------------------------------------------------
      var siteEntryMap = {};
      for (var ei = 0; ei < IR.SITE_ENTRIES.length; ei++) {
        siteEntryMap[IR.SITE_ENTRIES[ei].id] = IR.SITE_ENTRIES[ei];
      }

      var compositions = [];
      var hitMeshes = [];

      function registerComposition(cfg) {
        scene.add(cfg.group);
        compositions.push(cfg);
        if (cfg.hitMesh) {
          cfg.hitMesh.userData.compId = cfg.id;
          hitMeshes.push(cfg.hitMesh);
        }
        return cfg;
      }

      // ── 1) TRAVEL (Front Datum z = +0.46, x = +0.48): Monumental #002FA7 Vertical-Split Frame
      var travelGroup = new THREE.Group();
      var travelW = 0.58;
      var travelH = 0.36;
      var travelHeaderH = 0.064;
      var travelBodyH = travelH - travelHeaderH; // 0.296
      var travelLeftW = travelW * 0.40;            // 0.232 solid flat #002FA7 pigment block
      var travelRightW = travelW - travelLeftW;    // 0.348 open window showing robot behind

      // Dedicated solid #000000 top header strip INSIDE the frame
      var travelHeaderTexNormal = makeTravelHeaderTexture(false);
      var travelHeaderTexHover = makeTravelHeaderTexture(true);
      var travelHeaderMat = makeUnlitMaterial({
        map: travelHeaderTexNormal,
        transparent: false,
        depthWrite: true
      });
      var travelHeaderMesh = new THREE.Mesh(new THREE.PlaneGeometry(travelW, travelHeaderH), travelHeaderMat);
      travelHeaderMesh.position.set(0, travelH * 0.5 - travelHeaderH * 0.5, 0.001);
      travelGroup.add(travelHeaderMesh);

      // Left solid 40% pigment slab cleanly below header strip
      var travelLeftMesh = new THREE.Mesh(
        new THREE.PlaneGeometry(travelLeftW, travelBodyH),
        makeUnlitMaterial({ map: makeTravelLeftTexture() })
      );
      travelLeftMesh.position.set(-travelW * 0.5 + travelLeftW * 0.5, -travelHeaderH * 0.5, 0);
      travelGroup.add(travelLeftMesh);

      // Outer 1px pure white frame surrounding the entire composition (header + slab + window)
      var travelOuterFrame = makeRectOutline(travelW, travelH, 0.002, makeLineMaterial(WHITE_NUM, 0.96));
      travelGroup.add(travelOuterFrame);

      // Right 60% completely open window framed by crisp 1px Klein Blue perimeter
      var travelWindowFrame = makeRectOutline(travelRightW - 0.014, travelBodyH - 0.014, 0.0025, makeLineMaterial(IKB_NUM, 1.0));
      travelWindowFrame.position.set(travelLeftW * 0.5, -travelHeaderH * 0.5, 0);
      travelGroup.add(travelWindowFrame);

      // Subtle crosshair registration marks inside the open window corners
      var winBrackets = makeCornerBrackets(travelRightW - 0.042, travelBodyH - 0.042, 0.003, 0.026, makeLineMaterial(WHITE_NUM, 0.84));
      winBrackets.position.set(travelLeftW * 0.5, -travelHeaderH * 0.5, 0);
      travelGroup.add(winBrackets);

      // Hover registration brackets
      var travelHoverBrackets = makeCornerBrackets(travelW + 0.030, travelH + 0.030, 0.004, 0.040, makeLineMaterial(WHITE_NUM, 0.0));
      travelGroup.add(travelHoverBrackets);

      // Invisible hit target covering exact frame
      var travelHit = makeHitMesh(travelW, travelH, 0.005);
      travelGroup.add(travelHit);

      registerComposition({
        id: 'travel',
        entry: siteEntryMap.travel,
        layer: 'front',
        group: travelGroup,
        hitMesh: travelHit,
        hoverLine: travelHoverBrackets,
        desktop: { x: 0.48, y: 0.62, z: FRONT_Z, scale: 1.0, speed: 0.68 },
        mobile:  { x: 0.20, y: 0.72, z: FRONT_Z, scale: 0.66, speed: 0.68 },
        baseW: travelW,
        baseH: travelH,
        solidBlockOffsetX: -travelW * 0.5 + travelLeftW * 0.5, // Only left 40% is solid pigment wall
        solidBlockOffsetY: -travelHeaderH * 0.5,
        solidBlockW: travelLeftW,
        solidBlockH: travelBodyH,
        onHoverChange: function (hovered) {
          travelHeaderMat.map = hovered ? travelHeaderTexHover : travelHeaderTexNormal;
          travelHeaderMat.needsUpdate = true;
        }
      });

      // ── 2) NOTES (Front Datum z = +0.46, x = -0.48): Pure 1px White Circular Arc & Hairline
      var notesGroup = new THREE.Group();
      var notesR = 0.20;

      // Primary open 1px pure white architectural circular arc (~265°)
      var notesMainArc = makeCircleLine(notesR, 128, Math.PI * 0.12, Math.PI * 1.47, 0, makeLineMaterial(WHITE_NUM, 0.96));
      notesGroup.add(notesMainArc);

      // Inner accent registration arc in flat #002FA7 Klein Blue (58°)
      var notesAccentArc = makeCircleLine(notesR - 0.016, 48, Math.PI * 0.42, Math.PI * 0.34, 0.001, makeLineMaterial(IKB_NUM, 1.0));
      notesGroup.add(notesAccentArc);

      // Vertical pure white architectural hairline strictly matching NOTES's own arc height
      notesGroup.add(makeSegmentsFromPairs([
        new THREE.Vector3(0,  notesR, 0), new THREE.Vector3(0, -notesR, 0),
        new THREE.Vector3(-notesR, 0, 0), new THREE.Vector3(-notesR + 0.032, 0, 0)
      ], makeLineMaterial(WHITE_NUM, 0.72)));

      // Crisp Swiss label positioned cleanly inside lower-left quadrant of the arc
      var notesLabelMesh = new THREE.Mesh(
        new THREE.PlaneGeometry(0.28, 0.132),
        makeUnlitMaterial({ map: makeNotesLabelTexture(), transparent: true, depthWrite: false })
      );
      notesLabelMesh.position.set(-0.025, -0.042, 0.002);
      notesGroup.add(notesLabelMesh);

      // Hover micro-tick arc
      var notesHoverArc = makeCircleLine(notesR + 0.016, 96, 0, Math.PI * 2, 0.003, makeLineMaterial(IKB_NUM, 0.0));
      notesGroup.add(notesHoverArc);

      var notesHit = makeDiscHitMesh(notesR, 0.005);
      notesGroup.add(notesHit);

      registerComposition({
        id: 'notes',
        entry: siteEntryMap.notes,
        layer: 'front',
        group: notesGroup,
        hitMesh: notesHit,
        hoverLine: notesHoverArc,
        desktop: { x: -0.48, y: 0.22, z: FRONT_Z, scale: 1.0, speed: 0.64 },
        mobile:  { x: -0.22, y: 0.44, z: FRONT_Z, scale: 0.64, speed: 0.64 },
        baseW: notesR * 2,
        baseH: notesR * 2,
        isOpenArc: true // Robot can sweep cleanly behind the completely open arc
      });

      // ── 3) TOOLS (Front Datum z = +0.46, x = +0.28): Flat #FFFFFF Horizontal Strip + #002FA7 Corner Square
      var toolsGroup = new THREE.Group();
      var toolsW = 0.54;
      var toolsH = 0.22;

      var toolsSlab = new THREE.Mesh(
        new THREE.PlaneGeometry(toolsW, toolsH),
        makeUnlitMaterial({ map: makeToolsTexture() })
      );
      toolsGroup.add(toolsSlab);

      var toolsHoverBrackets = makeCornerBrackets(toolsW + 0.032, toolsH + 0.032, 0.004, 0.038, makeLineMaterial(IKB_NUM, 0.0));
      toolsGroup.add(toolsHoverBrackets);

      var toolsHit = makeHitMesh(toolsW, toolsH, 0.005);
      toolsGroup.add(toolsHit);

      registerComposition({
        id: 'tools',
        entry: siteEntryMap.tools,
        layer: 'front',
        group: toolsGroup,
        hitMesh: toolsHit,
        hoverLine: toolsHoverBrackets,
        desktop: { x: 0.28, y: -0.34, z: FRONT_Z, scale: 1.0, speed: 0.68 },
        mobile:  { x: 0.04, y: -0.34, z: FRONT_Z, scale: 0.58, speed: 0.68 },
        baseW: toolsW,
        baseH: toolsH,
        solidBlockOffsetX: 0,
        solidBlockOffsetY: 0,
        solidBlockW: toolsW,
        solidBlockH: toolsH
      });

      // ── 4) RESEARCH (Rear Datum z = -0.56, x = -0.58): Monumental Flat Solid #002FA7 Disc
      var researchGroup = new THREE.Group();
      var researchR = 0.25;

      var researchDiscGeo = new THREE.CircleGeometry(researchR, 96);
      var researchDiscMesh = new THREE.Mesh(
        researchDiscGeo,
        makeUnlitMaterial({ map: makeResearchDiscTexture() })
      );
      researchGroup.add(researchDiscMesh);

      // Single crisp detached white architectural quarter-arc framing top-right edge
      researchGroup.add(makeCircleLine(researchR + 0.020, 48, Math.PI * 0.08, Math.PI * 0.42, 0.001, makeLineMaterial(WHITE_NUM, 0.65)));

      var researchHoverArc = makeCircleLine(researchR + 0.034, 96, 0, Math.PI * 2, 0.003, makeLineMaterial(WHITE_NUM, 0.0));
      researchGroup.add(researchHoverArc);

      var researchHit = makeDiscHitMesh(researchR, 0.005);
      researchGroup.add(researchHit);

      registerComposition({
        id: 'research',
        entry: siteEntryMap.research,
        layer: 'back',
        group: researchGroup,
        hitMesh: researchHit,
        hoverLine: researchHoverArc,
        desktop: { x: -0.58, y: 0.74, z: REAR_Z, scale: 1.0, speed: 0.46 },
        mobile:  { x: -0.28, y: 0.86, z: REAR_Z, scale: 0.72, speed: 0.46 },
        baseW: researchR * 2,
        baseH: researchR * 2,
        solidBlockOffsetX: 0,
        solidBlockOffsetY: 0,
        solidBlockW: researchR * 1.9,
        solidBlockH: researchR * 1.9
      });

      // ── 5) MUSIC (Rear Datum z = -0.56, x = +1.08): Flat Pure #FFFFFF Vertical Monolith
      var musicGroup = new THREE.Group();
      var musicW = 0.38;
      var musicH = 0.44;

      var musicSlab = new THREE.Mesh(
        new THREE.PlaneGeometry(musicW, musicH),
        makeUnlitMaterial({ map: makeMusicMonolithTexture() })
      );
      musicGroup.add(musicSlab);

      var musicHoverBrackets = makeCornerBrackets(musicW + 0.036, musicH + 0.036, 0.004, 0.044, makeLineMaterial(IKB_NUM, 0.0));
      musicGroup.add(musicHoverBrackets);

      var musicHit = makeHitMesh(musicW, musicH, 0.005);
      musicGroup.add(musicHit);

      registerComposition({
        id: 'music',
        entry: siteEntryMap.music,
        layer: 'back',
        group: musicGroup,
        hitMesh: musicHit,
        hoverLine: musicHoverBrackets,
        desktop: { x: 1.08, y: -0.23, z: REAR_Z, scale: 1.0, speed: 0.50 },
        mobile:  { x: 0.40, y: -0.225, z: REAR_Z, scale: 0.64, speed: 0.50 },
        baseW: musicW,
        baseH: musicH,
        solidBlockOffsetX: 0,
        solidBlockOffsetY: 0,
        solidBlockW: musicW,
        solidBlockH: musicH
      });

      // -----------------------------------------------------------------------
      // Layout Update (Desktop vs Mobile 390×844) & Differential Scroll Math
      // -----------------------------------------------------------------------
      function updateViewportLayout() {
        var w = window.innerWidth;
        var h = Math.max(1, window.innerHeight);
        var aspect = w / h;
        state.isMobile = aspect < 0.85;

        renderer.setSize(w, h, false);
        camera.aspect = aspect;

        if (state.isMobile) {
          camera.fov = 38;
          camera.position.set(0, 0.72, 3.12);
          camera.lookAt(0, 0.48, -0.04);
        } else {
          camera.fov = 34;
          camera.position.set(0, 0.65, 2.38);
          camera.lookAt(0, 0.46, -0.04);
        }
        camera.updateProjectionMatrix();
        applyScrollTransforms(state.scrollCurrent);
      }

      var clearancePlanes = [];

      function applyScrollTransforms(sVal) {
        // Reset clearance list each frame from live composition coordinates
        clearancePlanes.length = 0;

        for (var i = 0; i < compositions.length; i++) {
          var c = compositions[i];
          var slot = state.isMobile ? c.mobile : c.desktop;
          var dy = sVal * slot.speed;
          var hoverZPush = state.hoveredId === c.id ? 0.012 : 0.0;

          c.group.position.set(slot.x, slot.y + dy, slot.z + hoverZPush);
          c.group.scale.setScalar(slot.scale);

          if (c.hoverLine && c.hoverLine.material) {
            var targetOp = state.hoveredId === c.id ? 1.0 : 0.0;
            c.hoverLine.material.opacity = targetOp;
          }

          // Register solid pigment blocks for robot collision clearance (open arc stays free)
          if (!c.isOpenArc && c.solidBlockW > 0) {
            var worldY = slot.y + dy + (c.solidBlockOffsetY || 0) * slot.scale;
            var worldH = c.solidBlockH * slot.scale;
            if (worldY + worldH * 0.5 > 0.01) {
              clearancePlanes.push({
                x: slot.x + (c.solidBlockOffsetX || 0) * slot.scale,
                y: worldY,
                z: slot.z,
                w: c.solidBlockW * slot.scale,
                h: worldH,
                side: c.layer,
                halfThickness: 0.012,
                margin: 0.032,
                needleMargin: 0.022,
                pad: 1.06
              });
            }
          }
        }

        // Update minimal scroll progress thumb
        if (scrollThumb) {
          var railH = scrollThumb.parentElement ? scrollThumb.parentElement.clientHeight : 92;
          var thumbH = scrollThumb.clientHeight || 24;
          scrollThumb.style.transform = 'translateY(' + (sVal * Math.max(0, railH - thumbH)).toFixed(1) + 'px)';
        }
      }

      // -----------------------------------------------------------------------
      // Modals, Standard Controls & Portal Bridge
      // -----------------------------------------------------------------------
      var modal = IR.createModalController({ theme: 'dark' });

      function syncRobotButtonLabel() {
        if (!robotToggleBtn) return;
        robotToggleBtn.textContent = state.robotVisible ? '隐藏机械臂' : '显示机械臂';
      }

      var bridge = null;
      var controls = null;

      function getCurrentStatePayload() {
        return {
          edition: 'klein-horizon',
          preset: state.preset,
          mode: state.mode,
          motionMode: state.motionMode,
          robotVisible: state.robotVisible,
          scroll: Number(state.scrollCurrent.toFixed(3))
        };
      }

      function emitState() {
        if (bridge && typeof bridge.emitState === 'function') {
          bridge.emitState(getCurrentStatePayload());
        }
      }

      function setPreset(nextPreset) {
        if (!IR.PRESETS[nextPreset]) return;
        state.preset = nextPreset;
        robot.applyPreset(nextPreset, 'dark');
        if (controls) controls.syncUI(getCurrentStatePayload());
        emitState();
      }

      function setRobotVisible(vis) {
        state.robotVisible = Boolean(vis);
        robot.setVisible(state.robotVisible);
        syncRobotButtonLabel();
        if (controls) controls.syncUI(getCurrentStatePayload());
        emitState();
      }

      function setMotionMode(nextMotion) {
        if (nextMotion !== 'mouse' && nextMotion !== 'auto') return;
        state.motionMode = nextMotion;
        emitState();
      }

      function resetScroll() {
        state.scrollTarget = 0;
        emitState();
      }

      controls = IR.bindStandardControls({
        setPreset: setPreset,
        setMode: function (m) {
          // Edition F is always pure #000000 Klein Horizon; accept call cleanly for bridge compatibility
          if (m === 'mouse' || m === 'auto') setMotionMode(m);
          else emitState();
        },
        setRobotVisible: setRobotVisible,
        toggleRobot: function () { setRobotVisible(!state.robotVisible); },
        openLogin: function () { if (modal) modal.openLogin(); },
        resetScroll: resetScroll
      });

      bridge = IR.createPortalBridge({
        setPreset: setPreset,
        setMode: function () {
          // Preserve pure black Klein Void while honoring protocol handshake
          emitState();
        },
        setRobotVisible: setRobotVisible,
        resetScroll: resetScroll,
        requestState: getCurrentStatePayload
      });

      // Handle geo3d:setMode with 'mouse' | 'auto' in addition to createPortalBridge's dark/light filter


      // Wire accessible .sr-only buttons
      var srBtns = document.querySelectorAll('[data-sr-entry]');
      for (var sri = 0; sri < srBtns.length; sri++) {
        srBtns[sri].addEventListener('click', function () {
          var id = this.getAttribute('data-sr-entry');
          if (siteEntryMap[id] && modal) modal.openCardPreview(siteEntryMap[id]);
        });
      }

      syncRobotButtonLabel();
      if (controls) controls.syncUI(getCurrentStatePayload());

      // -----------------------------------------------------------------------
      // Pointer, Raycaster, Inertial Wheel & Touch Scroll Controls
      // -----------------------------------------------------------------------
      var raycaster = new THREE.Raycaster();
      var pointerNDC = new THREE.Vector2(0, 0);
      var pointerActive = false;
      var targetPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -0.02);
      var hitWorldPt = new THREE.Vector3();
      var hoverGoal3D = { x: 0.14, y: 0.72, z: 0.04 };

      function updatePointerFromClient(clientX, clientY) {
        var rect = canvas.getBoundingClientRect();
        pointerNDC.x = ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
        pointerNDC.y = -((clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1;
        pointerActive = true;
      }

      function pickComposition() {
        raycaster.setFromCamera(pointerNDC, camera);
        var hits = raycaster.intersectObjects(hitMeshes, false);
        for (var i = 0; i < hits.length; i++) {
          if (hits[i].point.y >= 0.001) {
            return hits[i].object.userData.compId || null;
          }
        }
        return null;
      }

      function setHovered(nextId) {
        if (state.hoveredId === nextId) return;
        var prevId = state.hoveredId;
        state.hoveredId = nextId;
        for (var i = 0; i < compositions.length; i++) {
          var c = compositions[i];
          if (c.onHoverChange) {
            if (c.id === prevId) c.onHoverChange(false);
            if (c.id === nextId) c.onHoverChange(true);
          }
        }
        canvas.style.cursor = nextId ? 'pointer' : 'default';
      }

      function openCompositionById(compId) {
        if (!compId) return;
        var entry = siteEntryMap[compId];
        if (!entry) return;
        if (entry.id === 'travel' && entry.href) {
          window.open(entry.href, '_blank', 'noopener,noreferrer');
        } else if (modal) {
          modal.openCardPreview(entry);
        }
      }

      window.addEventListener('pointermove', function (ev) {
        if (modal && modal.isOpen()) return;
        if (ev.target !== canvas && ev.target.closest && ev.target.closest('[data-ui-overlay="true"]')) {
          setHovered(null);
          return;
        }
        updatePointerFromClient(ev.clientX, ev.clientY);
        if (ev.pointerType !== 'touch') {
          setHovered(pickComposition());
        }
      }, { passive: true });

      window.addEventListener('pointerleave', function () {
        pointerActive = false;
        setHovered(null);
      });

      canvas.addEventListener('wheel', function (ev) {
        if (modal && modal.isOpen()) return;
        ev.preventDefault();
        var delta = ev.deltaY;
        if (ev.deltaMode === 1) delta *= 32;
        else if (ev.deltaMode === 2) delta *= window.innerHeight;
        state.scrollTarget = IR.clamp(state.scrollTarget + delta * 0.00125, 0, 1);
        if (!state.hasScrolled && state.scrollTarget > 0.02) {
          state.hasScrolled = true;
        }
      }, { passive: false });

      // Touch drag (scroll) + tap (open composition)
      var touchStartY = 0;
      var touchStartX = 0;
      var touchStartScroll = 0;
      var touchMoved = false;
      var isTouching = false;

      canvas.addEventListener('touchstart', function (ev) {
        if (modal && modal.isOpen()) return;
        if (ev.touches.length !== 1) return;
        isTouching = true;
        touchMoved = false;
        touchStartX = ev.touches[0].clientX;
        touchStartY = ev.touches[0].clientY;
        touchStartScroll = state.scrollTarget;
        updatePointerFromClient(touchStartX, touchStartY);
      }, { passive: true });

      canvas.addEventListener('touchmove', function (ev) {
        if (!isTouching || ev.touches.length !== 1) return;
        if (modal && modal.isOpen()) return;
        var dx = ev.touches[0].clientX - touchStartX;
        var dy = ev.touches[0].clientY - touchStartY;
        if (Math.hypot(dx, dy) > 8) touchMoved = true;
        ev.preventDefault();
        state.scrollTarget = IR.clamp(touchStartScroll - dy * 0.0028, 0, 1);
        updatePointerFromClient(ev.touches[0].clientX, ev.touches[0].clientY);
        if (!state.hasScrolled && Math.abs(dy) > 10) {
          state.hasScrolled = true;
        }
      }, { passive: false });

      canvas.addEventListener('touchend', function (ev) {
        if (!isTouching) return;
        isTouching = false;
        if (!touchMoved && !(modal && modal.isOpen())) {
          var hitId = pickComposition();
          if (hitId) openCompositionById(hitId);
        }
      }, { passive: true });

      canvas.addEventListener('click', function (ev) {
        if (modal && modal.isOpen()) return;
        if (touchMoved) {
          touchMoved = false;
          return;
        }
        updatePointerFromClient(ev.clientX, ev.clientY);
        var hitId = pickComposition();
        if (hitId) openCompositionById(hitId);
      });

      window.addEventListener('keydown', function (ev) {
        if (modal && modal.isOpen()) return;
        if (ev.target && (ev.target.tagName === 'INPUT' || ev.target.tagName === 'TEXTAREA')) return;
        if (ev.key === 'r' || ev.key === 'R') {
          setRobotVisible(!state.robotVisible);
        } else if (ev.key === 'Home' || ev.key === '0') {
          resetScroll();
        }
      });

      window.addEventListener('resize', updateViewportLayout);

      // -----------------------------------------------------------------------
      // Spatial Continuum Motion Loop + Per-Frame Raycaster Bending
      // -----------------------------------------------------------------------
      var motion = IR.createSpatialMotionState([0.42, 0.28, -0.74, 0.36]);
      var lastTs = performance.now();
      var elapsed = 0;

      updateViewportLayout();
      applyScrollTransforms(0);
      emitState();

      function computeRobotGoal(t) {
        if (state.motionMode === 'mouse' && pointerActive) {
          raycaster.setFromCamera(pointerNDC, camera);
          if (raycaster.ray.intersectPlane(targetPlane, hitWorldPt)) {
            hoverGoal3D.x = IR.clamp(hitWorldPt.x, -0.58, 0.58);
            hoverGoal3D.y = IR.clamp(hitWorldPt.y, 0.28, 0.90);
            hoverGoal3D.z = 0.04 + 0.14 * Math.sin(t * 0.45);
            return hoverGoal3D;
          }
        }
        // Sculptural gallery idle path weaving cleanly between Travel's open window & Notes's white arc
        return {
          x: 0.34 * Math.sin(t * 0.58) + 0.10 * Math.cos(t * 1.15),
          y: 0.62 + 0.16 * Math.sin(t * 0.43 + 0.8),
          z: 0.14 * Math.cos(t * 0.51) + 0.02
        };
      }

      function animate(now) {
        requestAnimationFrame(animate);
        var dt = IR.clamp((now - lastTs) * 0.001, 0.001, 0.05);
        lastTs = now;
        elapsed += dt;

        // Smooth inertial differential scroll
        var kScroll = 1.0 - Math.exp(-9.0 * dt);
        state.scrollCurrent += (state.scrollTarget - state.scrollCurrent) * kScroll;
        if (Math.abs(state.scrollTarget - state.scrollCurrent) < 0.0002) {
          state.scrollCurrent = state.scrollTarget;
        }
        applyScrollTransforms(state.scrollCurrent);

        // Per-frame Raycaster hover refresh during scroll motion
        if (pointerActive && !isTouching && !(modal && modal.isOpen())) {
          setHovered(pickComposition());
        }

        // True 3D robot kinematics & plane clearance
        if (state.robotVisible) {
          var rawGoal = computeRobotGoal(elapsed);
          var sol = IR.solveSpatialIK(rawGoal.x, rawGoal.y, rawGoal.z, motion.targetU);
          var safeGoal = IR.enforcePlaneClearance(sol, rawGoal, clearancePlanes);
          IR.stepSpatialMotion(motion, dt, safeGoal);
          robot.update(motion.u[0], motion.u[1], motion.u[2], motion.u[3], elapsed);
        }

        renderer.render(scene, camera);
      }

      requestAnimationFrame(animate);

      // Expose clean debug/state hook without polluting global namespace excessively
      window.__KLEIN_HORIZON_STATE__ = getCurrentStatePayload;
    })();
