/* Radiance — engine for an interactive monograph on ray tracing.
   Vanilla JS, no dependencies. Every figure runs a real two-dimensional ray
   tracer over a synthetic scene of circles, so each intersection, shadow,
   reflection and Monte-Carlo estimate is computed exactly rather than
   approximated by a trained model or an opaque library.
   Built against a WCAG 2.2 AA pattern set. */
(function (global) {
  "use strict";

  var LW = 340, LH = 248, SCALE = 2;     // logical scene size
  var EPS = 1e-3;                        // ray self-intersection guard

  /* ---- small helpers -------------------------------------------------- */
  function el(t, c) { var e = document.createElement(t); if (c) e.className = c; return e; }
  function btn(c, t) { var b = el("button", c); b.type = "button"; b.textContent = t; return b; }
  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function mulberry32(a) {
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      var t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  function debounce(fn, ms) {
    var h = null;
    return function () { var a = arguments; if (h) clearTimeout(h);
      h = setTimeout(function () { fn.apply(null, a); }, ms); };
  }
  var reduceMQ = global.matchMedia
    ? global.matchMedia("(prefers-reduced-motion: reduce)") : { matches: false };

  /* ---- vectors (two-dimensional) -------------------------------------- */
  function vadd(a, b) { return { x: a.x + b.x, y: a.y + b.y }; }
  function vsub(a, b) { return { x: a.x - b.x, y: a.y - b.y }; }
  function vscale(a, s) { return { x: a.x * s, y: a.y * s }; }
  function vdot(a, b) { return a.x * b.x + a.y * b.y; }
  function vlen(a) { return Math.sqrt(a.x * a.x + a.y * a.y); }
  function vnorm(a) { var l = vlen(a) || 1; return { x: a.x / l, y: a.y / l }; }
  function vdir(ang) { return { x: Math.cos(ang), y: Math.sin(ang) }; }
  function reflectV(d, n) { var k = 2 * vdot(d, n); return { x: d.x - k * n.x, y: d.y - k * n.y }; }

  /* ---- exact ray geometry --------------------------------------------- *
   * A ray is an origin O and a unit direction D; a point on it is O + tD.   *
   * Intersecting it with a circle of centre C and radius r reduces to the   *
   * quadratic |O + tD - C|^2 = r^2, which expands to t^2 + b t + c = 0      *
   * because D is a unit vector.                                             */
  function rayCircle(o, d, c, r) {
    var lx = o.x - c.x, ly = o.y - c.y;
    var b = 2 * (lx * d.x + ly * d.y);
    var cc = lx * lx + ly * ly - r * r;
    var disc = b * b - 4 * cc;
    if (disc < 0) return null;            // the ray misses the circle
    var s = Math.sqrt(disc);
    return [(-b - s) / 2, (-b + s) / 2];  // the near and far roots, in order
  }
  /* Nearest object struck by a ray, with the surface point and its normal. */
  function sceneHit(o, d, world, tmin, ignore) {
    var best = null;
    for (var i = 0; i < world.length; i++) {
      var ob = world[i];
      if (ob === ignore) continue;
      var ts = rayCircle(o, d, ob, ob.r);
      if (!ts) continue;
      for (var k = 0; k < 2; k++) {
        var t = ts[k];
        if (t > tmin && (!best || t < best.t)) {
          var p = vadd(o, vscale(d, t));
          best = { t: t, obj: ob, point: p, normal: vnorm(vsub(p, ob)) };
        }
      }
    }
    return best;
  }
  /* Intersection of a ray with a finite segment A->B (used for image planes
     and area lights). Returns the ray parameter t and the segment fraction s. */
  function raySegment(o, d, a, b) {
    var ex = b.x - a.x, ey = b.y - a.y;
    var denom = d.x * ey - d.y * ex;
    if (Math.abs(denom) < 1e-9) return null;
    var dx = a.x - o.x, dy = a.y - o.y;
    var t = (dx * ey - dy * ex) / denom;
    var s = (dx * d.y - dy * d.x) / denom;
    if (t > EPS && s >= 0 && s <= 1) return { t: t, s: s };
    return null;
  }

  /* ---- scene drawing -------------------------------------------------- */
  function cssVar(n) {
    return getComputedStyle(document.documentElement).getPropertyValue(n).trim() || "#888";
  }
  function hexA(hex, a) {
    hex = hex.replace("#", "");
    if (hex.length === 3) hex = hex[0]+hex[0]+hex[1]+hex[1]+hex[2]+hex[2];
    var r = parseInt(hex.substr(0,2),16), g = parseInt(hex.substr(2,2),16), b = parseInt(hex.substr(4,2),16);
    if (isNaN(r)) return "rgba(120,120,120," + a + ")";
    return "rgba(" + r + "," + g + "," + b + "," + a + ")";
  }
  function clearBg(ctx, w) {
    ctx.fillStyle = cssVar("--bg-sunk");
    ctx.fillRect(0, 0, w || LW, LH);
  }
  function drawObjects(ctx, world) {
    world.forEach(function (o) {
      ctx.beginPath();
      ctx.arc(o.x, o.y, o.r, 0, 6.2832);
      ctx.fillStyle = o.fill || hexA(cssVar("--ink-soft"), 0.5);
      ctx.fill();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = cssVar("--ink");
      ctx.stroke();
      if (o.kind === "mirror") {
        /* a mirror is marked by a concentric inner ring, never by colour
           alone, so the distinction survives in a monochrome rendering */
        ctx.beginPath();
        ctx.arc(o.x, o.y, o.r - 4.5, 0, 6.2832);
        ctx.lineWidth = 1.4;
        ctx.setLineDash([3, 3]);
        ctx.strokeStyle = cssVar("--bg");
        ctx.stroke();
        ctx.setLineDash([]);
      }
    });
  }
  function rayLine(ctx, a, b, color, lw, dash) {
    ctx.save();
    ctx.strokeStyle = color; ctx.lineWidth = lw;
    ctx.setLineDash(dash || []);
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    ctx.restore();
  }
  function dot2(ctx, p, r, color) {
    ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, 6.2832);
    ctx.fillStyle = color; ctx.fill();
  }
  function arrow(ctx, from, dir, len, color, lw) {
    var tip = vadd(from, vscale(dir, len));
    rayLine(ctx, from, tip, color, lw);
    var back = vscale(dir, -6), left = { x: -dir.y, y: dir.x };
    ctx.save();
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(tip.x, tip.y);
    ctx.lineTo(tip.x + back.x + left.x * 3.4, tip.y + back.y + left.y * 3.4);
    ctx.lineTo(tip.x + back.x - left.x * 3.4, tip.y + back.y - left.y * 3.4);
    ctx.closePath(); ctx.fill();
    ctx.restore();
  }
  function drawEye(ctx, c, ang) {
    var d = vdir(ang);
    ctx.save();
    ctx.fillStyle = cssVar("--ink");
    ctx.beginPath();
    var tip = vadd(c, vscale(d, 9)), l = { x: -d.y, y: d.x };
    ctx.moveTo(tip.x, tip.y);
    ctx.lineTo(c.x + l.x * 5, c.y + l.y * 5);
    ctx.lineTo(c.x - l.x * 5, c.y - l.y * 5);
    ctx.closePath(); ctx.fill();
    dot2(ctx, c, 4, cssVar("--ink"));
    ctx.restore();
  }
  function drawLight(ctx, c) {
    ctx.save();
    var col = cssVar("--path");
    for (var k = 0; k < 8; k++) {
      var a = k / 8 * 6.2832, d = vdir(a);
      rayLine(ctx, vadd(c, vscale(d, 6)), vadd(c, vscale(d, 10)), col, 2);
    }
    dot2(ctx, c, 5.2, col);
    dot2(ctx, c, 5.2, col);
    ctx.lineWidth = 1.4; ctx.strokeStyle = cssVar("--ink");
    ctx.beginPath(); ctx.arc(c.x, c.y, 5.2, 0, 6.2832); ctx.stroke();
    ctx.restore();
  }
  /* the in-canvas indicator for the element the arrow keys currently move */
  function drawActive(ctx, c, label) {
    ctx.save();
    ctx.setLineDash([3, 3]);
    ctx.lineWidth = 2;
    ctx.strokeStyle = cssVar("--accent-d");
    ctx.beginPath(); ctx.arc(c.x, c.y, 13, 0, 6.2832); ctx.stroke();
    ctx.setLineDash([]);
    if (label) {
      ctx.font = "700 8px ui-sans-serif, sans-serif";
      var w = ctx.measureText(label).width + 6;
      ctx.fillStyle = cssVar("--accent-d");
      ctx.fillRect(c.x - w / 2, c.y - 25, w, 11);
      ctx.fillStyle = "#fff";
      ctx.textAlign = "center";
      ctx.fillText(label, c.x, c.y - 16.5);
      ctx.textAlign = "start";
    }
    ctx.restore();
  }

  /* ---- figure shell --------------------------------------------------- */
  var seq = 0;
  function makeStage(opts) {
    var uid = "ray" + (++seq);
    var fig = el("div", "figure");
    var controls = el("div", "controls");
    controls.setAttribute("role", "group");
    controls.setAttribute("aria-label", opts.title + " controls");
    var stage = el("div", "grid-stage");
    var wrap = el("div", "canvas-wrap");
    var canvas = el("canvas", "figure-canvas");
    var cw = opts.wide ? LW + opts.wide : LW;
    canvas.width = cw * SCALE; canvas.height = LH * SCALE;
    canvas.style.aspectRatio = cw + " / " + LH;
    canvas.id = uid + "-c";
    canvas.tabIndex = 0;
    canvas.setAttribute("role", "img");
    /* a stable accessible name; live state lives in the description and the
       status region so a focused canvas is never re-announced per frame */
    canvas.setAttribute("aria-label", opts.title + ".");
    canvas.setAttribute("aria-describedby", uid + "-help " + uid + "-desc");
    var help = el("p", "sr-only"); help.id = uid + "-help";
    help.textContent = opts.help || "";
    var desc = el("p", "sr-only"); desc.id = uid + "-desc";
    desc.textContent = opts.desc || "";
    wrap.append(canvas, help, desc);
    stage.appendChild(wrap);
    var legend = el("ul", "legend");
    legend.setAttribute("aria-label", "Figure legend");
    var stats = el("div", "stats");
    var status = el("div", "status");
    status.id = uid + "-status";
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");
    status.textContent = opts.status || "";
    fig.append(controls, stage, legend, stats, status);
    var fbBody = null;
    if (opts.fallback) {
      var d = el("details", "data-fallback");
      var sm = el("summary", ""); sm.textContent = opts.fallback;
      fbBody = el("div", "data-body");
      d.append(sm, fbBody);
      fig.appendChild(d);
    }
    var cap = el("figcaption", "figure-cap");
    cap.innerHTML = opts.caption || "";
    fig.appendChild(cap);
    var ctx = canvas.getContext("2d");
    ctx.scale(SCALE, SCALE);
    return { uid: uid, fig: fig, controls: controls, canvas: canvas, ctx: ctx,
             cw: cw, legend: legend, stats: stats, status: status,
             desc: desc, fbBody: fbBody };
  }
  function legendItem(swatchStyle, label, glyph) {
    var li = el("li", ""), sw = el("span", "swatch");
    sw.setAttribute("aria-hidden", "true");
    for (var k in swatchStyle) sw.style[k] = swatchStyle[k];
    if (glyph) sw.textContent = glyph;
    li.append(sw, document.createTextNode(label));
    return li;
  }
  function statBox(label) {
    var wrap = el("span", "stat"), b = el("b", "");
    b.textContent = "—";
    wrap.append(b, document.createTextNode(label));
    return { wrap: wrap, set: function (v) { b.textContent = v; } };
  }
  function group(nodes, sep) {
    var g = el("div", "control-group" + (sep ? " sep" : ""));
    nodes.forEach(function (n) { g.appendChild(n); });
    return g;
  }
  function radiogroup(label, items, onChange) {
    var set = el("div", "toolset");
    set.setAttribute("role", "radiogroup");
    set.setAttribute("aria-label", label);
    var current = items[0].value, radios = {};
    items.forEach(function (it, i) {
      var b = el("button", ""); b.type = "button";
      b.setAttribute("role", "radio");
      b.setAttribute("aria-checked", i === 0 ? "true" : "false");
      b.tabIndex = i === 0 ? 0 : -1;
      b.textContent = it.label; b.dataset.v = it.value;
      set.appendChild(b); radios[it.value] = b;
    });
    function select(v) {
      current = v;
      items.forEach(function (it) {
        var on = it.value === v;
        radios[it.value].setAttribute("aria-checked", on ? "true" : "false");
        radios[it.value].tabIndex = on ? 0 : -1;
      });
      onChange(v);
    }
    set.addEventListener("click", function (e) {
      var b = e.target.closest("[role=radio]");
      if (b) { select(b.dataset.v); b.focus(); }
    });
    set.addEventListener("keydown", function (e) {
      var idx = items.map(function (i) { return i.value; }).indexOf(current), h = true;
      if (e.key === "ArrowRight" || e.key === "ArrowDown") idx = (idx + 1) % items.length;
      else if (e.key === "ArrowLeft" || e.key === "ArrowUp") idx = (idx + items.length - 1) % items.length;
      else h = false;
      if (h) { e.preventDefault(); select(items[idx].value); radios[current].focus(); }
    });
    return { el: set, get: function () { return current; }, select: select };
  }
  function slider(id, label, min, max, step, value, fmt, onInput) {
    var field = el("div", "field");
    var lab = el("label", ""); lab.htmlFor = id; lab.textContent = label;
    var input = el("input", "");
    input.type = "range"; input.id = id;
    input.min = min; input.max = max; input.step = step; input.value = value;
    var out = el("output", ""); out.setAttribute("for", id);
    out.setAttribute("aria-live", "off");
    out.textContent = fmt(value);
    input.setAttribute("aria-valuetext", label + " " + fmt(value));
    input.addEventListener("input", function () {
      var v = parseFloat(input.value);
      out.textContent = fmt(v);
      input.setAttribute("aria-valuetext", label + " " + fmt(v));
      onInput(v);
    });
    field.append(lab, input, out);
    return { field: field, input: input };
  }
  function setStatus(node, text, tone) {
    node.textContent = text;
    if (tone) node.dataset.tone = tone; else node.removeAttribute("data-tone");
  }
  /* arrow-key delta: a fine step, or a coarse step when Shift is held.
     No figure in this monograph resizes, so Shift is free for coarse motion. */
  function arrowDelta(e) {
    var d;
    if (e.key === "ArrowLeft") d = { x: -1, y: 0 };
    else if (e.key === "ArrowRight") d = { x: 1, y: 0 };
    else if (e.key === "ArrowUp") d = { x: 0, y: -1 };
    else if (e.key === "ArrowDown") d = { x: 0, y: 1 };
    else return null;
    var step = e.shiftKey ? 24 : 3;
    return { x: d.x * step, y: d.y * step };
  }
  /* a single movable point: pointer-down places it (a single click is enough,
     so no dragging movement is required — WCAG 2.2 SC 2.5.7), and a pointer
     held down then continues to drag it. */
  function bindPointer(canvas, cw, set, onChange) {
    var dragging = false;
    function pt(e) {
      var r = canvas.getBoundingClientRect();
      return { x: clamp((e.clientX - r.left) / r.width * cw, 0, cw),
               y: clamp((e.clientY - r.top) / r.height * LH, 0, LH) };
    }
    canvas.addEventListener("pointerdown", function (e) {
      dragging = true; canvas.focus();
      if (canvas.setPointerCapture) try { canvas.setPointerCapture(e.pointerId); } catch (x) {}
      set(pt(e)); onChange(); e.preventDefault();
    });
    canvas.addEventListener("pointermove", function (e) {
      if (!dragging) return; set(pt(e)); onChange();
    });
    function end() { dragging = false; }
    canvas.addEventListener("pointerup", end);
    canvas.addEventListener("pointercancel", end);
  }

  /* ==================================================================== *
   *  Figure 1 — the camera, the image plane and the direction of tracing  *
   * ==================================================================== */
  function cameraDemo(mount, config) {
    var st = makeStage({ title: "The camera and its rays",
      help: "An interactive ray-tracing figure. The camera is focusable: with " +
        "the figure focused, the arrow keys move the camera and a held Shift " +
        "moves it further per press. A single click or tap places the camera " +
        "at that point. The Direction and Field of view sliders aim and widen " +
        "the camera; the Trace control switches between rays cast from the eye " +
        "and rays cast from the light. Press Tab to leave the figure.",
      desc: "",
      status: "One ray is cast from the camera through each pixel of the image plane.",
      caption: config.caption });
    var world = [
      { x: 196, y: 78,  r: 30, kind: "diffuse" },
      { x: 250, y: 158, r: 34, kind: "diffuse" },
      { x: 132, y: 170, r: 26, kind: "diffuse" },
      { x: 286, y: 70,  r: 18, kind: "diffuse" }
    ];
    var cam = { x: 48, y: 130 }, ang = 0, fov = 1.05, nrays = 11;
    var light = { x: 250, y: 30 }, mode = "eye";

    function planePoints() {
      var dir = vdir(ang);
      var perp = { x: -dir.y, y: dir.x };
      var centre = vadd(cam, vscale(dir, 46));
      var half = 46 * Math.tan(fov / 2);
      return { dir: dir, perp: perp,
        a: vsub(centre, vscale(perp, half)), b: vadd(centre, vscale(perp, half)),
        centre: centre, half: half };
    }
    function render() {
      var ctx = st.ctx;
      clearBg(ctx);
      drawObjects(ctx, world);
      var pl = planePoints(), hits = 0, cast;
      if (mode === "eye") {
        cast = nrays;
        rayLine(ctx, pl.a, pl.b, cssVar("--ink"), 2.4);
        for (var i = 0; i < nrays; i++) {
          var u = (i + 0.5) / nrays - 0.5;
          var pp = vadd(pl.centre, vscale(pl.perp, 2 * u * pl.half));
          var d = vnorm(vsub(pp, cam));
          var h = sceneHit(cam, d, world, EPS);
          var end = h ? h.point : vadd(cam, vscale(d, 560));
          if (h) { hits++; rayLine(ctx, cam, end, cssVar("--accent"), 2);
                   dot2(ctx, end, 2.6, cssVar("--path")); }
          else rayLine(ctx, cam, end, hexA(cssVar("--ink-soft"), 0.5), 1.4, [3, 3]);
        }
        drawLight(ctx, light);
        drawEye(ctx, cam, ang);
        st.statCast.set(String(cast));
        st.statHit.set(hits + " of " + cast);
      } else {
        cast = 168;
        for (var k = 0; k < cast; k++) {
          var a = k / cast * 6.2832, dd = vdir(a);
          var oh = sceneHit(light, dd, world, EPS);
          var sg = raySegment(light, dd, pl.a, pl.b);
          var reached = sg && (!oh || sg.t < oh.t);
          var fin = reached ? vadd(light, vscale(dd, sg.t))
                  : oh ? oh.point : vadd(light, vscale(dd, 30));
          if (reached) { hits++; rayLine(ctx, light, fin, cssVar("--accent"), 2);
                         dot2(ctx, fin, 2.4, cssVar("--path")); }
          else rayLine(ctx, light, fin, hexA(cssVar("--ink-soft"), 0.32), 1, [2, 3]);
        }
        rayLine(ctx, pl.a, pl.b, cssVar("--ink"), 2.6);
        drawEye(ctx, cam, ang);
        drawLight(ctx, light);
        st.statCast.set(String(cast));
        st.statHit.set(hits + " of " + cast);
      }
      drawActive(ctx, cam, "camera");
      st.desc.textContent = mode === "eye"
        ? ("The camera is at " + Math.round(cam.x) + ", " + Math.round(cam.y) +
           ", aimed at " + Math.round(ang * 57.3) + " degrees with a " +
           Math.round(fov * 57.3) + " degree field of view. " + nrays +
           " rays are cast from the camera; " + hits + " strike a surface.")
        : ("168 rays are cast in all directions from the light. Only " + hits +
           " of them pass through the image plane and reach the camera.");
    }
    var announce = debounce(function () {
      if (mode === "eye") {
        var h = 0, pl = planePoints();
        for (var i = 0; i < nrays; i++) {
          var u = (i + 0.5) / nrays - 0.5;
          var d = vnorm(vsub(vadd(pl.centre, vscale(pl.perp, 2 * u * pl.half)), cam));
          if (sceneHit(cam, d, world, EPS)) h++;
        }
        setStatus(st.status, "Tracing from the eye: " + nrays + " rays cast, " +
          h + " struck a surface and produced a usable sample.");
      }
    }, 360);

    var modeRG = radiogroup("Trace", [
      { value: "eye", label: "From the eye" },
      { value: "light", label: "From the light" }
    ], function (v) {
      mode = v; render();
      if (v === "eye") setStatus(st.status, "Tracing backward from the eye. Every " +
        "ray begins at the camera, so every ray ends in a pixel and none is wasted.");
      else setStatus(st.status, "Tracing forward from the light. Almost every ray " +
        "misses the camera entirely; this is the waste that backward tracing avoids.");
    });
    var dirS = slider(st.uid + "-dir", "Direction", 0, 90, 1, 0,
      function (v) { return v + "°"; },
      function (v) { ang = v / 57.3; render(); });
    var fovS = slider(st.uid + "-fov", "Field of view", 25, 110, 1, 60,
      function (v) { return v + "°"; },
      function (v) { fov = v / 57.3; render(); announce(); });
    var rayS = slider(st.uid + "-n", "Rays", 3, 23, 2, nrays,
      function (v) { return String(v); },
      function (v) { nrays = v; render(); announce(); });
    st.controls.append(group([modeRG.el]),
      group([dirS.field, fovS.field, rayS.field], true));

    bindPointer(st.canvas, st.cw, function (p) { cam = p; }, function () { render(); announce(); });
    st.canvas.addEventListener("keydown", function (e) {
      var d = arrowDelta(e);
      if (!d) return;
      e.preventDefault();
      cam.x = clamp(cam.x + d.x, 8, LW - 8);
      cam.y = clamp(cam.y + d.y, 8, LH - 8);
      render(); announce();
    });

    st.statCast = statBox(" rays cast");
    st.statHit = statBox(" reaching a surface");
    st.stats.append(st.statCast.wrap, st.statHit.wrap);
    st.legend.append(
      legendItem({ background: cssVar("--accent") }, "Ray that reaches a surface"),
      legendItem({ background: hexA(cssVar("--ink-soft"), 0.5) }, "Ray that misses (dashed)"),
      legendItem({ background: cssVar("--ink") }, "Camera and image plane"),
      legendItem({ background: cssVar("--path") }, "Light"));
    mount.appendChild(st.fig);
    render();
  }

  /* ==================================================================== *
   *  Figure 2 — ray-object intersection                                   *
   * ==================================================================== */
  function intersectDemo(mount, config) {
    var st = makeStage({ title: "Ray and object intersection",
      help: "An interactive ray-tracing figure. The aim point is focusable: " +
        "with the figure focused, the arrow keys move it and a held Shift moves " +
        "it further. A single click or tap places the aim point directly. The " +
        "ray runs from the fixed origin on the left through the aim point. Press " +
        "Tab to leave the figure.",
      status: "Aim the ray. Every crossing with a circle is marked; the nearest is the hit.",
      caption: config.caption,
      fallback: "Show the intersection parameters as a table" });
    var world = [
      { x: 150, y: 86,  r: 38, kind: "diffuse" },
      { x: 232, y: 150, r: 44, kind: "diffuse" },
      { x: 116, y: 178, r: 30, kind: "diffuse" }
    ];
    var origin = { x: 22, y: 124 }, aim = { x: 300, y: 96 };

    function solve() {
      var d = vnorm(vsub(aim, origin));
      var crossings = [];
      world.forEach(function (o, i) {
        var ts = rayCircle(origin, d, o, o.r);
        if (!ts) return;
        ts.forEach(function (t) {
          if (t > EPS) crossings.push({ t: t, i: i,
            point: vadd(origin, vscale(d, t)) });
        });
      });
      crossings.sort(function (a, b) { return a.t - b.t; });
      return { d: d, crossings: crossings };
    }
    function render() {
      var ctx = st.ctx, s = solve();
      clearBg(ctx);
      drawObjects(ctx, world);
      var far = vadd(origin, vscale(s.d, 620));
      var hit = s.crossings[0];
      if (hit) {
        rayLine(ctx, origin, hit.point, cssVar("--accent"), 2.4);
        rayLine(ctx, hit.point, far, hexA(cssVar("--ink-soft"), 0.45), 1.6, [4, 4]);
      } else {
        rayLine(ctx, origin, far, cssVar("--accent"), 2.4);
      }
      s.crossings.forEach(function (c, k) {
        if (k === 0) return;
        ctx.lineWidth = 1.8; ctx.strokeStyle = cssVar("--ink");
        ctx.beginPath(); ctx.arc(c.point.x, c.point.y, 4, 0, 6.2832); ctx.stroke();
      });
      if (hit) {
        var n = vnorm(vsub(hit.point, world[hit.i]));
        arrow(ctx, hit.point, n, 22, cssVar("--goal"), 2.4);
        dot2(ctx, hit.point, 5, cssVar("--path"));
        ctx.lineWidth = 1.6; ctx.strokeStyle = cssVar("--ink");
        ctx.beginPath(); ctx.arc(hit.point.x, hit.point.y, 5, 0, 6.2832); ctx.stroke();
      }
      dot2(ctx, origin, 4, cssVar("--ink"));
      dot2(ctx, aim, 3.4, cssVar("--accent-d"));
      drawActive(ctx, aim, "aim");
      st.statCross.set(String(s.crossings.length));
      st.statHit.set(hit ? hit.t.toFixed(1) : "no hit");
      st.desc.textContent = "The ray meets the three circles at " +
        s.crossings.length + " point" + (s.crossings.length === 1 ? "" : "s") +
        ". " + (hit ? "The nearest, at ray distance " + hit.t.toFixed(1) +
          ", is the visible surface; the rest lie behind it." : "It strikes nothing.");
      var rows = world.map(function (o, i) {
        var ts = rayCircle(origin, s.d, o, o.r);
        var inside = ts ? ts.filter(function (t) { return t > EPS; }) : [];
        return "<dt>Circle " + (i + 1) + "</dt><dd>" +
          (inside.length ? inside.map(function (t) { return "t = " + t.toFixed(1); }).join(", ")
                          : "no crossing") + "</dd>";
      }).join("");
      st.fbBody.innerHTML = "<dl>" + rows + "</dl><p>Nearest hit: " +
        (hit ? "circle " + (hit.i + 1) + " at t = " + hit.t.toFixed(1) : "none") + ".</p>";
      return s;
    }
    var announce = debounce(function () {
      var s = solve(), hit = s.crossings[0];
      setStatus(st.status, s.crossings.length + " crossing" +
        (s.crossings.length === 1 ? "" : "s") + " found. " +
        (hit ? "The nearest hit is at ray distance " + hit.t.toFixed(1) +
          ", and is the only one the camera would see." : "The ray misses every circle."),
        hit ? "win" : "");
    }, 340);

    bindPointer(st.canvas, st.cw, function (p) { aim = p; }, function () { render(); announce(); });
    st.canvas.addEventListener("keydown", function (e) {
      var d = arrowDelta(e);
      if (!d) return;
      e.preventDefault();
      aim.x = clamp(aim.x + d.x, 4, LW - 4);
      aim.y = clamp(aim.y + d.y, 4, LH - 4);
      render(); announce();
    });

    st.statCross = statBox(" crossings found");
    st.statHit = statBox(" nearest hit (t)");
    st.stats.append(st.statCross.wrap, st.statHit.wrap);
    st.legend.append(
      legendItem({ background: cssVar("--accent") }, "Visible ray segment"),
      legendItem({ background: hexA(cssVar("--ink-soft"), 0.5) }, "Occluded continuation (dashed)"),
      legendItem({ background: cssVar("--path") }, "Nearest hit"),
      legendItem({ boxShadow: "inset 0 0 0 2px " + cssVar("--ink") }, "Crossing behind the hit"),
      legendItem({ background: cssVar("--goal") }, "Surface normal"));
    mount.appendChild(st.fig);
    render();
  }

  /* ==================================================================== *
   *  Figure 3 — diffuse and specular shading                              *
   * ==================================================================== */
  function shadingDemo(mount, config) {
    var st = makeStage({ title: "Shading a surface",
      help: "An interactive ray-tracing figure. The light is focusable: with " +
        "the figure focused, the arrow keys move it and a held Shift moves it " +
        "further. A single click or tap places the light. The Surface model " +
        "control selects diffuse shading alone or diffuse with a specular " +
        "highlight; the sliders set the highlight tightness and the ambient " +
        "floor. Press Tab to leave the figure.",
      status: "Move the light. Each point of the surface is shaded by Lambert's law.",
      caption: config.caption });
    var obj = { x: LW / 2, y: 120, r: 66 };
    var eye = { x: LW / 2, y: LH - 8 };
    var light = { x: 78, y: 44 }, shin = 24, ambient = 0.08, model = "both";
    var peakLit = 0, peakSpec = 0;   // brightest values found across the disc

    var off = el("canvas"); off.width = LW; off.height = LH;
    var octx = off.getContext("2d");
    var img = octx.createImageData(LW, LH);

    function shadeAt(p) {
      /* p is a point of the disc; its outward normal is the radial direction.
         The shading is Lambert's cosine law for the diffuse term and the
         Phong model for the specular highlight, both evaluated exactly. */
      var n = vnorm(vsub(p, obj));
      var toL = vsub(light, p), dl = vlen(toL), L = vscale(toL, 1 / (dl || 1));
      var diff = Math.max(0, vdot(n, L));
      var atten = 1 / (1 + dl * dl / 26000);
      var spec = 0;
      if (model === "both" && diff > 0) {
        var V = vnorm(vsub(eye, p));
        var R = reflectV(vscale(L, -1), n);
        spec = Math.pow(Math.max(0, vdot(R, V)), shin);
      }
      var lit = ambient + (1 - ambient) * diff * atten;
      return { lit: clamp(lit, 0, 1), spec: clamp(spec * atten, 0, 1) };
    }
    function render() {
      var data = img.data;
      var bg = cssVar("--bg-sunk");
      var br = parseInt(bg.substr(1, 2), 16) || 240;
      var bgc = bg.length >= 7
        ? [parseInt(bg.substr(1,2),16), parseInt(bg.substr(3,2),16), parseInt(bg.substr(5,2),16)]
        : [240, 238, 233];
      peakLit = 0; peakSpec = 0;
      for (var y = 0; y < LH; y++) {
        for (var x = 0; x < LW; x++) {
          var o = (y * LW + x) * 4, dx = x - obj.x, dy = y - obj.y;
          if (dx * dx + dy * dy <= obj.r * obj.r) {
            var s = shadeAt({ x: x, y: y });
            if (s.lit > peakLit) peakLit = s.lit;
            if (s.spec > peakSpec) peakSpec = s.spec;
            var base = s.lit;
            var r = 188 * base + 255 * s.spec;
            var g = 150 * base + 255 * s.spec;
            var b = 110 * base + 255 * s.spec;
            data[o] = clamp(r, 0, 255); data[o+1] = clamp(g, 0, 255);
            data[o+2] = clamp(b, 0, 255); data[o+3] = 255;
          } else {
            data[o] = bgc[0]; data[o+1] = bgc[1]; data[o+2] = bgc[2]; data[o+3] = 255;
          }
        }
      }
      octx.putImageData(img, 0, 0);
      var ctx = st.ctx;
      ctx.drawImage(off, 0, 0, LW, LH);
      ctx.lineWidth = 1.6; ctx.strokeStyle = cssVar("--ink");
      ctx.beginPath(); ctx.arc(obj.x, obj.y, obj.r, 0, 6.2832); ctx.stroke();
      /* probe: the surface point facing the light, with its three vectors */
      var probe = vadd(obj, vscale(vnorm(vsub(light, obj)), obj.r));
      var n = vnorm(vsub(probe, obj));
      arrow(ctx, probe, n, 26, cssVar("--goal"), 2.4);
      arrow(ctx, probe, vnorm(vsub(light, probe)), 26, cssVar("--path"), 2.4);
      arrow(ctx, probe, vnorm(vsub(eye, probe)), 26, cssVar("--accent"), 2.4);
      dot2(ctx, probe, 3.4, cssVar("--ink"));
      drawLight(ctx, light);
      drawEye(ctx, eye, Math.PI / 2 * 3);
      drawActive(ctx, light, "light");
      st.statBright.set(peakLit.toFixed(2));
      st.statSpec.set(model === "both" ? peakSpec.toFixed(2) : "off");
      st.desc.textContent = "The light is at " + Math.round(light.x) + ", " +
        Math.round(light.y) + ". The brightest diffuse value across the surface " +
        "is " + peakLit.toFixed(2) +
        (model === "both" ? " and the brightest specular highlight is " +
          peakSpec.toFixed(2) : "") +
        ". Points whose normal turns away from the light fall into shadow.";
    }
    var announce = debounce(function () {
      setStatus(st.status, "Light moved. The brightest diffuse value on the " +
        "surface is " + peakLit.toFixed(2) +
        (model === "both" ? "; the strongest specular highlight reads " +
          peakSpec.toFixed(2) + "." : "; specular reflection is switched off."));
    }, 360);

    var modelRG = radiogroup("Surface model", [
      { value: "both", label: "Diffuse + specular" },
      { value: "diffuse", label: "Diffuse only" }
    ], function (v) { model = v; render(); });
    var shinS = slider(st.uid + "-sh", "Highlight tightness", 4, 96, 2, shin,
      function (v) { return String(v); },
      function (v) { shin = v; render(); });
    var ambS = slider(st.uid + "-am", "Ambient", 0, 0.3, 0.01, ambient,
      function (v) { return v.toFixed(2); },
      function (v) { ambient = v; render(); });
    st.controls.append(group([modelRG.el]), group([shinS.field, ambS.field], true));

    bindPointer(st.canvas, st.cw, function (p) { light = p; }, function () { render(); announce(); });
    st.canvas.addEventListener("keydown", function (e) {
      var d = arrowDelta(e);
      if (!d) return;
      e.preventDefault();
      light.x = clamp(light.x + d.x, 6, LW - 6);
      light.y = clamp(light.y + d.y, 6, LH - 6);
      render(); announce();
    });

    st.statBright = statBox(" peak diffuse");
    st.statSpec = statBox(" peak specular");
    st.stats.append(st.statBright.wrap, st.statSpec.wrap);
    st.legend.append(
      legendItem({ background: cssVar("--goal") }, "Surface normal"),
      legendItem({ background: cssVar("--path") }, "Direction to the light"),
      legendItem({ background: cssVar("--accent") }, "Direction to the eye"));
    mount.appendChild(st.fig);
    render();
  }

  /* ==================================================================== *
   *  Figure 4 — shadows from shadow rays                                  *
   * ==================================================================== */
  function shadowDemo(mount, config) {
    var st = makeStage({ title: "Shadows and the shadow ray",
      help: "An interactive ray-tracing figure. The light is focusable: with " +
        "the figure focused, the arrow keys move it and a held Shift moves it " +
        "further. A single click or tap places the light. The New scene button " +
        "rearranges the circles. Press Tab to leave the figure.",
      status: "From each point of the floor a shadow ray is cast toward the light.",
      caption: config.caption });
    var floorY = LH - 30, fx0 = 22, fx1 = LW - 22;
    var seed = 4, world = [];
    function build() {
      var rnd = mulberry32(seed);
      world = [];
      var tries = 0;
      while (world.length < 4 && tries < 200) {
        tries++;
        var r = 20 + rnd() * 22;
        var c = { x: 50 + rnd() * (LW - 100), y: 60 + rnd() * 90, r: r, kind: "diffuse" };
        var ok = true;
        for (var i = 0; i < world.length; i++)
          if (vlen(vsub(c, world[i])) < c.r + world[i].r + 10) { ok = false; break; }
        if (ok) world.push(c);
      }
    }
    var light = { x: 70, y: 34 };

    function floorLit(x) {
      var p = { x: x, y: floorY };
      var toL = vsub(light, p), dist = vlen(toL), d = vscale(toL, 1 / (dist || 1));
      var h = sceneHit(p, d, world, EPS);
      return !(h && h.t < dist);
    }
    function render() {
      var ctx = st.ctx;
      clearBg(ctx);
      var step = 2, shadowed = 0, total = 0;
      for (var x = fx0; x < fx1; x += step) {
        total++;
        var lit = floorLit(x);
        if (!lit) shadowed++;
        ctx.fillStyle = lit ? hexA(cssVar("--path"), 0.55) : cssVar("--wall");
        ctx.fillRect(x, floorY, step + 0.5, 8);
      }
      ctx.lineWidth = 2; ctx.strokeStyle = cssVar("--ink");
      ctx.beginPath(); ctx.moveTo(fx0, floorY); ctx.lineTo(fx1, floorY); ctx.stroke();
      drawObjects(ctx, world);
      /* a handful of explicit shadow rays from evenly spaced floor points */
      for (var k = 0; k < 7; k++) {
        var sx = fx0 + (k + 0.5) / 7 * (fx1 - fx0);
        var p = { x: sx, y: floorY };
        var lit2 = floorLit(sx);
        rayLine(ctx, p, light, lit2 ? cssVar("--goal")
          : hexA(cssVar("--path"), 0.9), 2, lit2 ? [] : [4, 3]);
        dot2(ctx, p, 2.6, cssVar("--ink"));
      }
      drawLight(ctx, light);
      drawActive(ctx, light, "light");
      var pct = Math.round(shadowed / total * 100);
      st.statShadow.set(pct + "%");
      st.statRays.set(String(total));
      st.desc.textContent = "The light is at " + Math.round(light.x) + ", " +
        Math.round(light.y) + ". Of the floor, " + pct + " per cent lies in " +
        "shadow: a shadow ray from those points meets a circle before it can " +
        "reach the light. A solid ray is unobstructed; a dashed ray is blocked.";
    }
    var announce = debounce(function () {
      var shadowed = 0, total = 0;
      for (var x = fx0; x < fx1; x += 2) { total++; if (!floorLit(x)) shadowed++; }
      setStatus(st.status, "Light moved. " + Math.round(shadowed / total * 100) +
        " per cent of the floor is now in shadow.");
    }, 360);

    var newBtn = btn("btn", "New scene");
    newBtn.addEventListener("click", function () {
      seed = (Math.random() * 1e6) | 0; build(); render();
      setStatus(st.status, "New scene generated. The circles have been rearranged.");
    });
    st.controls.append(group([newBtn]));

    bindPointer(st.canvas, st.cw, function (p) { light = p; }, function () { render(); announce(); });
    st.canvas.addEventListener("keydown", function (e) {
      var d = arrowDelta(e);
      if (!d) return;
      e.preventDefault();
      light.x = clamp(light.x + d.x, 6, LW - 6);
      light.y = clamp(light.y + d.y, 6, floorY - 10);
      render(); announce();
    });

    st.statShadow = statBox(" of floor in shadow");
    st.statRays = statBox(" shadow rays cast");
    st.stats.append(st.statShadow.wrap, st.statRays.wrap);
    st.legend.append(
      legendItem({ background: cssVar("--goal") }, "Unobstructed shadow ray"),
      legendItem({ background: cssVar("--path") }, "Blocked shadow ray (dashed)"),
      legendItem({ background: hexA(cssVar("--path"), 0.55) }, "Lit floor"),
      legendItem({ background: cssVar("--wall") }, "Floor in shadow"));
    build();
    mount.appendChild(st.fig);
    render();
  }

  /* ==================================================================== *
   *  Figure 5 — reflection and recursion                                  *
   * ==================================================================== */
  function reflectionDemo(mount, config) {
    var st = makeStage({ title: "Reflection and recursion",
      help: "An interactive ray-tracing figure. The aim point is focusable: " +
        "with the figure focused, the arrow keys move it and a held Shift moves " +
        "it further. A single click or tap places it. The ray leaves the eye on " +
        "the left through the aim point and reflects off every mirrored circle " +
        "until the recursion depth runs out. The Depth slider sets the limit. " +
        "Press Tab to leave the figure.",
      status: "Aim the ray. It reflects off each mirror until the depth limit stops it.",
      caption: config.caption,
      fallback: "Show the reflection path as a list of points" });
    var world = [
      { x: 120, y: 78,  r: 40, kind: "mirror" },
      { x: 246, y: 96,  r: 46, kind: "mirror" },
      { x: 188, y: 188, r: 42, kind: "mirror" },
      { x: 292, y: 196, r: 26, kind: "diffuse" }
    ];
    var eye = { x: 20, y: 150 }, aim = { x: 150, y: 120 }, depth = 5;

    function trace() {
      var o = eye, d = vnorm(vsub(aim, o));
      var path = [o], ignore = null, bounces = 0, reason = "left the scene", bp = [];
      for (var k = 0; k <= depth; k++) {
        var h = sceneHit(o, d, world, EPS, ignore);
        if (!h) { path.push(vadd(o, vscale(d, 640))); reason = "left the scene"; break; }
        path.push(h.point); bp.push(h);
        if (h.obj.kind !== "mirror") { reason = "was absorbed by a diffuse surface"; break; }
        if (k === depth) { reason = "stopped at the recursion-depth limit"; break; }
        bounces++;
        d = vnorm(reflectV(d, h.normal));
        o = h.point; ignore = h.obj;
      }
      return { path: path, bounces: bounces, reason: reason, bp: bp };
    }
    function render() {
      var ctx = st.ctx;
      clearBg(ctx);
      drawObjects(ctx, world);
      var tr = trace();
      for (var i = 0; i < tr.path.length - 1; i++)
        rayLine(ctx, tr.path[i], tr.path[i + 1], cssVar("--accent"), 2.4);
      tr.bp.forEach(function (h, i) {
        arrow(ctx, h.point, h.normal, 16, hexA(cssVar("--goal"), 0.9), 2);
        dot2(ctx, h.point, 4.4, cssVar("--path"));
        ctx.font = "700 8px ui-sans-serif, sans-serif";
        ctx.fillStyle = cssVar("--ink");
        ctx.fillText(String(i + 1), h.point.x + 6, h.point.y - 6);
      });
      dot2(ctx, eye, 4, cssVar("--ink"));
      dot2(ctx, aim, 3.4, cssVar("--accent-d"));
      drawActive(ctx, aim, "aim");
      st.statBounce.set(String(tr.bounces));
      st.statDepth.set(String(depth));
      st.desc.textContent = "The ray reflected " + tr.bounces + " time" +
        (tr.bounces === 1 ? "" : "s") + " and then " + tr.reason +
        ". The recursion-depth limit is " + depth + ".";
      st.fbBody.innerHTML = "<dl>" + tr.path.map(function (p, i) {
        return "<dt>" + (i === 0 ? "Eye" : "Point " + i) + "</dt><dd>" +
          Math.round(p.x) + ", " + Math.round(p.y) + "</dd>";
      }).join("") + "</dl><p>The ray " + tr.reason + " after " + tr.bounces +
        " reflection" + (tr.bounces === 1 ? "" : "s") + ".</p>";
      return tr;
    }
    var announce = debounce(function () {
      var tr = trace();
      setStatus(st.status, "The ray reflected " + tr.bounces + " time" +
        (tr.bounces === 1 ? "" : "s") + ", then " + tr.reason + ".",
        tr.reason.indexOf("limit") >= 0 ? "" : "win");
    }, 360);

    var depthS = slider(st.uid + "-d", "Depth", 0, 9, 1, depth,
      function (v) { return v + (v === 1 ? " bounce" : " bounces"); },
      function (v) { depth = v; render();
        setStatus(st.status, "Recursion depth set to " + v + ". Without a limit a " +
          "ray between facing mirrors would never terminate."); });
    st.controls.append(group([depthS.field]));

    bindPointer(st.canvas, st.cw, function (p) { aim = p; }, function () { render(); announce(); });
    st.canvas.addEventListener("keydown", function (e) {
      var d = arrowDelta(e);
      if (!d) return;
      e.preventDefault();
      aim.x = clamp(aim.x + d.x, 4, LW - 4);
      aim.y = clamp(aim.y + d.y, 4, LH - 4);
      render(); announce();
    });

    st.statBounce = statBox(" reflections");
    st.statDepth = statBox(" depth limit");
    st.stats.append(st.statBounce.wrap, st.statDepth.wrap);
    st.legend.append(
      legendItem({ background: cssVar("--accent") }, "Ray path"),
      legendItem({ background: cssVar("--path") }, "Reflection point"),
      legendItem({ background: cssVar("--goal") }, "Surface normal"),
      legendItem({ boxShadow: "inset 0 0 0 2px " + cssVar("--ink") }, "Mirror (dashed inner ring)"));
    mount.appendChild(st.fig);
    render();
  }

  /* ==================================================================== *
   *  Figure 6 — the rendering equation and Monte-Carlo path tracing       *
   * ==================================================================== */
  function globalDemo(mount, config) {
    var st = makeStage({ title: "Global illumination by sampling",
      help: "An interactive ray-tracing figure. The light is focusable: with " +
        "the figure focused, the arrow keys move it and a held Shift moves it " +
        "further. A single click or tap places the light. The Samples slider " +
        "sets how many random rays estimate the light at each floor point; the " +
        "Add samples button accumulates them gradually. Press Tab to leave the " +
        "figure.",
      status: "Each floor point is shaded by averaging many randomly aimed rays.",
      caption: config.caption,
      fallback: "Show the noise against sample count as a table" });
    var world = [
      { x: 124, y: 116, r: 30, kind: "diffuse" },
      { x: 226, y: 132, r: 34, kind: "diffuse" }
    ];
    var floorY = LH - 26, fx0 = 24, fx1 = LW - 24;
    var light = { half: 34, y: 26, cx: 200 };
    var spp = 16, EMIT = 1.0, ALB = 0.62;
    var refCache = null, accum = null, accumN = 0, timer = null;

    function lightSeg() {
      return { a: { x: light.cx - light.half, y: light.y },
               b: { x: light.cx + light.half, y: light.y } };
    }
    /* the radiance arriving along one ray: emitted light if it reaches the
       area light directly, or one diffuse bounce toward the light if it does
       not. This is the honest core of the rendering equation — direct light
       plus a single indirect bounce — not the full recursive integral. */
    function radiance(o, d, rnd) {
      var seg = lightSeg();
      var sg = raySegment(o, d, seg.a, seg.b);
      var oh = sceneHit(o, d, world, EPS);
      if (sg && (!oh || sg.t < oh.t)) return EMIT;
      if (oh) {
        var lx = seg.a.x + rnd() * (seg.b.x - seg.a.x);
        var lp = { x: lx, y: seg.a.y };
        var bd = vnorm(vsub(lp, oh.point));
        if (vdot(bd, oh.normal) > 0) {
          var bs = raySegment(oh.point, bd, seg.a, seg.b);
          var bo = sceneHit(oh.point, bd, world, EPS, oh.obj);
          if (bs && (!bo || bs.t < bo.t))
            return ALB * EMIT * Math.max(0, vdot(bd, oh.normal));
        }
      }
      return 0;
    }
    /* a Monte-Carlo estimate of the light reaching a floor point: average
       over s rays drawn uniformly across the upward half-circle */
    function estimate(x, s, rnd) {
      var p = { x: x, y: floorY }, sum = 0;
      for (var i = 0; i < s; i++) {
        var a = -(rnd() * Math.PI);
        var d = { x: Math.cos(a), y: Math.sin(a) };
        sum += radiance(p, d, rnd) * Math.max(0, -d.y);
      }
      return Math.PI / s * sum;
    }
    function reference() {
      var rnd = mulberry32(98765), arr = [];
      for (var x = fx0; x < fx1; x++) arr.push(estimate(x, 640, rnd));
      return arr;
    }
    function render(values) {
      var ctx = st.ctx;
      clearBg(ctx);
      drawObjects(ctx, world);
      var seg = lightSeg();
      rayLine(ctx, seg.a, seg.b, cssVar("--path"), 6);
      ctx.lineWidth = 2; ctx.strokeStyle = cssVar("--ink");
      ctx.beginPath(); ctx.moveTo(fx0, floorY); ctx.lineTo(fx1, floorY); ctx.stroke();
      for (var i = 0; i < values.length; i++) {
        var b = clamp(values[i] * 1.35, 0, 1);
        var g = Math.round(40 + b * 200);
        ctx.fillStyle = "rgb(" + g + "," + Math.round(g * 0.92) + "," + Math.round(g * 0.78) + ")";
        ctx.fillRect(fx0 + i, floorY + 1, 1.5, 12);
      }
      drawActive(ctx, { x: light.cx, y: light.y }, "light");
      if (!refCache) refCache = reference();
      var noise = 0;
      for (var k = 0; k < values.length; k++) {
        var diff = values[k] - refCache[k]; noise += diff * diff;
      }
      noise = Math.sqrt(noise / values.length);
      st.statSpp.set(String(accumN || spp));
      st.statNoise.set(noise.toFixed(3));
      st.desc.textContent = "Each of the " + values.length + " floor points is " +
        "shaded by averaging " + (accumN || spp) + " randomly aimed rays. The " +
        "root-mean-square noise against a 640-sample reference is " +
        noise.toFixed(3) + ". Noise falls roughly as one over the square root " +
        "of the sample count.";
      st.fbBody.innerHTML = "<dl><dt>Samples per point</dt><dd>" +
        (accumN || spp) + "</dd><dt>RMS noise vs reference</dt><dd>" +
        noise.toFixed(3) + "</dd><dt>Expected scaling</dt><dd>noise ∝ 1 / √ samples</dd></dl>";
      return noise;
    }
    function fullRender(s) {
      var rnd = mulberry32(((light.cx * 131 + s) | 0) >>> 0), arr = [];
      for (var x = fx0; x < fx1; x++) arr.push(estimate(x, s, rnd));
      accum = null; accumN = 0;
      return render(arr);
    }
    function stopAccum() { if (timer) { clearTimeout(timer); timer = null; } }
    function accumulate() {
      stopAccum();
      if (reduceMQ.matches) {
        var n = render(fullValues(spp)); finishMsg(spp, n); return;
      }
      var w = fx1 - fx0;
      accum = new Array(w); for (var i = 0; i < w; i++) accum[i] = 0;
      accumN = 0;
      addBtn.disabled = true;
      var rndSeed = ((light.cx * 911) | 0) >>> 0;
      var tick = function () {
        var batch = 4;
        var rnd = mulberry32((rndSeed = (rndSeed + 2654435761) >>> 0));
        for (var x = 0; x < w; x++) accum[x] += estimate(fx0 + x, batch, rnd);
        accumN += batch;
        /* accum[x] holds the sum of (accumN / batch) per-tick estimates, each
           of which is itself an average; dividing by their count gives the
           running Monte-Carlo estimate at the current sample total. */
        var vals = accum.map(function (v) { return v / (accumN / batch); });
        var noise = render(vals);
        if (accumN >= spp) { addBtn.disabled = false; finishMsg(accumN, noise); return; }
        timer = setTimeout(tick, 60);
      };
      tick();
    }
    function fullValues(s) {
      var rnd = mulberry32(((light.cx * 131 + s) | 0) >>> 0), arr = [];
      for (var x = fx0; x < fx1; x++) arr.push(estimate(x, s, rnd));
      accumN = s;
      return arr;
    }
    function finishMsg(n, noise) {
      setStatus(st.status, "Converged at " + n + " samples per point. The noise " +
        "against the reference is " + noise.toFixed(3) +
        (n >= 128 ? " — the estimate is now smooth." :
         " — fewer samples leave visible grain."),
        n >= 128 ? "win" : "");
    }

    var sppS = slider(st.uid + "-s", "Samples", 1, 256, 1, spp,
      function (v) { return v + (v === 1 ? " ray" : " rays"); },
      function (v) { spp = v; });
    var addBtn = btn("btn btn-primary", "Add samples");
    addBtn.addEventListener("click", accumulate);
    st.controls.append(group([addBtn]), group([sppS.field], true));

    bindPointer(st.canvas, st.cw, function (p) {
      light.cx = clamp(p.x, fx0 + light.half, fx1 - light.half);
    }, function () { stopAccum(); fullRender(spp); });
    st.canvas.addEventListener("keydown", function (e) {
      var d = arrowDelta(e);
      if (!d) return;
      e.preventDefault();
      light.cx = clamp(light.cx + d.x, fx0 + light.half, fx1 - light.half);
      stopAccum(); var n = fullRender(spp);
      announce(n);
    });
    var announce = debounce(function (n) {
      setStatus(st.status, "Light moved. At " + spp + " samples per point the " +
        "noise reads " + n.toFixed(3) + ". Add samples to drive it down.");
    }, 360);

    st.statSpp = statBox(" samples per point");
    st.statNoise = statBox(" RMS noise");
    st.stats.append(st.statSpp.wrap, st.statNoise.wrap);
    st.legend.append(
      legendItem({ background: cssVar("--path") }, "Area light"),
      legendItem({ background: "rgb(40,37,31)" }, "Floor point, little light"),
      legendItem({ background: "rgb(240,221,187)" }, "Floor point, much light"));
    mount.appendChild(st.fig);
    fullRender(spp);
  }

  /* ---- reading progress bar ------------------------------------------ */
  function initProgress(barId) {
    var bar = document.getElementById(barId);
    if (!bar) return;
    function upd() {
      var h = document.documentElement;
      var max = h.scrollHeight - h.clientHeight;
      bar.style.width = (max <= 0 ? 0 : clamp(h.scrollTop / max, 0, 1) * 100) + "%";
    }
    global.addEventListener("scroll", upd, { passive: true });
    global.addEventListener("resize", upd);
    upd();
  }

  function run(config, fn) {
    var mount = typeof config.mount === "string"
      ? document.querySelector(config.mount) : config.mount;
    if (mount) fn(mount, config);
  }
  global.Radiance = {
    camera: function (c) { run(c, cameraDemo); },
    intersection: function (c) { run(c, intersectDemo); },
    shading: function (c) { run(c, shadingDemo); },
    shadows: function (c) { run(c, shadowDemo); },
    reflection: function (c) { run(c, reflectionDemo); },
    globalIllumination: function (c) { run(c, globalDemo); },
    initProgress: initProgress
  };
})(window);
