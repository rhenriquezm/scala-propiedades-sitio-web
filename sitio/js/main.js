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
    // Rutas desde la raíz: el mismo código sirve en / y en /propiedades/.
    return el("img", { src: src.charAt(0) === "/" ? src : "/" + src, alt: alt, class: clase || "", loading: "lazy", decoding: "async" });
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
  var vieneConsulta = /[?&]propiedad=[a-z0-9-]{1,60}(?:&|$)/.test(location.search); // desde el botón «Escribir por el formulario» de una ficha
  var interactuo = false; // si ya se movió por la página, no se le devuelve al ancla
  ["wheel", "touchstart", "keydown", "mousedown"].forEach(function (nombre) {
    window.addEventListener(nombre, function () { interactuo = true; }, { passive: true, once: true });
  });
  var pagina = 1;
  var grilla = $("#grilla");
  var conteo = $("#conteo");
  var form = $("#filtros");
  // El inicio muestra unas pocas propiedades y un botón hacia /propiedades/; esa página las muestra todas, con paginación y filtros en la dirección.
  var seccion = $("#propiedades");
  var COMPLETO = !!seccion && seccion.getAttribute("data-catalogo") === "completo";
  var POR_PAGINA = COMPLETO ? 12 : 6;
  var verTodas = $("#ver-todas");
  var sector = form && form.elements.sector;

  // Enlaces antiguos (#propiedad/<id>): ahora cada propiedad tiene su propia página.
  var antiguo = /^#propiedad\/([a-z0-9-]+)$/.exec(location.hash);
  if (antiguo) { location.replace("/propiedades/" + antiguo[1] + "/"); return; }

  // Filtros y página del catálogo, para recuperarlos al volver desde una propiedad.
  var CLAVE = "scala-catalogo";
  var VIGENCIA = 30 * 60 * 1000;
  function guardarEstado(id) {
    try {
      sessionStorage.setItem(CLAVE, JSON.stringify({
        q: form.elements.q.value, operacion: form.elements.operacion.value, tipo: form.elements.tipo.value,
        orden: form.elements.orden.value, sector: sector ? sector.value : "", pagina: pagina, id: id || "",
        ruta: location.pathname, t: Date.now()
      }));
    } catch (e) { /* sin almacenamiento: no se recuerda nada */ }
  }
  // Si «Atrás» devuelve la página desde la memoria del navegador, ya está como se dejó: no queda nada por recuperar.
  window.addEventListener("pageshow", function (e) {
    if (e.persisted) { try { sessionStorage.removeItem(CLAVE); } catch (x) { /* nada */ } }
  });
  function marcar(nombre, valor) {
    Array.prototype.forEach.call(form.elements[nombre], function (r) { r.checked = r.value === valor; });
  }
  function aplicarFiltros(e) {
    form.elements.q.value = String(e.q || "").slice(0, 60);
    if (["", "venta", "arriendo"].indexOf(e.operacion) !== -1) marcar("operacion", e.operacion || "");
    if (["", "departamento", "casa", "terreno", "parcela"].indexOf(e.tipo) !== -1) marcar("tipo", e.tipo || "");
    if (["", "asc", "desc"].indexOf(e.orden) !== -1) form.elements.orden.value = e.orden || "";
    if (sector && e.sector) sector.value = String(e.sector); // si ya no existe ese sector, queda en «Todos»
    pagina = Math.max(1, parseInt(e.pagina, 10) || 1);
  }
  // Filtros activos como parámetros de dirección (los usa /propiedades/ y el botón «Ver todas» del inicio).
  function parametros() {
    var f = form.elements, u = new URLSearchParams();
    if (f.q.value.trim()) u.set("q", f.q.value.trim());
    if (f.operacion.value) u.set("operacion", f.operacion.value);
    if (f.tipo.value) u.set("tipo", f.tipo.value);
    if (sector && sector.value) u.set("sector", sector.value);
    if (f.orden.value) u.set("orden", f.orden.value);
    return u;
  }
  // En /propiedades/ la dirección guarda la búsqueda: se puede compartir y «Atrás» la recupera.
  function leerDireccion() {
    var u = new URLSearchParams(location.search), e = {}, hay = false;
    ["q", "operacion", "tipo", "sector", "orden", "pagina"].forEach(function (k) { if (u.has(k)) { e[k] = u.get(k); hay = true; } });
    if (hay) aplicarFiltros(e);
    return hay;
  }
  function escribirDireccion() {
    if (!COMPLETO || !window.history || !history.replaceState) return;
    var u = parametros();
    if (pagina > 1) u.set("pagina", pagina);
    var texto = u.toString();
    history.replaceState(null, "", location.pathname + (texto ? "?" + texto : "") + location.hash);
  }
  // Solo vale una vez, solo si se salió de esta misma página hacia una propiedad y hace poco.
  // Devuelve el id de la tarjeta a mostrar; los filtros se restauran salvo que la dirección ya los traiga.
  function recuperarEstado(conFiltros) {
    var e = null;
    try {
      e = JSON.parse(sessionStorage.getItem(CLAVE) || "null");
      sessionStorage.removeItem(CLAVE);
    } catch (x) { return ""; }
    if (!e || !e.id || e.ruta !== location.pathname || Date.now() - (e.t || 0) > VIGENCIA) return "";
    // Quien llega a propósito a otra parte (el formulario, otra sección) no debe terminar en la última tarjeta vista.
    if (/[?&]propiedad=/.test(location.search) || (location.hash && location.hash !== "#propiedades")) return "";
    if (conFiltros) aplicarFiltros(e);
    return String(e.id);
  }

  function tarjeta(p) {
    var enlace = el("a", { class: "tarjeta", href: "/propiedades/" + p.id + "/", "data-id": p.id }, [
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
    if (!nav) return;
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
    var zona = sector ? sector.value : "";

    var lista = datos.filter(function (p) {
      var texto = normalizar([p.titulo, p.ubicacion, p.direccion, TIPOS[p.tipo], "Región del Maule"].join(" "));
      return (!q || texto.indexOf(q) !== -1) &&
        (!op || p.operacion === op) &&
        (!tipo || p.tipo === tipo) &&
        (!zona || p.ubicacion === zona);
    });
    if (orden) lista.sort(function (a, b) { return orden === "asc" ? a.precio - b.precio : b.precio - a.precio; });

    var paginas = Math.ceil(lista.length / POR_PAGINA);
    pagina = Math.max(1, Math.min(pagina, paginas));
    var inicio = (pagina - 1) * POR_PAGINA;
    var visibles = lista.slice(inicio, inicio + POR_PAGINA);
    grilla.replaceChildren.apply(grilla, visibles.map(tarjeta));
    paginar(COMPLETO ? paginas : 0);
    var total = lista.length + (lista.length === 1 ? " propiedad" : " propiedades");
    conteo.textContent = visibles.length < lista.length
      ? "Mostrando " + (inicio + 1) + (visibles.length > 1 ? "–" + (inicio + visibles.length) : "") + " de " + total
      : total;
    $("#vacio").hidden = lista.length > 0;
    var filtrado = !!(q || op || tipo || orden || zona);
    $("#limpiar").hidden = !filtrado;
    if (verTodas) {
      // En el inicio: si hay más resultados de los que caben, el botón lleva a ellos con la misma búsqueda.
      var restantes = !COMPLETO && lista.length > visibles.length;
      var u = parametros().toString();
      verTodas.setAttribute("href", "/propiedades/" + (restantes && u ? "?" + u : ""));
      verTodas.textContent = restantes && filtrado ? "Ver los " + lista.length + " resultados" : "Ver todas las propiedades (" + datos.length + ")";
    }
    escribirDireccion();
  }

  if (grilla) {
    form.addEventListener("input", reiniciar);
    // El selector de orden está fuera del <form>, así que sus eventos no llegan a él.
    form.elements.orden.addEventListener("change", reiniciar);
    if (sector) sector.addEventListener("change", reiniciar);
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      $("#propiedades").scrollIntoView();
      document.activeElement.blur(); // cierra el teclado en el celular
    });
    function limpiar() { form.reset(); reiniciar(); }
    $("#limpiar").addEventListener("click", limpiar);
    $("#limpiar-vacio").addEventListener("click", limpiar);

    // Al abrir una propiedad se recuerda el catálogo tal como estaba, para dejarlo igual al volver.
    grilla.addEventListener("click", function (e) {
      var enlace = e.target.closest("a[data-id]");
      if (enlace) guardarEstado(enlace.getAttribute("data-id"));
    });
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

  // La lista de sectores sale del catálogo, así que siempre refleja lo publicado.
  function llenarSectores() {
    if (!sector) return;
    var vistos = {};
    datos.forEach(function (p) { vistos[p.ubicacion] = true; });
    var opciones = Object.keys(vistos).sort(function (a, b) { return a.localeCompare(b, "es"); })
      .map(function (n) { return el("option", { value: n, text: n }); });
    opciones.unshift(el("option", { value: "", text: "Todos los sectores" }));
    sector.replaceChildren.apply(sector, opciones);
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
        var estatico = $("#catalogo-estatico"); // el listado para buscadores ya no hace falta
        if (estatico) estatico.remove();
        prellenarConsulta(true);
        llenarSectores();
        // Contadores por tipo.
        Array.prototype.forEach.call(document.querySelectorAll("[data-total]"), function (n) {
          var tipo = n.getAttribute("data-total");
          n.textContent = datos.filter(function (p) { return !tipo || p.tipo === tipo; }).length;
        });
        var conUrl = COMPLETO && leerDireccion();
        var volver = recuperarEstado(!conUrl);
        filtrar();
        var visita = volver && grilla.querySelector('a[data-id="' + volver + '"]');
        if (visita) { visita.scrollIntoView({ block: "center", behavior: "instant" }); visita.focus({ preventScroll: true }); return; }
        // El catálogo cambia el alto de la página: hay que volver a la sección enlazada,
        // salvo que la persona ya haya empezado a moverse por su cuenta.
        var destino = /^#[a-z]+$/.test(location.hash) && $(location.hash);
        if (!destino) return;
        var ir = function () {
          if (interactuo) return;
          destino.scrollIntoView({ behavior: "instant" });
          // Con una consulta prellenada, si el formulario no se ve completo (celular: queda bajo los datos de contacto), se muestra él.
          if (vieneConsulta && destino === $("#contacto") && contacto && contacto.getBoundingClientRect().bottom > window.innerHeight) {
            contacto.scrollIntoView({ behavior: "instant" });
          }
        };
        ir();
        if (document.readyState !== "complete") window.addEventListener("load", ir);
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
  var aviso = contacto && contacto.querySelector("#estado");
  function decir(texto, tipo) {
    aviso.textContent = texto;
    if (texto && tipo) aviso.setAttribute("data-tipo", tipo);
    else aviso.removeAttribute("data-tipo");
  }

  // Desde la ficha de una propiedad (/?propiedad=<id>#contacto): deja escrito el mensaje si el campo está vacío.
  // El título sale del listado que ya viene en la página, así no hay que esperar a que cargue el catálogo;
  // si faltara, se usa el catálogo (segunda pasada, con final = true).
  function prellenarConsulta(final) {
    var id = /[?&]propiedad=([a-z0-9-]{1,60})(?:&|$)/.exec(location.search);
    if (!contacto || !id) return;
    var titulo = "";
    var enlaceLista = $('#catalogo-estatico a[href="/propiedades/' + id[1] + '/"] strong');
    if (enlaceLista) titulo = enlaceLista.textContent;
    else if (datos) {
      var propiedad = datos.filter(function (p) { return p.id === id[1]; })[0];
      if (propiedad) titulo = propiedad.titulo;
    }
    if (!titulo && !final) return;
    var campo = contacto.elements.mensaje;
    if (titulo && !campo.value.trim()) {
      var texto = 'Hola, me interesa la propiedad "' + titulo + '" (' + location.origin + "/propiedades/" + id[1] + "/). ¿Me pueden dar más información?";
      campo.value = texto.slice(0, Number(campo.getAttribute("maxlength")) || 800);
      decir("Dejamos escrito un mensaje sobre esta propiedad. Puedes cambiarlo antes de enviarlo.");
    }
    // Quita el parámetro para que al recargar o compartir la dirección no se vuelva a rellenar.
    if (window.history && history.replaceState) history.replaceState(null, "", location.pathname + location.hash);
  }
  prellenarConsulta(false);

  if (contacto) {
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
