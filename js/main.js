(function () {
  'use strict';
  var root = document.documentElement;
  root.classList.add('js');
  var reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function ease(t) { return 1 - Math.pow(1 - t, 3); }
  function $$(s, el) { return Array.prototype.slice.call((el || document).querySelectorAll(s)); }

  /* ---------- 3D pages: each sheet swings in and out with the scroll ---------- */
  var sheets = $$('.sheet'), canvas = document.getElementById('fluid'), ticking = false;
  function paint() {
    ticking = false;
    var vh = window.innerHeight;
    if (canvas) canvas.style.opacity = String(1 - 0.45 * clamp(window.scrollY / vh, 0, 1));
    if (reduce) return;
    sheets.forEach(function (s) {
      var r = s.parentElement.getBoundingClientRect();
      if (r.bottom < -200 || r.top > vh + 200) return;
      var enter = clamp((vh - r.top) / (vh * 0.75), 0, 1);
      var exit = clamp(r.bottom / (vh * 0.4), 0, 1);
      var e = 1 - ease(enter), x = 1 - ease(exit);
      s.style.transformOrigin = x > 0 ? '50% 100%' : '50% 0%';
      s.style.transform = 'translateZ(' + (-(e + x) * 160).toFixed(1) + 'px) rotateX(' + (e * 24 - x * 24).toFixed(2) + 'deg)';
      s.style.opacity = String(1 - 0.5 * e - 0.6 * x);
      s.style.setProperty('--wd', (75 + 25 * enter).toFixed(1));
    });
  }
  function request() { if (!ticking) { ticking = true; requestAnimationFrame(paint); } }
  window.addEventListener('scroll', request, { passive: true });
  window.addEventListener('resize', request);
  paint();

  /* ---------- nav: mark the section in view ---------- */
  var links = $$('.nav nav a');
  if ('IntersectionObserver' in window) {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (!en.isIntersecting) return;
        links.forEach(function (a) { a.classList.toggle('on', a.getAttribute('href') === '#' + en.target.id); });
      });
    }, { rootMargin: '-45% 0px -50% 0px' });
    sheets.forEach(function (s) { io.observe(s); });
  }

  /* ---------- experience: a row of cards you scroll sideways ---------- */
  (function () {
    var deck = document.querySelector('.deck');
    if (!deck) return;
    var cards = $$('.role', deck), rail = document.querySelector('.deck-rail');
    var count = document.querySelector('.deck-count');
    var prev = document.querySelector('[data-deck="prev"]'), next = document.querySelector('[data-deck="next"]');
    var active = -1, queued = false, dragged = false;
    function go(i) {
      i = clamp(i, 0, cards.length - 1);
      var c = cards[i];
      deck.scrollTo({ left: c.offsetLeft - deck.offsetLeft - (deck.clientWidth - c.offsetWidth) / 2, behavior: reduce ? 'auto' : 'smooth' });
    }
    cards.forEach(function (c, i) {
      var b = document.createElement('button');
      b.type = 'button';
      b.textContent = c.querySelector('.role-org').textContent.split(',')[0];
      b.addEventListener('click', function () { go(i); });
      rail.appendChild(b);
      c.addEventListener('click', function (e) {
        if (dragged) { dragged = false; return; }
        if (i !== active && !e.target.closest('a')) go(i);
      });
    });
    var pills = $$('button', rail);
    function update() {
      queued = false;
      var box = deck.getBoundingClientRect(), mid = box.left + box.width / 2, best = 0, bestD = Infinity;
      cards.forEach(function (c, i) {
        c.style.transform = '';
        var r = c.getBoundingClientRect(), d = (r.left + r.width / 2 - mid) / r.width, a = Math.abs(d);
        if (a < bestD) { bestD = a; best = i; }
        if (!reduce) c.style.transform = 'perspective(1300px) rotateY(' + (clamp(d, -1.2, 1.2) * -24).toFixed(2) + 'deg) scale(' + (1 - Math.min(a, 1.2) * 0.07).toFixed(3) + ')';
        c.style.opacity = String(1 - Math.min(a, 1) * 0.45);
      });
      if (best !== active) {
        active = best;
        pills.forEach(function (b, j) { b.setAttribute('aria-pressed', j === active ? 'true' : 'false'); });
        cards.forEach(function (c, j) { c.classList.toggle('active', j === active); });
        count.textContent = (active + 1) + ' of ' + cards.length;
        prev.disabled = active === 0; next.disabled = active === cards.length - 1;
      }
    }
    function queue() { if (!queued) { queued = true; requestAnimationFrame(update); } }
    deck.addEventListener('scroll', queue, { passive: true });
    window.addEventListener('resize', queue);
    prev.addEventListener('click', function () { go(active - 1); });
    next.addEventListener('click', function () { go(active + 1); });
    deck.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowLeft') { go(active - 1); e.preventDefault(); }
      if (e.key === 'ArrowRight') { go(active + 1); e.preventDefault(); }
    });
    /* drag to scroll with a mouse; touch and trackpads scroll natively */
    var startX = null, startLeft = 0;
    deck.addEventListener('pointerdown', function (e) {
      if (e.pointerType !== 'mouse' || e.button !== 0) return;
      startX = e.clientX; startLeft = deck.scrollLeft; dragged = false;
    });
    window.addEventListener('pointermove', function (e) {
      if (startX === null) return;
      if (Math.abs(e.clientX - startX) > 4) deck.classList.add('dragging');
      if (deck.classList.contains('dragging')) deck.scrollLeft = startLeft - (e.clientX - startX);
    });
    window.addEventListener('pointerup', function () {
      if (startX === null) return;
      startX = null;
      if (deck.classList.contains('dragging')) { deck.classList.remove('dragging'); dragged = true; go(active); setTimeout(function () { dragged = false; }, 0); }
    });
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(queue);
    update();
  })();

  /* ---------- projects: an endless row that drifts sideways; click a card to turn it over ---------- */
  (function () {
    var row = document.querySelector('.projects');
    if (!row) return;
    var originals = $$('.proj', row), clones = [];
    /* a second copy of the cards lets the row wrap around without a jump */
    if (!reduce) {
      originals.forEach(function (p) {
        var c = p.cloneNode(true);
        c.setAttribute('aria-hidden', 'true'); c.removeAttribute('tabindex');
        $$('a', c).forEach(function (l) { l.tabIndex = -1; });
        row.appendChild(c); clones.push(c);
      });
    }
    var all = originals.concat(clones);
    function anyOpen() { return all.some(function (p) { return p.classList.contains('flipped'); }); }
    all.forEach(function (p) {
      var back = p.querySelector('.back');
      back.setAttribute('inert', '');
      function flip() {
        var to = !p.classList.contains('flipped');
        p.classList.toggle('flipped', to);
        if (to) back.removeAttribute('inert'); else back.setAttribute('inert', '');
        if (!to) kick();
      }
      p.addEventListener('click', function (e) { if (!e.target.closest('a')) flip(); });
      p.addEventListener('keydown', function (e) {
        if (e.target === p && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); flip(); }
      });
    });
    if (reduce) return;
    /* the row keeps moving until a card is open, and starts again once every card is closed */
    var visible = false, running = false, pos = 0, last = -1, SPEED = 0.6;
    function tick() {
      if (!visible || anyOpen()) { running = false; return; }
      if (Math.abs(row.scrollLeft - last) > 2) pos = row.scrollLeft;   /* someone scrolled by hand */
      var loop = clones[0].offsetLeft - originals[0].offsetLeft;
      pos += SPEED;
      if (pos >= loop) pos -= loop;
      row.scrollLeft = pos; last = row.scrollLeft;
      requestAnimationFrame(tick);
    }
    function kick() { if (!running && visible && !anyOpen()) { running = true; last = row.scrollLeft; pos = last; requestAnimationFrame(tick); } }
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(function (en) { visible = en[0].isIntersecting; kick(); }, { threshold: 0.2 }).observe(row);
    } else { visible = true; kick(); }
  })();

  /* ---------- skills: bubbles you can push, drag and throw ---------- */
  (function () {
    var list = document.querySelector('.skills');
    if (!list) return;
    var items = $$('li', list), legend = $$('.legend button');
    var current = null, bodies = [], W = 0, H = 0, live = false, awake = false, visible = false;
    var pointer = { x: -999, y: -999, held: null, vx: 0, vy: 0 };

    legend.forEach(function (b) {
      b.setAttribute('aria-pressed', 'false');
      b.addEventListener('click', function () {
        current = current === b.dataset.cat ? null : b.dataset.cat;
        legend.forEach(function (o) { o.setAttribute('aria-pressed', o.dataset.cat === current ? 'true' : 'false'); });
        list.classList.toggle('filtered', !!current);
        items.forEach(function (li) { li.classList.toggle('lit', li.dataset.cat === current); });
        bodies.forEach(function (o) { if (o.el.dataset.cat === current) { o.vy -= 9 + Math.random() * 6; o.vx += (Math.random() - 0.5) * 8; } });
        wake();
      });
    });
    if (reduce) return;

    function setup() {
      var w = list.clientWidth || list.parentElement.clientWidth;
      var small = w < 520, area = 0, px = small ? 12.5 : 14.4;
      var ctx = document.createElement('canvas').getContext('2d');
      ctx.font = '600 ' + px + 'px ' + getComputedStyle(list).fontFamily;
      bodies = items.map(function (el) {
        var len = el.textContent.length, widest = 0;
        el.textContent.split(/[\s-]+/).forEach(function (wd) { widest = Math.max(widest, ctx.measureText(wd).width); });
        var r = Math.max(((small ? 30 : 38) + (small ? 11 : 13.5) * Math.sqrt(len)) / 2, widest / 2 + (small ? 9 : 12));
        area += Math.PI * r * r;
        return { el: el, r: r, x: 0, y: 0, vx: 0, vy: 0 };
      });
      W = w; H = Math.max(380, Math.round(area * 1.45 / W));
      list.classList.add('live'); root.classList.add('js-skills');
      list.style.height = H + 'px';
      bodies.forEach(function (o) {
        o.el.style.width = o.el.style.height = o.r * 2 + 'px';
        o.el.style.fontSize = px + 'px';
        o.x = o.r + Math.random() * (W - 2 * o.r);
        o.y = o.r + Math.random() * (H - 2 * o.r);
      });
      live = true; wake();
    }
    function wake() { if (live && !awake && visible) { awake = true; requestAnimationFrame(tick); } }
    var still = 0;
    function tick() {
      if (!visible) { awake = false; return; }
      var cx = W / 2, cy = H / 2, i, j, o, energy = 0;
      for (i = 0; i < bodies.length; i++) {
        o = bodies[i];
        if (o === pointer.held) continue;
        o.vx += (cx - o.x) * 0.0006; o.vy += (cy - o.y) * 0.0025;
        var dx = o.x - pointer.x, dy = o.y - pointer.y, d2 = dx * dx + dy * dy, reach = o.r + 46;
        if (!pointer.held && d2 < reach * reach && d2 > 0.01) {
          var d = Math.sqrt(d2), f = (reach - d) / reach * 1.6;
          o.vx += dx / d * f; o.vy += dy / d * f;
        }
        o.vx *= 0.9; o.vy *= 0.9;
        o.x += o.vx; o.y += o.vy;
        energy += o.vx * o.vx + o.vy * o.vy;
      }
      for (var k = 0; k < 4; k++) {
        for (i = 0; i < bodies.length; i++) {
          var a = bodies[i];
          for (j = i + 1; j < bodies.length; j++) {
            var b = bodies[j], ddx = b.x - a.x, ddy = b.y - a.y, min = a.r + b.r + 3, dd = ddx * ddx + ddy * ddy;
            if (dd >= min * min) continue;
            var dist = Math.sqrt(dd) || 0.01, push = (min - dist) / 2, nx = ddx / dist, ny = ddy / dist;
            var wa = a === pointer.held ? 0 : (b === pointer.held ? 2 : 1), wb = 2 - wa;
            a.x -= nx * push * wa; a.y -= ny * push * wa; b.x += nx * push * wb; b.y += ny * push * wb;
            if (k === 0) { a.vx -= nx * push * 0.05 * wa; a.vy -= ny * push * 0.05 * wa; b.vx += nx * push * 0.05 * wb; b.vy += ny * push * 0.05 * wb; }
          }
          if (a.x < a.r) { a.x = a.r; a.vx *= -0.5; } else if (a.x > W - a.r) { a.x = W - a.r; a.vx *= -0.5; }
          if (a.y < a.r) { a.y = a.r; a.vy *= -0.5; } else if (a.y > H - a.r) { a.y = H - a.r; a.vy *= -0.5; }
        }
      }
      for (i = 0; i < bodies.length; i++) {
        o = bodies[i];
        o.x = clamp(o.x, o.r, W - o.r); o.y = clamp(o.y, o.r, H - o.r);
        o.el.style.transform = 'translate(' + (o.x - o.r).toFixed(1) + 'px,' + (o.y - o.r).toFixed(1) + 'px)';
      }
      still = energy < 0.02 && !pointer.held ? still + 1 : 0;
      if (still > 90) { awake = false; still = 0; return; }
      requestAnimationFrame(tick);
    }
    function local(e) { var r = list.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
    list.addEventListener('pointermove', function (e) {
      var p = local(e);
      if (pointer.held) {
        pointer.vx = p.x - pointer.held.x; pointer.vy = p.y - pointer.held.y;
        pointer.held.x = clamp(p.x, pointer.held.r, W - pointer.held.r);
        pointer.held.y = clamp(p.y, pointer.held.r, H - pointer.held.r);
      }
      pointer.x = p.x; pointer.y = p.y; wake();
    });
    list.addEventListener('pointerleave', function () { pointer.x = pointer.y = -999; });
    list.addEventListener('pointerdown', function (e) {
      var li = e.target.closest('li'); if (!li) return;
      var o = bodies[items.indexOf(li)]; if (!o) return;
      pointer.held = o; pointer.vx = pointer.vy = 0; li.classList.add('held');
      try { li.setPointerCapture(e.pointerId); } catch (err) {}
      e.preventDefault(); wake();
    });
    function drop() {
      if (!pointer.held) return;
      pointer.held.vx = clamp(pointer.vx, -40, 40); pointer.held.vy = clamp(pointer.vy, -40, 40);
      pointer.held.el.classList.remove('held'); pointer.held = null;
    }
    list.addEventListener('pointerup', drop);
    list.addEventListener('pointercancel', drop);

    var timer;
    window.addEventListener('resize', function () {
      clearTimeout(timer);
      timer = setTimeout(function () { if (Math.abs((list.clientWidth || 0) - W) > 4) setup(); }, 200);
    });
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(function (en) { visible = en[0].isIntersecting; wake(); }).observe(list);
    } else { visible = true; }
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(setup); else setup();
  })();
})();
