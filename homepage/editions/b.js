(function () {
      'use strict';

      var IR = window.IndustrialRobot;
      if (!window.THREE || !IR) {
        var fb = document.getElementById('webgl-fallback');
        if (fb) fb.classList.add('is-visible');
        return;
      }

      var SWISS_FONT = '"Helvetica Neue", "Helvetica", "Arial", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';
      var VERMILION = '#E62010';
      var BLACK = '#000000';
      var WHITE = '#FFFFFF';

      var FRONT_Z = 0.46;
      var REAR_Z = -0.56;
      var TABLE_W = 2.7;
      var TABLE_Z_MIN = -1.55;
      var TABLE_Z_MAX = 0.76;

      // Canonical state
      var state = {
        preset: 'dark-titanium',
        mode: 'mouse', // 'mouse' | 'auto'
        robotVisible: true,
        scrollTarget: 0,
        scrollCurrent: 0,
        hoveredId: null,
        activeFrontId: 'travel'
      };

      var canvas = document.getElementById('poster-canvas');
      var scrollTickEl = document.getElementById('scroll-rail-tick');
      var robotToggleBtn = document.querySelector('[data-toggle-robot]');

      // Renderer initialization
      var renderer;
      try {
        renderer = new THREE.WebGLRenderer({
          canvas: canvas,
          antialias: true,
          alpha: false,
          powerPreference: 'high-performance'
        });
      } catch (err) {
        var fbEl = document.getElementById('webgl-fallback');
        if (fbEl) fbEl.classList.add('is-visible');
        return;
      }

      renderer.setClearColor(0xffffff, 1.0);
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(window.innerWidth, window.innerHeight, false);
      renderer.outputEncoding = THREE.sRGBEncoding;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.06;
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.localClippingEnabled = true;

      var scene = new THREE.Scene();
      scene.background = new THREE.Color(0xffffff);

      var camera = new THREE.PerspectiveCamera(34, window.innerWidth / window.innerHeight, 0.08, 40);
      camera.position.set(0, 0.65, 2.38);
      var lookTarget = new THREE.Vector3(0, 0.46, -0.04);
      camera.lookAt(lookTarget);

      // Spatial clipping plane: every geometric poster module slices cleanly out of y = 0.001
      var clipPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.001);

      // Hyper-real studio environment & monochrome directional lighting rig for PBR titanium robot
      var envRT = IR.createIndustrialEnv(THREE, renderer, 'light');
      scene.environment = envRT.texture;
      var lightRig = IR.createRobotLightRig(THREE, scene, 'light');

      // -----------------------------------------------------------------------
      // 1. Pure #FFFFFF Tabletop with fwidth Anti-Aliased Black Hairline Grid
      // -----------------------------------------------------------------------
      var tabletopDepth = TABLE_Z_MAX - TABLE_Z_MIN;
      var tabletopCenterZ = (TABLE_Z_MIN + TABLE_Z_MAX) * 0.5;

      var gridGeo = new THREE.PlaneGeometry(TABLE_W, tabletopDepth, 1, 1);
      gridGeo.rotateX(-Math.PI * 0.5);

      var gridMat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        toneMapped: false,
        extensions: { derivatives: true },
        uniforms: {
          uCell: { value: 0.225 },
          uHalfW: { value: TABLE_W * 0.5 },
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
          'uniform float uCell;',
          'uniform float uHalfW;',
          'uniform float uZMin;',
          'uniform float uZMax;',
          'varying vec3 vWorldPos;',
          'void main() {',
          '  vec2 coord = vWorldPos.xz / uCell;',
          '  vec2 grid = abs(fract(coord - 0.5) - 0.5) / max(fwidth(coord), vec2(0.0005));',
          '  float line = 1.0 - min(min(grid.x, grid.y), 1.0);',
          '  float borderX = 1.0 - clamp(abs(abs(vWorldPos.x) - uHalfW) / max(fwidth(vWorldPos.x), 0.0005), 0.0, 1.0);',
          '  float borderZ0 = 1.0 - clamp(abs(vWorldPos.z - uZMin) / max(fwidth(vWorldPos.z), 0.0005), 0.0, 1.0);',
          '  float borderZ1 = 1.0 - clamp(abs(vWorldPos.z - uZMax) / max(fwidth(vWorldPos.z), 0.0005), 0.0, 1.0);',
          '  float edgeLine = max(borderX, max(borderZ0, borderZ1));',
          '  float ink = max(line, edgeLine * 1.15);',
          '  float farFade = smoothstep(uZMin, -0.92, vWorldPos.z);',
          '  float alpha = clamp(ink * 0.18 * farFade, 0.0, 0.24);',
          '  if (alpha < 0.004) discard;',
          '  gl_FragColor = vec4(0.0, 0.0, 0.0, alpha);',
          '}'
        ].join('\n')
      });

      var gridMesh = new THREE.Mesh(gridGeo, gridMat);
      gridMesh.position.set(0, 0.0, tabletopCenterZ);
      gridMesh.renderOrder = -2;
      scene.add(gridMesh);

      // Pure transparent shadow catcher on white tabletop for subtle physical grounding
      var shadowMat = new THREE.ShadowMaterial({ opacity: 0.13, color: 0x000000 });
      var shadowPlane = new THREE.Mesh(gridGeo, shadowMat);
      shadowPlane.position.set(0, 0.0003, tabletopCenterZ);
      shadowPlane.receiveShadow = true;
      shadowPlane.renderOrder = -1;
      scene.add(shadowPlane);

      // Flat crisp concentric calibration circle at robot plinth (0, 0, 0)
      var calibGroup = new THREE.Group();
      calibGroup.position.set(0, 0.0008, 0);
      scene.add(calibGroup);

      function makeFlatMat(hex, opacity, useClip) {
        return new THREE.MeshBasicMaterial({
          color: hex,
          side: THREE.DoubleSide,
          transparent: opacity !== undefined && opacity < 1,
          opacity: opacity !== undefined ? opacity : 1,
          toneMapped: false,
          depthWrite: opacity === undefined || opacity >= 1,
          clippingPlanes: useClip ? [clipPlane] : null
        });
      }

      function addTableRing(innerR, outerR, opacity) {
        var rGeo = new THREE.RingGeometry(innerR, outerR, 96);
        rGeo.rotateX(-Math.PI * 0.5);
        var mesh = new THREE.Mesh(rGeo, makeFlatMat(0x000000, opacity, false));
        calibGroup.add(mesh);
        return mesh;
      }

      addTableRing(0.112, 0.1155, 0.92);
      addTableRing(0.172, 0.1745, 0.42);
      addTableRing(0.232, 0.234, 0.22);

      // 4 orthogonal Swiss crosshair ticks around calibration plate
      var tickGeoH = new THREE.PlaneGeometry(0.036, 0.0028);
      tickGeoH.rotateX(-Math.PI * 0.5);
      var tickGeoV = new THREE.PlaneGeometry(0.0028, 0.036);
      tickGeoV.rotateX(-Math.PI * 0.5);
      var tickMatBlack = makeFlatMat(0x000000, 0.85, false);

      var tLeft = new THREE.Mesh(tickGeoH, tickMatBlack);
      tLeft.position.set(-0.194, 0, 0);
      calibGroup.add(tLeft);

      var tRight = new THREE.Mesh(tickGeoH, tickMatBlack);
      tRight.position.set(0.194, 0, 0);
      calibGroup.add(tRight);

      var tBack = new THREE.Mesh(tickGeoV, tickMatBlack);
      tBack.position.set(0, 0, -0.194);
      calibGroup.add(tBack);

      // Single crisp vermilion front-datum registration tick on calibration circle
      var frontDotGeo = new THREE.PlaneGeometry(0.005, 0.026);
      frontDotGeo.rotateX(-Math.PI * 0.5);
      var frontCalibTick = new THREE.Mesh(frontDotGeo, makeFlatMat(0xe62010, 1, false));
      frontCalibTick.position.set(0, 0.0002, 0.128);
      calibGroup.add(frontCalibTick);

      // Front & Rear Structural Datum Rules (razor-sharp 1px #000000, zero glow)
      var datumRuleGeo = new THREE.PlaneGeometry(TABLE_W, 0.0046);
      datumRuleGeo.rotateX(-Math.PI * 0.5);
      var datumRuleMat = makeFlatMat(0x000000, 1, false);

      var frontDatumLine = new THREE.Mesh(datumRuleGeo, datumRuleMat);
      frontDatumLine.position.set(0, 0.0011, FRONT_Z);
      frontDatumLine.renderOrder = 1;
      scene.add(frontDatumLine);

      var rearDatumLine = new THREE.Mesh(datumRuleGeo, datumRuleMat);
      rearDatumLine.position.set(0, 0.0011, REAR_Z);
      rearDatumLine.renderOrder = 1;
      scene.add(rearDatumLine);

      // Pure Swiss Vermilion #E62010 active registration tick gliding along the front datum
      var activeTickGeo = new THREE.PlaneGeometry(0.22, 0.011);
      activeTickGeo.rotateX(-Math.PI * 0.5);
      var activeFrontTick = new THREE.Mesh(activeTickGeo, makeFlatMat(0xe62010, 1, false));
      activeFrontTick.position.set(0.48, 0.0015, FRONT_Z);
      activeFrontTick.renderOrder = 2;
      scene.add(activeFrontTick);

      // Subtle black anchor ticks on rear datum under Research & Music
      var rearAnchorGeo = new THREE.PlaneGeometry(0.08, 0.0085);
      rearAnchorGeo.rotateX(-Math.PI * 0.5);
      var rearTickResearch = new THREE.Mesh(rearAnchorGeo, datumRuleMat);
      rearTickResearch.position.set(-0.58, 0.0014, REAR_Z);
      scene.add(rearTickResearch);
      var rearTickMusic = new THREE.Mesh(rearAnchorGeo, datumRuleMat);
      rearTickMusic.position.set(0.68, 0.0014, REAR_Z);
      scene.add(rearTickMusic);

      // -----------------------------------------------------------------------
      // 2. Hyper-Real Dark Titanium Continuum Robot (fixed base at 0, 0, 0)
      // -----------------------------------------------------------------------
      var robot = IR.buildRobotAssembly(THREE, state.preset, 'light');
      robot.root.position.set(0, 0, 0);
      scene.add(robot.root);

      var motionState = IR.createSpatialMotionState([0.42, 0.16, -0.78, 0.30]);
      robot.update(motionState.u[0], motionState.u[1], motionState.u[2], motionState.u[3], 0);

      // -----------------------------------------------------------------------
      // 3. Vector-Sharp Canvas Texture Generators (Strict save/restore)
      // -----------------------------------------------------------------------
      var maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy ? renderer.capabilities.getMaxAnisotropy() : 4);

      function makeCrispTexture(drawFn, width, height) {
        var cvs = document.createElement('canvas');
        cvs.width = width;
        cvs.height = height;
        var ctx = cvs.getContext('2d');
        ctx.clearRect(0, 0, width, height);
        ctx.save();
        drawFn(ctx, width, height);
        ctx.restore();
        var tex = new THREE.CanvasTexture(cvs);
        tex.encoding = THREE.sRGBEncoding;
        tex.anisotropy = maxAniso;
        tex.generateMipmaps = true;
        tex.minFilter = THREE.LinearMipmapLinearFilter;
        tex.magFilter = THREE.LinearFilter;
        tex.needsUpdate = true;
        return tex;
      }

      function makeClippedTexMat(tex, transparent, renderOrder) {
        var m = new THREE.MeshBasicMaterial({
          map: tex,
          transparent: Boolean(transparent),
          side: THREE.DoubleSide,
          toneMapped: false,
          depthWrite: !transparent,
          clippingPlanes: [clipPlane]
        });
        m._baseOrder = renderOrder || 0;
        return m;
      }

      function findEntry(id) {
        for (var i = 0; i < IR.SITE_ENTRIES.length; i++) {
          if (IR.SITE_ENTRIES[i].id === id) return IR.SITE_ENTRIES[i];
        }
        return { id: id, en: id.toUpperCase(), zh: id, desc: '' };
      }

      // -----------------------------------------------------------------------
      // 4. Five Distinct Bauhaus / Swiss Geometric Modules (Zero Repeated Cards)
      // -----------------------------------------------------------------------
      var modules = [];
      var hitMeshes = [];

      function registerModule(def) {
        def.group = new THREE.Group();
        def.group.name = 'SwissModule_' + def.id;
        def.group.position.set(def.baseX, def.yStart, def.z);
        scene.add(def.group);

        var hitGeo = new THREE.PlaneGeometry(def.hitW, def.hitH);
        var hitMat = new THREE.MeshBasicMaterial({
          transparent: true,
          opacity: 0,
          depthWrite: false,
          side: THREE.DoubleSide,
          clippingPlanes: [clipPlane]
        });
        var hitMesh = new THREE.Mesh(hitGeo, hitMat);
        hitMesh.position.set(def.hitOffsetX || 0, def.hitOffsetY, 0.004);
        hitMesh.userData.moduleId = def.id;
        def.group.add(hitMesh);
        def.hitMesh = hitMesh;
        hitMeshes.push(hitMesh);

        def.entry = findEntry(def.id);
        def.curY = def.yStart;
        def.curX = def.baseX;
        def.curScale = 1.0;
        modules.push(def);
        return def;
      }

      // ---- 1) TRAVEL (Front +0.46, x = +0.48): Open Swiss Circle Ring (r = 0.22) + Bold Vermilion Anchor Bar ----
      var travelMod = registerModule({
        id: 'travel',
        layer: 'front',
        z: FRONT_Z,
        baseX: 0.48,
        w: 0.44,
        h: 0.60,
        yStart: 0.24,
        yEnd: 1.12,
        hitW: 0.46,
        hitH: 0.62,
        hitOffsetY: 0.30,
        clearPad: 1.02,
        tickW: 0.22
      });

      var travelRingMat = makeFlatMat(0x000000, 1, true);
      var travelRingGeo = new THREE.RingGeometry(0.209, 0.220, 96);
      var travelRingMesh = new THREE.Mesh(travelRingGeo, travelRingMat);
      travelRingMesh.position.set(0, 0.38, 0);
      travelRingMesh.renderOrder = 3;
      travelMod.group.add(travelRingMesh);

      // Subtle Swiss registration crosshairs on the circle ring (12/3/9 o'clock)
      var ringTickMat = makeFlatMat(0x000000, 1, true);
      var rTickV = new THREE.Mesh(new THREE.PlaneGeometry(0.0038, 0.026), ringTickMat);
      rTickV.position.set(0, 0.594, 0.0005);
      travelMod.group.add(rTickV);
      var rTickL = new THREE.Mesh(new THREE.PlaneGeometry(0.022, 0.0038), ringTickMat);
      rTickL.position.set(-0.214, 0.38, 0.0005);
      travelMod.group.add(rTickL);
      var rTickR = new THREE.Mesh(new THREE.PlaneGeometry(0.022, 0.0038), ringTickMat);
      rTickR.position.set(0.214, 0.38, 0.0005);
      travelMod.group.add(rTickR);

      // Pure Swiss stem linking the circle ring cleanly down to the type datum
      var stemMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.0046, 0.014), ringTickMat);
      stemMesh.position.set(0, 0.165, 0.0005);
      travelMod.group.add(stemMesh);

      // Vermilion inner accent arc appearing crisply on hover inside circle
      var travelHoverRingMat = makeFlatMat(0xe62010, 0, true);
      var travelHoverRing = new THREE.Mesh(new THREE.RingGeometry(0.195, 0.202, 96), travelHoverRingMat);
      travelHoverRing.position.set(0, 0.38, 0.0008);
      travelHoverRing.renderOrder = 3;
      travelMod.group.add(travelHoverRing);

      // Flush-left Swiss grotesque label block (pure #FFFFFF matte type strip + solid #E62010 anchor bar, zero decorative numbers)
      var travelTypeTex = makeCrispTexture(function (ctx, W, H) {
        // Pure tight white strip behind letters so copy stays razor-sharp
        ctx.fillStyle = WHITE;
        ctx.fillRect(0, 0, W, Math.round(H * 0.69));

        // Top crisp hairline
        ctx.fillStyle = BLACK;
        ctx.fillRect(0, 0, W, 6);

        ctx.save();
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.font = '700 36px ' + SWISS_FONT;
        ctx.fillStyle = BLACK;
        ctx.fillText('Travel', 2, 20);

        // Bold title
        ctx.font = '700 84px ' + SWISS_FONT;
        ctx.fillStyle = BLACK;
        ctx.fillText('旅行地图', 0, 68);

        // Quiet descriptor
        ctx.font = '500 34px ' + SWISS_FONT;
        ctx.fillStyle = '#222222';
        ctx.fillText('行程规划 · 路线编辑 · 多人协作', 2, 168);
        ctx.restore();

        // Solid zero-radius Swiss Vermilion anchor bar
        var barY = Math.round(H * 0.70);
        var barH = H - barY;
        var barW = Math.round(W * 0.58);
        ctx.fillStyle = VERMILION;
        ctx.fillRect(0, barY, barW, barH);

        ctx.save();
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.font = '700 42px ' + SWISS_FONT;
        ctx.fillStyle = WHITE;
        ctx.fillText('登录使用  ↗', 30, barY + barH * 0.52);
        ctx.restore();
      }, 920, 336);

      var travelTypeMesh = new THREE.Mesh(
        new THREE.PlaneGeometry(0.44, 0.16),
        makeClippedTexMat(travelTypeTex, true, 4)
      );
      travelTypeMesh.position.set(0, 0.08, 0.0012);
      travelTypeMesh.renderOrder = 4;
      travelMod.group.add(travelTypeMesh);

      // ---- 2) NOTES (Front +0.46, x = -0.52): Asymmetric Open 1px Black Swiss Grid Frame (0.42 × 0.36) ----
      var notesMod = registerModule({
        id: 'notes',
        layer: 'front',
        z: FRONT_Z,
        baseX: -0.52,
        w: 0.42,
        h: 0.36,
        yStart: 0.06,
        yEnd: 0.58,
        hitW: 0.44,
        hitH: 0.38,
        hitOffsetY: 0.18,
        clearPad: 1.0,
        tickW: 0.21
      });

      var notesFrameMat = makeFlatMat(0x000000, 1, true);
      var fW = 0.42, fH = 0.36, stroke = 0.0052, hair = 0.0034;
      var goldenY = fH * 0.54; // 0.194 — crisp open transparent lower Swiss frame

      function addBar(grp, x, y, w, h, mat, zOff) {
        var mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
        mesh.position.set(x, y, zOff || 0);
        mesh.renderOrder = 3;
        grp.add(mesh);
        return mesh;
      }

      // Outer razor-sharp 0px frame (transparent interior!)
      addBar(notesMod.group, 0, stroke * 0.5, fW, stroke, notesFrameMat);
      addBar(notesMod.group, 0, fH - stroke * 0.5, fW, stroke, notesFrameMat);
      addBar(notesMod.group, -fW * 0.5 + stroke * 0.5, fH * 0.5, stroke, fH, notesFrameMat);
      addBar(notesMod.group, fW * 0.5 - stroke * 0.5, fH * 0.5, stroke, fH, notesFrameMat);
      // ONE Swiss interior hairline dividing header band from open lower space
      addBar(notesMod.group, 0, goldenY, fW, hair, notesFrameMat);

      var notesHeaderTex = makeCrispTexture(function (ctx, W, H) {
        // Tight white matte knockout strictly inside upper text band so lower 54% stays 100% open & transparent
        ctx.fillStyle = WHITE;
        ctx.fillRect(0, 0, W, H);

        ctx.save();
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.font = '700 108px ' + SWISS_FONT;
        ctx.fillStyle = BLACK;
        ctx.fillText('Notes', 32, 34);

        ctx.font = '700 62px ' + SWISS_FONT;
        ctx.fillStyle = BLACK;
        ctx.fillText('个人知识库', 34, 174);

        ctx.font = '500 34px ' + SWISS_FONT;
        ctx.fillStyle = '#333333';
        ctx.fillText('方法推导 · 笔记沉淀', 34, 266);
        ctx.restore();
      }, 920, 358);

      var notesHeaderMesh = new THREE.Mesh(
        new THREE.PlaneGeometry(fW - stroke * 2, fH - goldenY - stroke - 0.002),
        makeClippedTexMat(notesHeaderTex, false, 4)
      );
      notesHeaderMesh.position.set(0, goldenY + (fH - goldenY - stroke) * 0.5 + 0.001, 0.001);
      notesHeaderMesh.renderOrder = 4;
      notesMod.group.add(notesHeaderMesh);

      // Hover signal bar for Notes
      var notesHoverBarMat = makeFlatMat(0xe62010, 0, true);
      var notesHoverBar = addBar(notesMod.group, 0, fH - 0.004, fW, 0.008, notesHoverBarMat, 0.002);
      notesHoverBar.renderOrder = 5;

      // ---- 3) TOOLS (Front +0.46, x = +0.44): Pure #E62010 Vermilion Horizontal Swiss Bar (0.50 × 0.21) ----
      var toolsMod = registerModule({
        id: 'tools',
        layer: 'front',
        z: FRONT_Z,
        baseX: 0.44,
        w: 0.50,
        h: 0.21,
        yStart: -0.24,
        yEnd: 0.22,
        hitW: 0.52,
        hitH: 0.23,
        hitOffsetY: 0.105,
        clearPad: 1.02,
        tickW: 0.25
      });

      var toolsTex = makeCrispTexture(function (ctx, W, H) {
        ctx.fillStyle = VERMILION;
        ctx.fillRect(0, 0, W, H);

        ctx.save();
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.font = '700 132px ' + SWISS_FONT;
        ctx.fillStyle = WHITE;
        ctx.fillText('Tools', 42, 42);

        ctx.font = '700 66px ' + SWISS_FONT;
        ctx.fillStyle = WHITE;
        ctx.fillText('个人工具', 44, 214);

        ctx.font = '500 34px ' + SWISS_FONT;
        ctx.fillStyle = 'rgba(255,255,255,0.92)';
        ctx.fillText('日常效率 · 私人工作台', 44, 314);
        ctx.restore();

        // Single architectural white rule inside vermilion bar
        ctx.fillStyle = 'rgba(255,255,255,0.88)';
        ctx.fillRect(W - 184, H - 56, 138, 4);
      }, 1000, 420);

      var toolsMesh = new THREE.Mesh(
        new THREE.PlaneGeometry(0.50, 0.21),
        makeClippedTexMat(toolsTex, false, 3)
      );
      toolsMesh.position.set(0, 0.105, 0);
      toolsMesh.renderOrder = 3;
      toolsMod.group.add(toolsMesh);

      var toolsHoverMat = makeFlatMat(0x000000, 0, true);
      var toolsHoverBar = addBar(toolsMod.group, 0, 0.005, 0.50, 0.010, toolsHoverMat, 0.0015);
      toolsHoverBar.renderOrder = 4;

      // ---- 4) RESEARCH (Rear -0.56, x = -0.58): Monumental Solid #000000 Black Square (0.48 × 0.48) ----
      var researchMod = registerModule({
        id: 'research',
        layer: 'back',
        z: REAR_Z,
        baseX: -0.58,
        w: 0.48,
        h: 0.48,
        yStart: 0.46,
        yEnd: 1.34,
        hitW: 0.50,
        hitH: 0.50,
        hitOffsetY: 0.24,
        clearPad: 1.0,
        tickW: 0.12
      });

      var researchTex = makeCrispTexture(function (ctx, W, H) {
        ctx.fillStyle = BLACK;
        ctx.fillRect(0, 0, W, H);

        // Oversized museum-scale Swiss display title upper-left
        ctx.save();
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.font = '700 186px ' + SWISS_FONT;
        ctx.fillStyle = WHITE;
        ctx.fillText('Research', 48, 62, W - 96);
        ctx.restore();

        // Crisp architectural white Swiss datum rule separating display title from bottom anchor
        ctx.fillStyle = WHITE;
        ctx.fillRect(48, 616, W - 96, 4);

        // Bold bottom-anchored Chinese research title & descriptor
        ctx.save();
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.font = '700 84px ' + SWISS_FONT;
        ctx.fillStyle = WHITE;
        ctx.fillText('连续体机器人研究', 48, 672, W - 96);

        ctx.font = '500 42px ' + SWISS_FONT;
        ctx.fillStyle = 'rgba(255,255,255,0.88)';
        ctx.fillText('空间运动学 · 多骨架构型', 48, 804, W - 96);
        ctx.restore();
      }, 960, 960);

      var researchMesh = new THREE.Mesh(
        new THREE.PlaneGeometry(0.48, 0.48),
        makeClippedTexMat(researchTex, false, 1)
      );
      researchMesh.position.set(0, 0.24, 0);
      researchMesh.renderOrder = 1;
      researchMod.group.add(researchMesh);

      var researchHoverMat = makeFlatMat(0xe62010, 0, true);
      var researchHoverBar = addBar(researchMod.group, 0, 0.473, 0.48, 0.014, researchHoverMat, 0.0012);
      researchHoverBar.renderOrder = 2;

      // ---- 5) MUSIC (Rear -0.56, x = +0.68): Solid #000000 Geometric Semicircle Arch (r = 0.24) ----
      var musicMod = registerModule({
        id: 'music',
        layer: 'back',
        z: REAR_Z,
        baseX: 0.68,
        w: 0.48,
        h: 0.24,
        yStart: -0.25,
        yEnd: 0.50,
        hitW: 0.48,
        hitH: 0.24,
        hitOffsetY: 0.12,
        clearPad: 1.0,
        tickW: 0.12
      });

      var musicTex = makeCrispTexture(function (ctx, W, H) {
        // Clip strictly to pure upper semicircle arch
        ctx.beginPath();
        ctx.arc(W * 0.5, H, W * 0.5, Math.PI, 0, false);
        ctx.closePath();
        ctx.fillStyle = BLACK;
        ctx.fill();

        ctx.save();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.font = '700 112px ' + SWISS_FONT;
        ctx.fillStyle = WHITE;
        ctx.fillText('Music', W * 0.5, 134);

        ctx.font = '700 68px ' + SWISS_FONT;
        ctx.fillStyle = WHITE;
        ctx.fillText('音乐', W * 0.5, 278);

        ctx.font = '500 34px ' + SWISS_FONT;
        ctx.fillStyle = 'rgba(255,255,255,0.88)';
        ctx.fillText('声景探索 · 听觉节律', W * 0.5, 388);
        ctx.restore();
      }, 960, 480);

      var musicMesh = new THREE.Mesh(
        new THREE.PlaneGeometry(0.48, 0.24),
        makeClippedTexMat(musicTex, true, 1)
      );
      musicMesh.position.set(0, 0.12, 0);
      musicMesh.renderOrder = 1;
      musicMod.group.add(musicMesh);

      var musicHoverMat = makeFlatMat(0xe62010, 0, true);
      var musicHoverBar = addBar(musicMod.group, 0, 0.006, 0.48, 0.012, musicHoverMat, 0.0012);
      musicHoverBar.renderOrder = 2;

      var hoverVisuals = {
        travel: function (active) {
          travelHoverRingMat.opacity = active ? 0.92 : 0;
        },
        notes: function (active) {
          notesHoverBarMat.opacity = active ? 1 : 0;
        },
        tools: function (active) {
          toolsHoverMat.opacity = active ? 1 : 0;
        },
        research: function (active) {
          researchHoverMat.opacity = active ? 1 : 0;
        },
        music: function (active) {
          musicHoverMat.opacity = active ? 1 : 0;
        }
      };

      // -----------------------------------------------------------------------
      // 5. Responsive Desktop / Mobile (390×844) Layout & Framing
      // -----------------------------------------------------------------------
      var currentXScale = 1.0;
      var currentMScale = 1.0;

      function applyResponsiveLayout() {
        var w = window.innerWidth || 1280;
        var h = window.innerHeight || 720;
        var aspect = w / Math.max(1, h);

        camera.aspect = aspect;
        if (aspect < 0.85) {
          camera.fov = 38;
          camera.position.set(0, 0.68, 3.12);
          lookTarget.set(0, 0.44, -0.04);
          currentXScale = IR.lerp(0.46, 0.84, IR.clamp((aspect - 0.45) / 0.40, 0, 1));
          currentMScale = IR.lerp(0.72, 0.94, IR.clamp((aspect - 0.45) / 0.40, 0, 1));
        } else {
          camera.fov = 34;
          camera.position.set(0, 0.65, 2.38);
          lookTarget.set(0, 0.46, -0.04);
          currentXScale = IR.clamp(0.86 + (aspect - 0.85) * 0.30, 0.86, 1.0);
          currentMScale = IR.clamp(0.92 + (aspect - 0.85) * 0.16, 0.92, 1.0);
        }

        camera.lookAt(lookTarget);
        camera.updateProjectionMatrix();

        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        renderer.setSize(w, h, false);

        for (var i = 0; i < modules.length; i++) {
          var m = modules[i];
          m.curX = m.baseX * currentXScale;
          m.curScale = currentMScale;
          m.group.scale.set(currentMScale, currentMScale, 1);
          m.group.position.x = m.curX;
        }
      }

      applyResponsiveLayout();
      window.addEventListener('resize', applyResponsiveLayout);

      // -----------------------------------------------------------------------
      // 6. Scroll Choreography, Pointer / Touch Raycasting & Module Interaction
      // -----------------------------------------------------------------------
      var modal = IR.createModalController({ theme: 'light' });

      var pointerNDC = new THREE.Vector2(0, 0);
      var pointerActive = false;
      var pointerDownX = 0;
      var pointerDownY = 0;
      var touchStartY = 0;
      var touchStartScroll = 0;
      var isTouching = false;
      var touchMoved = false;

      var raycaster = new THREE.Raycaster();
      var aimPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0.02);
      var aimHit = new THREE.Vector3(0.20, 0.54, -0.02);
      var activeTickX = travelMod.curX;

      function updatePointerNDC(clientX, clientY) {
        var rect = canvas.getBoundingClientRect();
        pointerNDC.x = ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
        pointerNDC.y = -((clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1;
      }

      function pickModule() {
        raycaster.setFromCamera(pointerNDC, camera);
        var hits = raycaster.intersectObjects(hitMeshes, false);
        for (var i = 0; i < hits.length; i++) {
          var hitObj = hits[i].object;
          var pt = hits[i].point;
          if (pt.y > 0.002) {
            return hitObj.userData.moduleId || null;
          }
        }
        return null;
      }

      function activateModule(id) {
        if (!id) return;
        for (var i = 0; i < modules.length; i++) {
          if (modules[i].id === id) {
            var mod = modules[i];
            if (mod.id === 'travel' && mod.entry && mod.entry.href) {
              window.open(mod.entry.href, '_blank', 'noopener,noreferrer');
            } else if (modal) {
              modal.openCardPreview(mod.entry);
            }
            return;
          }
        }
      }

      function isOverlayTarget(ev) {
        return Boolean(ev && ev.target && ev.target.closest && ev.target.closest('[data-ui-overlay]'));
      }

      window.addEventListener('wheel', function (ev) {
        if (modal && modal.isOpen()) return;
        if (isOverlayTarget(ev)) return;
        ev.preventDefault();
        var delta = ev.deltaY * (ev.deltaMode === 1 ? 0.028 : 0.00072);
        state.scrollTarget = IR.clamp(state.scrollTarget + delta, 0, 1);
      }, { passive: false });

      window.addEventListener('pointermove', function (ev) {
        if (modal && modal.isOpen()) return;
        pointerActive = true;
        updatePointerNDC(ev.clientX, ev.clientY);
      }, { passive: true });

      window.addEventListener('pointerdown', function (ev) {
        if (modal && modal.isOpen()) return;
        if (isOverlayTarget(ev)) return;
        pointerDownX = ev.clientX;
        pointerDownY = ev.clientY;
        pointerActive = true;
        updatePointerNDC(ev.clientX, ev.clientY);
      }, { passive: true });

      window.addEventListener('pointerup', function (ev) {
        if (modal && modal.isOpen()) return;
        if (ev.pointerType === 'touch') return;
        if (isOverlayTarget(ev)) return;
        var dist = Math.hypot(ev.clientX - pointerDownX, ev.clientY - pointerDownY);
        if (dist < 8) {
          updatePointerNDC(ev.clientX, ev.clientY);
          var picked = pickModule();
          if (picked) activateModule(picked);
        }
      }, { passive: true });

      window.addEventListener('touchstart', function (ev) {
        if (modal && modal.isOpen()) return;
        if (isOverlayTarget(ev)) return;
        if (!ev.touches || !ev.touches.length) return;
        var t = ev.touches[0];
        isTouching = true;
        touchMoved = false;
        pointerDownX = t.clientX;
        pointerDownY = t.clientY;
        touchStartY = t.clientY;
        touchStartScroll = state.scrollTarget;
        pointerActive = true;
        updatePointerNDC(t.clientX, t.clientY);
      }, { passive: true });

      window.addEventListener('touchmove', function (ev) {
        if (!isTouching || (modal && modal.isOpen())) return;
        if (!ev.touches || !ev.touches.length) return;
        var t = ev.touches[0];
        updatePointerNDC(t.clientX, t.clientY);
        var dy = touchStartY - t.clientY;
        if (Math.hypot(t.clientX - pointerDownX, t.clientY - pointerDownY) > 8) {
          touchMoved = true;
          state.scrollTarget = IR.clamp(touchStartScroll + dy / 520, 0, 1);
        }
      }, { passive: true });

      window.addEventListener('touchend', function (ev) {
        if (!isTouching) return;
        isTouching = false;
        if (!touchMoved && !(modal && modal.isOpen())) {
          var picked = pickModule();
          if (picked) activateModule(picked);
        }
      }, { passive: true });

      // Accessible sr-only nav buttons
      var srBtns = document.querySelectorAll('[data-sr-entry]');
      for (var sbi = 0; sbi < srBtns.length; sbi++) {
        srBtns[sbi].addEventListener('click', function () {
          activateModule(this.getAttribute('data-sr-entry'));
        });
      }

      // Keyboard navigation + R toggle robot visibility
      window.addEventListener('keydown', function (ev) {
        if (modal && modal.isOpen()) return;
        var tag = ev.target && ev.target.tagName ? ev.target.tagName.toLowerCase() : '';
        if (tag === 'input' || tag === 'textarea') return;

        if (ev.key === 'r' || ev.key === 'R') {
          setRobotVisible(!state.robotVisible);
        } else if (ev.key === 'ArrowDown' || ev.key === 'PageDown') {
          ev.preventDefault();
          state.scrollTarget = IR.clamp(state.scrollTarget + 0.16, 0, 1);
        } else if (ev.key === 'ArrowUp' || ev.key === 'PageUp') {
          ev.preventDefault();
          state.scrollTarget = IR.clamp(state.scrollTarget - 0.16, 0, 1);
        } else if (ev.key === 'Home') {
          ev.preventDefault();
          state.scrollTarget = 0;
        } else if (ev.key === 'End') {
          ev.preventDefault();
          state.scrollTarget = 1;
        }
      });

      // -----------------------------------------------------------------------
      // 7. Standard Controls & Portal Bridge Wiring
      // -----------------------------------------------------------------------
      function getPublicState() {
        return {
          preset: state.preset,
          mode: state.mode,
          robotVisible: state.robotVisible,
          scroll: state.scrollCurrent
        };
      }

      var controls = null;
      var bridge = null;

      function syncAllUI() {
        if (controls) controls.syncUI(getPublicState());
        if (robotToggleBtn) {
          robotToggleBtn.textContent = state.robotVisible ? '隐藏机械臂' : '显示机械臂';
        }
        if (bridge) bridge.emitState(getPublicState());
      }

      function setPreset(nextPreset) {
        if (!IR.PRESETS[nextPreset]) return;
        state.preset = nextPreset;
        robot.applyPreset(nextPreset, 'light');
        syncAllUI();
      }

      function setMode(nextMode) {
        if (nextMode !== 'mouse' && nextMode !== 'auto') return;
        state.mode = nextMode;
        syncAllUI();
      }

      function setRobotVisible(visible) {
        state.robotVisible = Boolean(visible);
        robot.setVisible(state.robotVisible);
        syncAllUI();
      }

      function resetScroll() {
        state.scrollTarget = 0;
      }

      controls = IR.bindStandardControls({
        setPreset: setPreset,
        setRobotVisible: setRobotVisible,
        toggleRobot: function () { setRobotVisible(!state.robotVisible); },
        openLogin: function () { if (modal) modal.openLogin(); },
        resetScroll: resetScroll
      });

      bridge = IR.createPortalBridge({
        setPreset: setPreset,
        setMode: setMode,
        setRobotVisible: setRobotVisible,
        resetScroll: resetScroll,
        requestState: getPublicState
      });

      // Honor initial query params (?preset=, ?mode=, ?robot=)
      var q = bridge.query || {};
      if (q.preset && IR.PRESETS[q.preset]) setPreset(q.preset);
      if (q.mode === 'auto' || q.mode === 'mouse') setMode(q.mode);
      if (q.robot === '0' || q.robot === 'false') setRobotVisible(false);
      else if (q.robot === '1' || q.robot === 'true') setRobotVisible(true);
      syncAllUI();

      // -----------------------------------------------------------------------
      // 8. Main Animation Loop (Perspective Differential Scroll + 3D PCC IK)
      // -----------------------------------------------------------------------
      var lastTime = performance.now();
      var elapsed = 0;
      var clearancePlanes = [];

      function updateModulesFromScroll(dt) {
        var smooth = 1 - Math.exp(-8.5 * dt);
        state.scrollCurrent = IR.lerp(state.scrollCurrent, state.scrollTarget, smooth);
        if (Math.abs(state.scrollTarget - state.scrollCurrent) < 0.0002) {
          state.scrollCurrent = state.scrollTarget;
        }

        var s = state.scrollCurrent;
        var frontBestMod = travelMod;
        var frontBestScore = Infinity;

        clearancePlanes.length = 0;

        for (var i = 0; i < modules.length; i++) {
          var m = modules[i];
          var yWorld = IR.lerp(m.yStart, m.yEnd, s);
          m.curY = yWorld;
          m.group.position.y = yWorld;
          m.group.position.x = m.curX;

          var sc = m.curScale;
          var visTop = yWorld + m.h * sc;
          var visBottom = yWorld;

          if (m.layer === 'front' && visTop > 0.02) {
            var centerDist = Math.abs((yWorld + m.h * sc * 0.5) - 0.34);
            if (centerDist < frontBestScore) {
              frontBestScore = centerDist;
              frontBestMod = m;
            }
          }

          // Feed visible emerging geometric planes into continuum robot clearance solver
          if (visTop > 0.02 && visBottom < 1.15) {
            clearancePlanes.push({
              x: m.curX,
              y: yWorld + m.h * sc * 0.5,
              z: m.z,
              w: m.w * sc,
              h: m.h * sc,
              side: m.layer,
              halfThickness: 0.012,
              margin: 0.032,
              needleMargin: 0.024,
              pad: m.clearPad || 1.0
            });
          }
        }

        // Slide vermilion registration tick smoothly to hovered front module or active emerging front module
        var tickTargetMod = frontBestMod;
        if (state.hoveredId) {
          for (var hi = 0; hi < modules.length; hi++) {
            if (modules[hi].id === state.hoveredId && modules[hi].layer === 'front') {
              tickTargetMod = modules[hi];
              break;
            }
          }
        }
        state.activeFrontId = tickTargetMod.id;
        activeTickX = IR.lerp(activeTickX, tickTargetMod.curX, 1 - Math.exp(-10 * dt));
        activeFrontTick.position.x = activeTickX;
        activeFrontTick.scale.x = (tickTargetMod.tickW * currentMScale) / 0.22;

        // Update scroll rail tick
        if (scrollTickEl) {
          var railH = scrollTickEl.parentElement ? scrollTickEl.parentElement.clientHeight : 112;
          scrollTickEl.style.top = (s * Math.max(10, railH - 3)).toFixed(1) + 'px';
        }
      }

      function computeRobotGoal(t) {
        var gx, gy, gz;
        if (state.mode === 'auto' || !pointerActive) {
          // Poised sculptural sweep echoing the open Travel circle & monumental black square
          gx = 0.24 * Math.sin(t * 0.58) + 0.08 * Math.sin(t * 1.13);
          gy = 0.62 + 0.14 * Math.cos(t * 0.49);
          gz = 0.10 * Math.sin(t * 0.72) - 0.02;
        } else {
          raycaster.setFromCamera(pointerNDC, camera);
          if (raycaster.ray.intersectPlane(aimPlane, aimHit)) {
            gx = IR.clamp(aimHit.x, -0.78, 0.78);
            gy = IR.clamp(aimHit.y, 0.24, 0.94);
            gz = 0.12 * Math.sin(t * 0.65) + 0.06 * pointerNDC.x;
          } else {
            gx = 0.22 * pointerNDC.x;
            gy = 0.62 + 0.22 * pointerNDC.y;
            gz = 0.0;
          }
        }
        return { x: gx, y: gy, z: gz };
      }

      function renderFrame(now) {
        var dt = IR.clamp((now - lastTime) * 0.001, 0.001, 0.05);
        lastTime = now;
        elapsed += dt;

        updateModulesFromScroll(dt);

        // Hover pick via per-frame Raycaster
        var nextHover = (pointerActive && !(modal && modal.isOpen())) ? pickModule() : null;
        if (nextHover !== state.hoveredId) {
          if (state.hoveredId && hoverVisuals[state.hoveredId]) hoverVisuals[state.hoveredId](false);
          state.hoveredId = nextHover;
          if (state.hoveredId && hoverVisuals[state.hoveredId]) hoverVisuals[state.hoveredId](true);
          canvas.style.cursor = state.hoveredId ? 'pointer' : 'default';
        }

        // Spatial 4-DOF Continuum Kinematics + plane clearance enforcement
        if (state.robotVisible) {
          var rawGoal = computeRobotGoal(elapsed);
          var rawSol = IR.solveSpatialIK(rawGoal.x, rawGoal.y, rawGoal.z, motionState.targetU);
          var safeGoal = IR.enforcePlaneClearance(rawSol, rawGoal, clearancePlanes);
          IR.stepSpatialMotion(motionState, dt, safeGoal);
          robot.update(motionState.u[0], motionState.u[1], motionState.u[2], motionState.u[3], elapsed);
        }

        renderer.render(scene, camera);
        window.requestAnimationFrame(renderFrame);
      }

      updateModulesFromScroll(0.016);
      window.requestAnimationFrame(renderFrame);
    })();
