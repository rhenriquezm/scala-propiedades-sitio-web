(function () {
  "use strict";

  // La página ya viene completa desde el servidor: este código solo mejora la galería,
  // el video, el botón de compartir y el regreso al catálogo.
  function $(sel, raiz) { return (raiz || document).querySelector(sel); }
  function el(tag, attrs, hijos) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === "text") n.textContent = attrs[k];
      else n.setAttribute(k, attrs[k]);
    });
    (hijos || []).forEach(function (h) { if (h) n.appendChild(h); });
    return n;
  }

  /* Volver al catálogo: si se llegó desde el inicio o desde /propiedades/, "Atrás" devuelve la página tal como estaba. */
  var volver = $("[data-volver]");
  if (volver) {
    volver.addEventListener("click", function (e) {
      var ref = document.referrer && new URL(document.referrer, location.href);
      var desdeInicio = ref && ref.origin === location.origin && (ref.pathname === "/" || ref.pathname === "/propiedades/");
      if (desdeInicio && history.length > 1 && !e.metaKey && !e.ctrlKey && !e.shiftKey) {
        e.preventDefault();
        history.back();
      }
    });
  }

  /* Compartir: menú del dispositivo o, si no existe, copiar el enlace. */
  var compartir = $(".compartir");
  var aviso = $("#compartir-estado");
  if (compartir) {
    var canonico = $('link[rel="canonical"]');
    var enlace = canonico ? canonico.href : location.href;
    var titulo = $("h1") ? $("h1").textContent : document.title;
    var decir = function (t) {
      aviso.textContent = t;
      setTimeout(function () { if (aviso.textContent === t) aviso.textContent = ""; }, 4000);
    };
    if (navigator.share || (navigator.clipboard && navigator.clipboard.writeText)) {
      compartir.hidden = false;
      compartir.addEventListener("click", function () {
        if (navigator.share) {
          navigator.share({ title: titulo, text: titulo, url: enlace }).catch(function () { /* canceló */ });
        } else {
          navigator.clipboard.writeText(enlace).then(
            function () { decir("Enlace copiado. Ya puedes pegarlo donde quieras."); },
            function () { decir("No pudimos copiar el enlace. Cópialo desde la barra del navegador."); }
          );
        }
      });
    }
  }

  /* Galería */
  var galeria = $("[data-galeria]");
  if (!galeria) return;
  var diapositivas = Array.prototype.slice.call(galeria.querySelectorAll(".diapositiva"));
  var miniaturas = Array.prototype.slice.call(galeria.querySelectorAll(".mini"));
  var contador = $(".contador", galeria);
  var actual = 0;
  var total = diapositivas.length;

  function detenerVideo() {
    var r = $(".reproductor", galeria);
    var marco = r && $("iframe", r);
    if (marco) { marco.remove(); $(".abrir", r).hidden = false; }
  }

  function mostrar(i, enfocar) {
    i = (i + total) % total;
    if (i !== actual) detenerVideo(); // al cambiar de imagen el video se detiene
    diapositivas.forEach(function (d, n) {
      d.hidden = n !== i;
      d.classList.toggle("activa", n === i);
    });
    miniaturas.forEach(function (m, n) {
      if (n === i) {
        m.setAttribute("aria-current", "true");
        var lista = m.closest(".miniaturas");
        lista.scrollLeft = m.offsetLeft - (lista.clientWidth - m.offsetWidth) / 2;
      } else m.removeAttribute("aria-current");
    });
    if (contador) contador.textContent = (i + 1) + " / " + total;
    actual = i;
    if (enfocar) miniaturas[i].focus();
  }

  if (total > 1) {
    Array.prototype.forEach.call(galeria.querySelectorAll(".flecha-galeria, .contador"), function (n) { n.hidden = false; });
    miniaturas.forEach(function (m, i) {
      m.addEventListener("click", function (e) { e.preventDefault(); mostrar(i); });
    });
    $(".anterior", galeria).addEventListener("click", function () { mostrar(actual - 1); });
    $(".siguiente", galeria).addEventListener("click", function () { mostrar(actual + 1); });
    galeria.addEventListener("keydown", function (e) {
      if (e.target.closest("iframe") || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
      e.preventDefault();
      mostrar(actual + (e.key === "ArrowRight" ? 1 : -1), !!e.target.closest(".miniaturas"));
    });
    var inicioX = null;
    var visor = $(".diapositivas", galeria);
    visor.addEventListener("touchstart", function (e) { inicioX = e.touches[0].clientX; }, { passive: true });
    visor.addEventListener("touchend", function (e) {
      var dx = inicioX === null ? 0 : e.changedTouches[0].clientX - inicioX;
      if (Math.abs(dx) > 45) mostrar(actual + (dx < 0 ? 1 : -1));
      inicioX = null;
    }, { passive: true });
  }

  /* Video: YouTube solo se carga si la persona lo pide. */
  var reproductor = $(".reproductor[data-incrusta]", galeria);
  if (reproductor) {
    var abrir = $(".abrir", reproductor);
    abrir.addEventListener("click", function (e) {
      e.preventDefault();
      var marco = el("iframe", {
        src: "https://www.youtube-nocookie.com/embed/" + encodeURIComponent(reproductor.getAttribute("data-video")) + "?autoplay=1&rel=0&playsinline=1",
        title: "Video: " + reproductor.getAttribute("data-titulo"),
        allow: "autoplay; encrypted-media; picture-in-picture; fullscreen",
        allowfullscreen: "",
        referrerpolicy: "strict-origin-when-cross-origin",
        sandbox: "allow-scripts allow-same-origin allow-presentation allow-popups"
      });
      abrir.hidden = true;
      reproductor.appendChild(marco);
      marco.focus();
    });
  }

  /* Ampliar: las fotos se ven en grande sobre un fondo oscuro. */
  var fotos = diapositivas.map(function (d, n) { return { n: n, img: $("img[data-ampliar]", d) }; })
    .filter(function (f) { return f.img; });
  var grande = null;
  var imagenGrande, contadorGrande, indice = 0;

  function verGrande(k) {
    indice = (k + fotos.length) % fotos.length;
    var f = fotos[indice].img;
    imagenGrande.src = f.src;
    imagenGrande.alt = f.alt;
    contadorGrande.textContent = fotos.length > 1 ? (indice + 1) + " / " + fotos.length : "";
  }

  function ampliar(k) {
    if (!grande) {
      imagenGrande = el("img", { class: "foto-grande", alt: "" });
      contadorGrande = el("p", { class: "contador-grande", "aria-live": "polite" });
      var cerrar = el("button", { type: "button", class: "grande-cerrar", "aria-label": "Cerrar", text: "×" });
      cerrar.addEventListener("click", function () { grande.close(); });
      var hijos = [cerrar, imagenGrande, contadorGrande];
      if (fotos.length > 1) {
        var ant = el("button", { type: "button", class: "flecha-galeria anterior", "aria-label": "Foto anterior", text: "‹" });
        var sig = el("button", { type: "button", class: "flecha-galeria siguiente", "aria-label": "Foto siguiente", text: "›" });
        ant.addEventListener("click", function () { verGrande(indice - 1); });
        sig.addEventListener("click", function () { verGrande(indice + 1); });
        hijos.push(ant, sig);
      }
      grande = el("dialog", { class: "foto-ampliada", "aria-label": "Foto ampliada" }, hijos);
      grande.addEventListener("click", function (e) { if (e.target === grande) grande.close(); });
      grande.addEventListener("keydown", function (e) {
        if (fotos.length < 2 || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
        e.preventDefault();
        verGrande(indice + (e.key === "ArrowRight" ? 1 : -1));
      });
      grande.addEventListener("close", function () {
        mostrar(fotos[indice].n); // la galería queda en la foto que se estaba viendo
      });
      document.body.appendChild(grande);
    }
    verGrande(k);
    grande.showModal();
  }

  fotos.forEach(function (f, k) {
    f.img.tabIndex = 0;
    f.img.setAttribute("role", "button");
    f.img.setAttribute("aria-label", "Ampliar: " + f.img.alt);
    f.img.addEventListener("click", function () { ampliar(k); });
    f.img.addEventListener("keydown", function (e) {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); ampliar(k); }
    });
  });
})();
