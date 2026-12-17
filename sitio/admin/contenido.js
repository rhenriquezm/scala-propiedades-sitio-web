// El formulario se dibuja a partir del esquema que entrega el servidor.
(function () {
  "use strict";

  var esquema = [];
  var contenido = {};
  var version = "";
  var csrf = "";
  var pendiente = false;
  var subiendo = 0;
  var numero = 0;

  function $(s) { return document.querySelector(s); }
  function el(tag, attrs, hijos) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === "text") n.textContent = attrs[k]; else n.setAttribute(k, attrs[k]);
    });
    (hijos || []).forEach(function (h) { if (h) n.appendChild(h); });
    return n;
  }
  function boton(texto, etiqueta, accion, apagado) {
    var b = el("button", { type: "button", class: "icono", text: texto, "aria-label": etiqueta, title: etiqueta });
    b.disabled = !!apagado;
    b.addEventListener("click", accion);
    return b;
  }
  function estado(mensaje, alerta) {
    $("#estado").textContent = mensaje;
    $("#estado").className = alerta ? "pendiente" : "";
  }
  function cambiado() {
    pendiente = true;
    estado("Hay cambios sin publicar.", true);
  }

  function api(metodo, url, cuerpo) {
    var opciones = { method: metodo, headers: {} };
    if (metodo !== "GET") opciones.headers["X-CSRF-Token"] = csrf;
    if (cuerpo instanceof Blob) {
      opciones.headers["Content-Type"] = cuerpo.type;
      opciones.body = cuerpo;
    } else if (cuerpo) {
      opciones.headers["Content-Type"] = "application/json";
      opciones.body = JSON.stringify(cuerpo);
    }
    return fetch(url, opciones).catch(function () {
      throw new Error("No hay conexión con el servidor.");
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (datos) {
        if (r.ok) return datos;
        if (r.status === 401) location.replace("login.html");
        throw new Error(datos.error || "No se pudo completar la operación.");
      });
    });
  }

  function reducir(archivo) {
    return createImageBitmap(archivo).then(function (img) {
      var k = Math.min(1, 2000 / Math.max(img.width, img.height));
      var c = document.createElement("canvas");
      c.width = Math.round(img.width * k);
      c.height = Math.round(img.height * k);
      var x = c.getContext("2d");
      x.fillStyle = "#fff";
      x.fillRect(0, 0, c.width, c.height);
      x.drawImage(img, 0, 0, c.width, c.height);
      return new Promise(function (ok) { c.toBlob(ok, "image/jpeg", 0.82); });
    });
  }

  function campoImagen(c, datos) {
    var vista = el("img", { class: "vista", alt: "", src: "../" + datos[c.id] });
    var entrada = el("input", { type: "file", accept: "image/jpeg,image/png,image/webp" });
    entrada.addEventListener("change", function () {
      var archivo = entrada.files[0];
      if (!archivo) return;
      subiendo++;
      estado("Subiendo imagen…");
      reducir(archivo).catch(function () {
        throw new Error("No se pudo leer «" + archivo.name + "». Usa JPG, PNG o WebP.");
      }).then(function (blob) {
        return api("POST", "/api/contenido/imagenes", blob);
      }).then(function (r) {
        datos[c.id] = r.ruta;
        vista.src = "../" + r.ruta;
        cambiado();
      }).catch(function (e) { estado(e.message, true); })
        .then(function () { subiendo--; entrada.value = ""; });
    });
    return el("label", { text: c.nombre }, [vista, entrada]);
  }

  // Cada control escribe directo en el objeto que después se envía.
  function campo(c, datos) {
    if (c.tipo === "imagen") return campoImagen(c, datos);
    if (c.tipo === "lista") return campoLista(c, datos);
    if (c.tipo === "casilla") {
      var marca = el("input", { type: "checkbox" });
      marca.checked = datos[c.id];
      marca.addEventListener("change", function () { datos[c.id] = marca.checked; cambiado(); });
      return el("label", { class: "casilla" }, [marca, el("span", { text: c.nombre })]);
    }
    var attrs = { maxlength: c.max };
    if (c.tipo === "correo") attrs.type = "email";
    if (c.tipo === "telefono") attrs.type = "tel";
    if (c.tipo === "whatsapp") attrs.inputmode = "numeric";
    var n = el(c.tipo === "parrafo" ? "textarea" : "input", attrs);
    if (c.tipo === "parrafo") n.rows = c.max > 1000 ? 12 : c.max > 400 ? 6 : 3;
    n.value = datos[c.id];
    n.addEventListener("input", function () { datos[c.id] = n.value; cambiado(); });
    return el("label", { text: c.nombre + (c.opcional ? " (opcional)" : "") }, [n]);
  }

  function campoLista(c, datos) {
    var caja = el("div", { class: "cuerpo" });
    var lista = datos[c.id];
    function pintar() {
      caja.replaceChildren.apply(caja, lista.map(function (item, i) {
        var nombre = c.elemento + " " + (i + 1);
        function mover(paso) { lista.splice(i, 1); lista.splice(i + paso, 0, item); cambiado(); pintar(); }
        return el("div", { class: "elemento" }, [
          el("div", { class: "elemento-cabecera" }, [
            el("strong", { text: nombre }),
            el("div", { class: "botones-fila" }, [
              boton("↑", "Subir " + nombre, function () { mover(-1); }, i === 0),
              boton("↓", "Bajar " + nombre, function () { mover(1); }, i === lista.length - 1),
              boton("×", "Quitar " + nombre, function () { lista.splice(i, 1); cambiado(); pintar(); })
            ])
          ])
        ].concat(c.campos.map(function (hijo) { return campo(hijo, item); })));
      }));
      var mas = el("button", { type: "button", class: "enlace", text: "＋ Agregar " + c.elemento.toLowerCase() });
      mas.disabled = lista.length >= c.max;
      mas.addEventListener("click", function () {
        var nuevo = {};
        c.campos.forEach(function (hijo) { nuevo[hijo.id] = ""; });
        lista.push(nuevo);
        cambiado();
        pintar();
      });
      caja.appendChild(mas);
    }
    pintar();
    return caja;
  }

  function pintarTodo() {
    var form = $("#form-contenido");
    var abiertas = Array.prototype.map.call(form.querySelectorAll("details"), function (d) { return d.open; });
    form.replaceChildren.apply(form, esquema.map(function (s, i) {
      var d = el("details", {}, [
        el("summary", { text: s.nombre }),
        el("div", { class: "cuerpo" }, s.campos.map(function (c) { return campo(c, contenido[s.id]); }))
      ]);
      d.open = !!abiertas[i];
      return d;
    }));
  }

  function recibir(r) {
    contenido = r.contenido;
    version = r.version;
    pendiente = false;
    pintarTodo();
  }

  $("#form-contenido").addEventListener("submit", function (e) {
    e.preventDefault();
    if (subiendo) return estado("Espera a que termine de subir la imagen.", true);
    var b = $("#publicar");
    b.disabled = true;
    estado("Publicando…");
    api("PUT", "/api/contenido", { version: version, contenido: contenido }).then(function (r) {
      recibir(r);
      var oculto = contenido.mantenimiento.activo;
      marcarMantenimiento(oculto);
      var mensaje = oculto ? "Guardado. El sitio sigue en mantenimiento: revisa los cambios en la vista previa." : "¡Listo! Los cambios se publicaron en el sitio.";
      estado(mensaje);
      avisar(mensaje);
    }).catch(function (e) {
      estado(e.message, true);
      avisar("No se publicó: " + e.message, true);
    })
      .then(function () { b.disabled = false; });
  });

  window.addEventListener("beforeunload", function (e) {
    if (pendiente) { e.preventDefault(); e.returnValue = ""; }
  });

  Array.prototype.forEach.call(document.querySelectorAll("[data-salir]"), function (n) {
    n.addEventListener("click", function () {
      api("POST", "/api/logout").then(function () { location.replace("login.html"); })
        .catch(function (e) { estado(e.message, true); });
    });
  });

  api("GET", "/api/sesion").then(function (r) {
    csrf = r.csrf;
    return api("GET", "/api/contenido");
  }).then(function (r) {
    esquema = r.esquema;
    recibir(r);
    $("#publicar").disabled = false;
    estado("Abre una sección, edita y presiona «Publicar cambios».");
  }).catch(function (e) { estado(e.message, true); });
})();
