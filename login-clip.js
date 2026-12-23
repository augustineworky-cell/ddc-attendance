/* login-clip.js - looping muted video behind the phone login. Does not touch login logic. */
(function () {
  'use strict';
  var root = document.documentElement;
  if (!root.classList.contains('lclip')) return;

  var POSTER = 'staffly-login-mobile-poster.jpg', SRC = 'staffly-login-mobile.mp4', FADE = 0.4;

  function addTagline() {
    var box = document.querySelector('#loginView .login-card-container');
    var card = box && box.querySelector('.login-card');
    if (!box || !card || document.getElementById('lclipTagline')) return;
    var t = document.createElement('p');
    t.id = 'lclipTagline'; t.className = 'lclip-tagline'; t.textContent = 'Welcome Back';
    box.insertBefore(t, card);
  }

  function addVideo() {
    var wrap = document.querySelector('#loginView .mobile-login-wrapper');
    if (!wrap || wrap.querySelector('.lclip-vid')) return;

    var reduce = false;
    try { reduce = matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) {}
    var conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
    if (reduce || (conn && conn.saveData)) return;   /* poster only (painted by doom.css) */

    var v = document.createElement('video');
    v.className = 'lclip-vid';
    v.setAttribute('aria-hidden', 'true');
    v.tabIndex = -1;
    /* muted + playsinline must be set before src, otherwise iOS Safari refuses to autoplay */
    v.muted = true; v.defaultMuted = true; v.setAttribute('muted', '');
    v.playsInline = true; v.setAttribute('playsinline', ''); v.setAttribute('webkit-playsinline', '');
    v.loop = true; v.setAttribute('loop', '');
    v.disableRemotePlayback = true; v.setAttribute('disablepictureinpicture', '');
    v.preload = 'auto';
    v.poster = POSTER;
    v.src = SRC;
    wrap.insertBefore(v, wrap.firstChild);

    var started = false, dead = false, fading = false, inView = true, raf = 0;

    function giveUp() {   /* poster stays: it is a CSS layer under the video */
      if (dead) return;
      dead = true;
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
      try { v.pause(); } catch (e) {}
      v.classList.remove('is-on');
      v.removeAttribute('src');
      try { v.load(); } catch (e) {}
      if (v.parentNode) v.parentNode.removeChild(v);
    }

    /* loop point: fade out for the last FADE seconds, fade back in once it has restarted */
    function tick() {
      raf = 0;
      if (dead || v.paused) return;
      var d = v.duration, t = v.currentTime;
      if (d && isFinite(d) && d > FADE * 3) {
        if (!fading && t >= d - FADE - 0.05) { fading = true; v.classList.remove('is-on'); }
        else if (fading && t > 0.08 && t < d / 2) { fading = false; v.classList.add('is-on'); }
      }
      raf = requestAnimationFrame(tick);
    }

    function sync() {   /* play only while the login screen is really visible */
      if (!started || dead) return;
      if (inView && !document.hidden) {
        if (v.paused) { var p = v.play(); if (p && p.catch) p.catch(function () {}); }
      } else if (!v.paused) {
        v.pause();
      }
    }

    v.addEventListener('canplay', function () {
      var p = v.play();
      if (p && p.catch) p.catch(giveUp);   /* autoplay refused -> poster only */
    }, { once: true });
    v.addEventListener('playing', function () {
      if (!started) { started = true; v.classList.add('is-on'); }   /* fade in only when frames are really moving */
      if (!raf && !dead) raf = requestAnimationFrame(tick);
    });
    v.addEventListener('pause', function () { if (raf) { cancelAnimationFrame(raf); raf = 0; } });
    v.addEventListener('error', giveUp);

    if ('IntersectionObserver' in window) {
      new IntersectionObserver(function (entries) {
        inView = entries[entries.length - 1].isIntersecting;
        sync();
      }).observe(v);
    }
    document.addEventListener('visibilitychange', sync);
  }

  function init() { addTagline(); addVideo(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
