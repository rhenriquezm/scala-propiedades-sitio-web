(function () {
  "use strict";

  // Se editan desde el panel: llegan en el <body>.
  var WHATSAPP = document.body.getAttribute("data-whatsapp");
  var TIPOS = { departamento: "Departamento", casa: "Casa", terreno: "Terreno", parcela: "Parcela" };
  function $(sel) { return document.querySelector(sel); }

  // Crea nodos con textContent: nunca se interpreta HTML desde los datos.
  function el(tag, attrs, hijos) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === "text") n.textContent = attrs[k];
      else n.setAttribute(k, attrs[k]);
    });
    (hijos || []).forEach(function (h) { if (h) n.appendChild(h); });
    return n;
  }

  var pesos = new Intl.NumberFormat("es-CL", { style: "currency", currency: "CLP", maximumFractionDigits: 0 });

  function precio(p) { return pesos.format(p.precio); }
  function operacion(p) { return p.operacion === "arriendo" ? "En arriendo" : "En venta"; }
  function normalizar(t) { return String(t).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, ""); }
  function enlaceWhatsApp(texto) { return "https://wa.me/" + WHATSAPP + "?text=" + encodeURIComponent(texto); }

  function imagen(src, alt, clase) {
    return el("img", { src: src, alt: alt, class: clase || "", loading: "lazy", decoding: "async" });
  }

  // Con video: portada del video. Sin video: fotos propias o imagen referencial.
  function visual(p) {
    var hijos = [];
    if (p.video) {
      hijos.push(imagen(p.portada, "Video de " + p.titulo, "portada-video portada-" + p.tipo));
      hijos.push(el("span", { class: "play", "aria-hidden": "true" }));
    } else if (p.fotos && p.fotos.length) {
      hijos.push(imagen(p.fotos[0], p.titulo));
    } else {
      hijos.push(imagen("assets/img/referencial/" + p.tipo + ".jpg", "", "referencial"));
      hijos.push(el("span", { class: "aviso", text: "Imagen referencial" }));
    }
    hijos.push(el("span", { class: "etiqueta etiqueta-" + p.operacion, text: operacion(p) }));
    return el("div", { class: "visual" }, hijos);
  }

  function resumen(p) {
    var r = [];
    if (p.dormitorios) r.push(p.dormitorios + " dorm.");
    if (p.banos) r.push(p.banos + " baños");
    if (p.superficie) r.push(p.superficie);
    return r;
  }

  var datos = null; // llega desde la API
  var autoplay = false;
  var POR_PAGINA = 6;
  var pagina = 1;
  var grilla = $("#grilla");
  var conteo = $("#conteo");
  var form = $("#filtros");
  var ficha = $("#ficha");
  var origen = null;

  function tarjeta(p) {
    var enlace = el("a", { class: "tarjeta", href: "#propiedad/" + p.id }, [
      visual(p),
      el("div", { class: "tarjeta-cuerpo" }, [
        el("p", { class: "sobretitulo", text: TIPOS[p.tipo] + " · " + p.ubicacion }),
        el("h3", { text: p.titulo }),
        el("ul", { class: "rasgos" }, resumen(p).map(function (t) { return el("li", { text: t }); })),
        el("div", { class: "tarjeta-pie" }, [
          el("p", { class: "precio", text: precio(p) }),
          el("span", { class: "flecha", "aria-hidden": "true", text: "→" })
        ])
      ])
    ]);
    return el("li", {}, [enlace]);
  }

  function paginar(paginas) {
    var nav = $("#paginador");
    nav.hidden = paginas < 2;
    function boton(texto, destino, etiqueta) {
      var b = el("button", { type: "button", text: texto, "aria-label": etiqueta });
      if (destino < 1 || destino > paginas) b.disabled = true;
      else if (destino === pagina && texto === String(destino)) b.setAttribute("aria-current", "page");
      b.addEventListener("click", function () {
        pagina = destino;
        filtrar();
        $("#propiedades").scrollIntoView();
        var actual = nav.querySelector("[aria-current]");
        if (actual) actual.focus({ preventScroll: true });
      });
      return b;
    }
    var botones = [boton("←", pagina - 1, "Página anterior")];
    for (var i = 1; i <= paginas; i++) botones.push(boton(String(i), i, "Página " + i));
    botones.push(boton("→", pagina + 1, "Página siguiente"));
    nav.replaceChildren.apply(nav, botones);
  }

  // Al cambiar la búsqueda, los filtros o el orden se vuelve a la primera página.
  function reiniciar() {
    pagina = 1;
    filtrar();
  }

  function filtrar() {
    if (!datos) return;
    var q = normalizar(form.elements.q.value.trim());
    var op = form.elements.operacion.value;
    var tipo = form.elements.tipo.value;
    var orden = form.elements.orden.value;

    var lista = datos.filter(function (p) {
      var texto = normalizar([p.titulo, p.ubicacion, p.direccion, TIPOS[p.tipo], "Región del Maule"].join(" "));
      return (!q || texto.indexOf(q) !== -1) &&
        (!op || p.operacion === op) &&
        (!tipo || p.tipo === tipo);
    });
    if (orden) lista.sort(function (a, b) { return orden === "asc" ? a.precio - b.precio : b.precio - a.precio; });

    var paginas = Math.ceil(lista.length / POR_PAGINA);
    pagina = Math.max(1, Math.min(pagina, paginas));
    var inicio = (pagina - 1) * POR_PAGINA;
    grilla.replaceChildren.apply(grilla, lista.slice(inicio, inicio + POR_PAGINA).map(tarjeta));
    paginar(paginas);
    conteo.textContent = lista.length + (lista.length === 1 ? " propiedad" : " propiedades");
    $("#vacio").hidden = lista.length > 0;
    $("#limpiar").hidden = !(q || op || tipo || orden);
  }

  function reproductor(p) {
    var enlace = "https://youtube.com/shorts/" + encodeURIComponent(p.video);
    var caja = el("div", { class: "reproductor" });
    var poster = imagen(p.portada, "", "poster");
    var externo = { href: enlace, target: "_blank", rel: "noopener noreferrer" };

    if (p.incrusta === false) {
      externo.class = "abrir";
      externo["aria-label"] = "Ver el video de " + p.titulo + " en YouTube";
      caja.appendChild(el("a", externo, [poster, el("span", { class: "play", "aria-hidden": "true" }),
        el("span", { class: "aviso", text: "Ver en YouTube" })]));
      return caja;
    }

    var boton = el("button", { type: "button", class: "abrir", "aria-label": "Reproducir el video de " + p.titulo },
      [poster, el("span", { class: "play", "aria-hidden": "true" })]);
    function reproducir() {
      // YouTube solo se carga si la persona lo pide.
      caja.replaceChildren(el("iframe", {
        src: "https://www.youtube-nocookie.com/embed/" + encodeURIComponent(p.video) + "?autoplay=1&rel=0&playsinline=1",
        title: "Video: " + p.titulo,
        allow: "autoplay; encrypted-media; picture-in-picture; fullscreen",
        referrerpolicy: "strict-origin-when-cross-origin",
        sandbox: "allow-scripts allow-same-origin allow-presentation allow-popups"
      }));
    }
    boton.addEventListener("click", reproducir);
    caja.appendChild(boton);
    if (autoplay) reproducir();
    return caja;
  }

  // Galería de la ficha: el video (si hay) seguido de las fotos.
  function galeria(p) {
    var items = (p.video ? [{ video: true, src: p.portada }] : [])
      .concat((p.fotos || []).map(function (src) { return { src: src }; }));
    if (!items.length) return visual(p); // sin material propio: imagen referencial

    var escenario = el("div", { class: "escenario" });
    var contador = el("span", { class: "contador", "aria-live": "polite" });
    var miniaturas = el("div", { class: "miniaturas" });
    var actual = 0;

    function mostrar(i) {
      actual = (i + items.length) % items.length;
      var item = items[actual];
      // Reemplazar el contenido también detiene el video al cambiar de imagen.
      escenario.replaceChildren(item.video ? reproductor(p)
        : el("img", { src: item.src, class: "foto", alt: p.titulo + ", imagen " + (actual + 1) + " de " + items.length }));
      contador.textContent = (actual + 1) + " / " + items.length;
      Array.prototype.forEach.call(miniaturas.children, function (b, n) {
        if (n === actual) {
          b.setAttribute("aria-current", "true");
          miniaturas.scrollLeft = b.offsetLeft - (miniaturas.clientWidth - b.offsetWidth) / 2;
        } else b.removeAttribute("aria-current");
      });
    }

    var caja = el("div", { class: "galeria" }, [escenario]);
    if (items.length > 1) {
      items.forEach(function (item, i) {
        var b = el("button", { type: "button", class: item.video ? "mini mini-video" : "mini",
          "aria-label": item.video ? "Ver video" : "Ver imagen " + (i + 1) }, [imagen(item.src, "")]);
        b.addEventListener("click", function () { mostrar(i); });
        miniaturas.appendChild(b);
      });
      var anterior = el("button", { type: "button", class: "flecha-galeria anterior", "aria-label": "Imagen anterior", text: "‹" });
      var siguiente = el("button", { type: "button", class: "flecha-galeria siguiente", "aria-label": "Imagen siguiente", text: "›" });
      anterior.addEventListener("click", function () { mostrar(actual - 1); });
      siguiente.addEventListener("click", function () { mostrar(actual + 1); });

      var inicioX = null;
      escenario.addEventListener("touchstart", function (e) { inicioX = e.touches[0].clientX; }, { passive: true });
      escenario.addEventListener("touchend", function (e) {
        var dx = inicioX === null ? 0 : e.changedTouches[0].clientX - inicioX;
        if (Math.abs(dx) > 45) mostrar(actual + (dx < 0 ? 1 : -1));
        inicioX = null;
      });
      caja.replaceChildren(el("div", { class: "visor" }, [escenario, anterior, siguiente, contador]), miniaturas);
    }
    mostrar(0);
    return caja;
  }

  function abrirFicha(p) {
    var filas = [["Tipo", TIPOS[p.tipo]], ["Dirección", p.direccion],
      ["Superficie", p.superficie], ["Dormitorios", p.dormitorios], ["Baños", p.banos]]
      .concat(p.datos || [])
      .filter(function (f) { return f[1]; });

    var lista = el("dl", { class: "detalle" });
    filas.forEach(function (f) {
      lista.appendChild(el("div", {}, [el("dt", { text: f[0] }), el("dd", { text: String(f[1]) })]));
    });

    var medio = galeria(p);

    var mensaje = "Hola, me interesa la propiedad \"" + p.titulo + "\" (" + operacion(p).toLowerCase() + ", " + precio(p) + ").";
    var consultar = el("a", { class: "boton boton-contorno", href: "#contacto", text: "Usar el formulario" });
    consultar.addEventListener("click", function () {
      $("#contact-form").elements.mensaje.value = mensaje;
      origen = null;
      ficha.close();
    });

    ficha.classList.toggle("con-video", !!p.video);
    $("#ficha-contenido").replaceChildren(
      el("div", { class: "ficha-medio" }, [medio]),
      el("div", { class: "ficha-cuerpo" }, [
        el("p", { class: "sobretitulo", text: operacion(p) + " · " + p.ubicacion }),
        el("h2", { id: "ficha-titulo", text: p.titulo }),
        el("p", { class: "precio", text: precio(p) + (p.uf ? "  ·  UF " + p.uf.toLocaleString("es-CL") : "") }),
        lista,
        el("div", { class: "acciones" }, [
          el("a", { class: "boton boton-primario", href: enlaceWhatsApp(mensaje), target: "_blank", rel: "noopener noreferrer", text: document.body.getAttribute("data-ficha-boton") || "Consultar por WhatsApp" }),
          consultar
        ]),
        el("p", { class: "nota", text: document.body.getAttribute("data-ficha-nota") || "Valores y disponibilidad sujetos a confirmación." })
      ])
    );
    if (!ficha.open) ficha.showModal();
    ficha.scrollTop = 0;
    autoplay = false;
  }

  function porHash() {
    var m = /^#propiedad\/([a-z0-9-]+)$/.exec(location.hash);
    var p = m && datos && datos.filter(function (x) { return x.id === m[1]; })[0];
    if (p) abrirFicha(p);
    else if (ficha.open) { origen = null; ficha.close(); }
  }

  if (grilla) {
    form.addEventListener("input", reiniciar);
    // El selector de orden está fuera del <form>, así que sus eventos no llegan a él.
    form.elements.orden.addEventListener("change", reiniciar);
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      $("#propiedades").scrollIntoView();
      document.activeElement.blur(); // cierra el teclado en el celular
    });
    function limpiar() { form.reset(); reiniciar(); }
    $("#limpiar").addEventListener("click", limpiar);
    $("#limpiar-vacio").addEventListener("click", limpiar);

    grilla.addEventListener("click", function (e) {
      origen = e.target.closest("a");
      autoplay = !!e.target.closest(".play"); // tocar ▶ reproduce de inmediato
    });
    $("#ficha-cerrar").addEventListener("click", function () { ficha.close(); });
    ficha.addEventListener("click", function (e) { if (e.target === ficha) ficha.close(); });
    ficha.addEventListener("close", function () {
      $("#ficha-contenido").replaceChildren(); // detiene el video
      if (location.hash.indexOf("#propiedad/") === 0) {
        history.replaceState(null, "", location.pathname + location.search);
        if (origen) origen.focus();
      }
    });
    ficha.addEventListener("keydown", function (e) {
      var boton = e.key === "ArrowLeft" ? ficha.querySelector(".anterior")
        : e.key === "ArrowRight" ? ficha.querySelector(".siguiente") : null;
      if (boton) { e.preventDefault(); boton.click(); }
    });
    window.addEventListener("hashchange", porHash);
    cargar();
  }

  function esqueletos() {
    var items = [];
    for (var i = 0; i < 3; i++) {
      items.push(el("li", { "aria-hidden": "true" }, [el("div", { class: "tarjeta esqueleto" }, [
        el("div", { class: "visual" }),
        el("div", { class: "tarjeta-cuerpo" }, [
          el("span", { class: "linea corta" }), el("span", { class: "linea" }), el("span", { class: "linea media" })
        ])
      ])]));
    }
    grilla.replaceChildren.apply(grilla, items);
  }

  function cargar() {
    var estado = $("#cargando");
    estado.hidden = false;
    estado.textContent = "Cargando propiedades…";
    esqueletos();
    fetch("/api/publico/propiedades", { headers: { Accept: "application/json" } })
      .then(function (r) {
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.json();
      })
      .then(function (r) {
        datos = r.propiedades;
        estado.hidden = true;
        // Contadores por tipo.
        Array.prototype.forEach.call(document.querySelectorAll("[data-total]"), function (n) {
          var tipo = n.getAttribute("data-total");
          n.textContent = datos.filter(function (p) { return !tipo || p.tipo === tipo; }).length;
        });
        filtrar();
        porHash();
        // El catálogo cambia el alto de la página: hay que volver a la sección enlazada.
        var destino = /^#[a-z]+$/.test(location.hash) && $(location.hash);
        if (!destino) return;
        var volver = function () { destino.scrollIntoView({ behavior: "instant" }); };
        if (document.readyState === "complete") volver();
        else window.addEventListener("load", volver);
      })
      .catch(function () {
        grilla.replaceChildren();
        var reintentar = el("button", { type: "button", class: "boton boton-contorno reintentar", text: "Reintentar" });
        reintentar.addEventListener("click", cargar);
        estado.textContent = "No pudimos cargar las propiedades. Reintenta o escríbenos por WhatsApp. ";
        estado.appendChild(el("br"));
        estado.appendChild(reintentar);
      });
  }

  var contacto = $("#contact-form");
  if (contacto) {
    var aviso = contacto.querySelector("#estado");
    function decir(texto, tipo) {
      aviso.textContent = texto;
      if (texto && tipo) aviso.setAttribute("data-tipo", tipo);
      else aviso.removeAttribute("data-tipo");
    }
    // El marcador de error se quita en cuanto la persona corrige el campo.
    contacto.addEventListener("input", function (e) {
      if (e.target.getAttribute("aria-invalid")) e.target.removeAttribute("aria-invalid");
    });
    function invalido(campos) {
      campos.forEach(function (c) { c.setAttribute("aria-invalid", "true"); });
      campos[0].focus();
    }
    contacto.addEventListener("submit", function (e) {
      e.preventDefault();
      var c = contacto.elements;
      Array.prototype.forEach.call(c, function (n) { n.removeAttribute("aria-invalid"); });
      var datos = {
        nombre: c.nombre.value.trim(), correo: c.correo.value.trim(), telefono: c.telefono.value.trim(),
        mensaje: c.mensaje.value.trim(), sitio_web: c.sitio_web.value
      };
      var vacios = [c.nombre, c.mensaje].filter(function (n) { return !n.value.trim(); });
      if (vacios.length) {
        decir("Completa tu nombre y tu mensaje para continuar.", "error");
        invalido(vacios);
        return;
      }
      if (!e.submitter || e.submitter.value !== "correo") {
        var texto = "Hola, soy " + datos.nombre + ".\n" + datos.mensaje +
          (datos.telefono ? "\nMi teléfono: " + datos.telefono : "") + (datos.correo ? "\nMi correo: " + datos.correo : "");
        window.open(enlaceWhatsApp(texto), "_blank", "noopener,noreferrer");
        decir("Abrimos WhatsApp con el mensaje listo. Recuerda presionar «Enviar».", "exito");
        return;
      }
      if (!datos.correo && !datos.telefono) {
        decir("Déjanos un correo o un teléfono para responderte.", "error");
        invalido([c.correo, c.telefono]);
        return;
      }
      var boton = e.submitter;
      var textoBoton = boton.textContent;
      boton.disabled = true;
      boton.textContent = "Enviando…";
      decir("Enviando…");
      fetch("/api/publico/contacto", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(datos) })
        .then(function (r) {
          return r.json().catch(function () { return {}; }).then(function (respuesta) {
            if (!r.ok) throw new Error(respuesta.error);
            contacto.reset();
            decir("¡Gracias! Recibimos tu mensaje y te responderemos pronto.", "exito");
          });
        })
        .catch(function (error) {
          decir(error.message || "No pudimos enviar tu mensaje. Escríbenos por WhatsApp.", "error");
        })
        .then(function () { boton.disabled = false; boton.textContent = textoBoton; });
    });
  }

  document.body.classList.remove("sin-js");

  var menu = $("#menu-boton");
  var nav = $("#menu");
  var cabecera = $(".cabecera");
  if (menu) {
    var textoMenu = menu.querySelector(".menu-texto");
    var alternar = function (abierto) {
      menu.setAttribute("aria-expanded", String(abierto));
      nav.classList.toggle("abierto", abierto);
      if (textoMenu) textoMenu.textContent = abierto ? "Cerrar" : "Menú";
    };
    var estaAbierto = function () { return menu.getAttribute("aria-expanded") === "true"; };
    menu.addEventListener("click", function () { alternar(!estaAbierto()); });
    nav.addEventListener("click", function (e) { if (e.target.closest("a")) alternar(false); });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && estaAbierto()) { alternar(false); menu.focus(); }
    });
    document.addEventListener("click", function (e) {
      if (estaAbierto() && !e.target.closest("#menu, #menu-boton")) alternar(false);
    });
  }

  // Cabecera con sombra al hacer scroll.
  if (cabecera) {
    var sombra = function () { cabecera.classList.toggle("elevada", window.scrollY > 8); };
    window.addEventListener("scroll", sombra, { passive: true });
    sombra();
  }

  // Enlace del menú de la sección que se está viendo.
  if (nav && "IntersectionObserver" in window) {
    var enlaces = {};
    Array.prototype.forEach.call(nav.querySelectorAll('a[href^="#"]'), function (a) {
      var id = a.getAttribute("href").slice(1);
      if (id && document.getElementById(id)) enlaces[id] = a;
    });
    var visibles = {};
    var observador = new IntersectionObserver(function (entradas) {
      entradas.forEach(function (en) { visibles[en.target.id] = en.isIntersecting; });
      var activa = Object.keys(enlaces).filter(function (id) { return visibles[id]; })[0];
      Object.keys(enlaces).forEach(function (id) {
        if (id === activa) enlaces[id].setAttribute("aria-current", "location");
        else enlaces[id].removeAttribute("aria-current");
      });
    }, { rootMargin: "-30% 0px -60% 0px" });
    Object.keys(enlaces).forEach(function (id) { observador.observe(document.getElementById(id)); });
  }
})();
