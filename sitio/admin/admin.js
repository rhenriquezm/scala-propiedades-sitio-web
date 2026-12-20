(function () {
  "use strict";

  var TIPOS = { departamento: "Departamento", casa: "Casa", terreno: "Terreno", parcela: "Parcela" };
  var lista = [];
  var version = "";
  var csrf = "";
  var editando = null;  // id de la propiedad abierta, o null si es nueva
  var fotos = [];       // rutas de las fotos del formulario abierto
  var subiendo = 0;
  var guardando = false;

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
  var pesos = new Intl.NumberFormat("es-CL", { style: "currency", currency: "CLP", maximumFractionDigits: 0 });
  function normalizar(t) { return String(t).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, ""); }
  function ruta(r) { return "../" + r; }

  /* ---------- Servidor ---------- */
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
        var error = new Error(datos.error || "No se pudo completar la operación.");
        error.estado = r.status;
        throw error;
      });
    });
  }

  function estado(mensaje, alerta) {
    $("#estado-borrador").textContent = mensaje;
    $("#estado-borrador").className = alerta ? "pendiente" : "";
  }

  function cargar() {
    return api("GET", "/api/propiedades").then(function (r) {
      lista = r.propiedades;
      version = r.version;
      pintar();
    });
  }

  // Envía el catálogo completo; el servidor valida, respalda y publica.
  function publicar(nuevaLista) {
    if (guardando) return Promise.reject(new Error("Espera a que termine el cambio anterior."));
    guardando = true;
    estado("Guardando…");
    return api("PUT", "/api/propiedades", { version: version, propiedades: nuevaLista }).then(function (r) {
      guardando = false;
      lista = r.propiedades;
      version = r.version;
      pintar();
      estado("Cambios publicados.");
      avisar("Cambios publicados en el sitio.");
    }, function (error) {
      guardando = false;
      estado("No se guardó el último cambio.", true);
      if (error.estado !== 409) throw error;
      return cargar().then(function () {
        throw new Error("Alguien más cambió el catálogo. Ya se recargó: vuelve a hacer tu cambio.");
      });
    });
  }

  function cambiar(nuevaLista) {
    publicar(nuevaLista).catch(function (e) { confirmar("No se pudo guardar", e.message, "Entendido"); });
  }

  function confirmar(titulo, texto, accion, alAceptar) {
    var d = $("#confirmar");
    $("#confirmar-titulo").textContent = titulo;
    $("#confirmar-texto").textContent = texto;
    $("#confirmar-si").textContent = accion;
    $("#confirmar-no").hidden = !alAceptar;
    $("#confirmar-si").onclick = function () { d.close(); if (alAceptar) alAceptar(); };
    $("#confirmar-no").onclick = function () { d.close(); };
    d.showModal();
  }

  /* ---------- Listado ---------- */
  function pintar() {
    var q = normalizar($("#buscar").value.trim()), op = $("#f-operacion").value, tipo = $("#f-tipo").value;
    var filtrando = !!(q || op || tipo);
    var visibles = lista.filter(function (p) {
      return (!q || normalizar(p.titulo + " " + p.ubicacion).indexOf(q) !== -1) &&
        (!op || p.operacion === op) && (!tipo || p.tipo === tipo);
    });

    $("#filas").replaceChildren.apply($("#filas"), visibles.map(function (p) {
      var i = lista.indexOf(p);
      var foto = p.video ? p.portada : p.fotos && p.fotos[0];
      var material = [p.fotos && p.fotos.length ? p.fotos.length + (p.fotos.length === 1 ? " foto" : " fotos") : "", p.video ? "video" : ""].filter(Boolean).join(" + ");
      return el("tr", {}, [
        el("td", {}, [el("div", { class: "propiedad" }, [
          el("img", { class: "miniatura", alt: "", src: foto ? ruta(foto) : "../assets/img/referencial/" + p.tipo + ".jpg" }),
          el("span", {}, [el("strong", { text: p.titulo }), el("small", { text: p.ubicacion })])
        ])]),
        el("td", { "data-titulo": "Tipo", text: TIPOS[p.tipo] }),
        el("td", { "data-titulo": "Operación" }, [el("span", { class: "marca-op " + p.operacion, text: p.operacion === "arriendo" ? "Arriendo" : "Venta" })]),
        el("td", { "data-titulo": "Precio", text: pesos.format(p.precio) }),
        el("td", { "data-titulo": "Material" }, [el("span", { class: material ? "" : "falta", text: material || "Falta" })]),
        el("td", {}, [el("div", { class: "botones-fila" }, [
          boton("↑", "Subir " + p.titulo, function () { mover(i, -1); }, filtrando || i === 0),
          boton("↓", "Bajar " + p.titulo, function () { mover(i, 1); }, filtrando || i === lista.length - 1),
          boton("✎", "Editar " + p.titulo, function () { abrir(p); }),
          boton("⧉", "Duplicar " + p.titulo, function () { abrir(p, true); }),
          boton("🗑", "Eliminar " + p.titulo, function () {
            confirmar("¿Eliminar esta propiedad?", p.titulo + " dejará de aparecer en el sitio.", "Eliminar", function () {
              cambiar(lista.filter(function (x) { return x.id !== p.id; }));
            });
          })
        ])])
      ]);
    }));

    $("#sin-resultados").hidden = visibles.length > 0;
    $("#c-total").textContent = lista.length;
    $("#c-venta").textContent = lista.filter(function (p) { return p.operacion === "venta"; }).length;
    $("#c-arriendo").textContent = lista.filter(function (p) { return p.operacion === "arriendo"; }).length;
    $("#c-sinfoto").textContent = lista.filter(function (p) { return !p.video && !(p.fotos && p.fotos.length); }).length;
  }

  function mover(i, paso) {
    var copia = lista.slice();
    copia.splice(i + paso, 0, copia.splice(i, 1)[0]);
    cambiar(copia);
  }

  /* ---------- Formulario ---------- */
  var form = $("#formulario-propiedad");

  function filaDato(etiqueta, valor) {
    var fila = el("div", { class: "dato" }, [
      el("input", { placeholder: "Ej: Estacionamiento", maxlength: "40", "aria-label": "Nombre del dato" }),
      el("input", { placeholder: "Ej: 1", maxlength: "60", "aria-label": "Valor del dato" })
    ]);
    fila.children[0].value = etiqueta || "";
    fila.children[1].value = valor || "";
    fila.appendChild(boton("×", "Quitar dato", function () { fila.remove(); }));
    $("#datos").appendChild(fila);
  }

  function pintarFotos() {
    $("#fotos").replaceChildren.apply($("#fotos"), fotos.map(function (r, i) {
      function girar(paso) { fotos.splice(i, 1); fotos.splice(i + paso, 0, r); pintarFotos(); }
      return el("li", {}, [
        el("img", { src: ruta(r), alt: "Foto " + (i + 1) }),
        el("div", { class: "botones-fila" }, [
          boton("←", "Mover antes", function () { girar(-1); }, i === 0),
          boton("→", "Mover después", function () { girar(1); }, i === fotos.length - 1),
          boton("×", "Quitar foto", function () { fotos.splice(i, 1); pintarFotos(); })
        ])
      ]);
    }));
  }

  var DESCRIPCION_MAX = 1500;
  function contarDescripcion() {
    var n = form.elements.descripcion.value.length;
    var c = $("#descripcion-conteo");
    c.textContent = n + " / " + DESCRIPCION_MAX;
    c.className = "conteo-campo" + (n >= DESCRIPCION_MAX * 0.9 ? " casi" : "");
  }
  // Marca el campo con el motivo debajo; sin motivo, lo deja limpio.
  function errorDescripcion(mensaje) {
    $("#descripcion-error").textContent = mensaje;
    $("#descripcion-error").hidden = !mensaje;
    if (mensaje) form.elements.descripcion.setAttribute("aria-invalid", "true");
    else form.elements.descripcion.removeAttribute("aria-invalid");
  }

  function abrir(p, copia) {
    editando = p && !copia ? p.id : null;
    form.reset();
    $("#error").textContent = "";
    errorDescripcion("");
    $("#datos").replaceChildren();
    fotos = p && !copia ? (p.fotos || []).slice() : [];
    if (p) {
      ["operacion", "tipo", "titulo", "ubicacion", "direccion", "superficie", "dormitorios", "banos", "uf"].forEach(function (k) {
        form.elements[k].value = p[k] === undefined ? "" : p[k];
      });
      form.elements.precio.value = p.precio.toLocaleString("es-CL");
      if (!copia) {
        form.elements.video.value = p.video ? "https://youtube.com/shorts/" + p.video : "";
        form.elements.nopermite.checked = p.incrusta === false;
      }
      (p.datos || []).forEach(function (d) { filaDato(d[0], d[1]); });
      form.elements.descripcion.value = p.descripcion || "";
    }
    contarDescripcion();
    $("#editor-titulo").textContent = editando ? "Editar propiedad" : "Nueva propiedad";
    pintarFotos();
    $("#editor").showModal();
  }

  function reducir(archivo) {
    return createImageBitmap(archivo).then(function (img) {
      var k = Math.min(1, 1600 / Math.max(img.width, img.height));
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

  function agregarArchivos(archivos) {
    Array.prototype.reduce.call(archivos, function (cola, archivo) {
      return cola.then(function () {
        subiendo++;
        $("#error").textContent = "";
        return reducir(archivo).then(function (blob) {
          return api("POST", "/api/fotos", blob);
        }, function () {
          throw new Error("No se pudo leer «" + archivo.name + "». Usa JPG, PNG o WebP.");
        }).then(function (r) {
          fotos.push(r.ruta);
          pintarFotos();
        }).catch(function (e) {
          $("#error").textContent = e.message;
        }).then(function () { subiendo--; });
      });
    }, Promise.resolve());
  }

  function codigoVideo(texto) {
    var t = texto.trim();
    if (!t) return "";
    var m = /(?:youtu\.be\/|youtube\.com\/(?:shorts\/|embed\/|watch\?(?:.*&)?v=))([\w-]{11})/.exec(t) || /^([\w-]{11})$/.exec(t);
    return m ? m[1] : null;
  }

  function crearId(titulo) {
    var base = normalizar(titulo).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50) || "propiedad";
    var id = base, n = 2;
    while (lista.some(function (p) { return p.id === id; })) id = base + "-" + n++;
    return id;
  }

  function guardar(e) {
    e.preventDefault();
    var c = form.elements;
    var precio = Number(c.precio.value.replace(/[.\s$]/g, ""));
    var uf = c.uf.value.replace(/[.\s]/g, "");
    var video = codigoVideo(c.video.value);
    var original = lista.filter(function (p) { return p.id === editando; })[0];
    var descripcion = c.descripcion.value.replace(/\r\n?/g, "\n").trim();
    var error = subiendo ? "Espera a que terminen de subir las fotos."
      : !c.titulo.value.trim() ? "Escribe un título."
      : !c.ubicacion.value.trim() ? "Indica el sector o comuna."
      : !(Number.isInteger(precio) && precio > 0) ? "El precio debe ser un número, sin decimales."
      : uf && !/^\d+$/.test(uf) ? "El valor en UF debe ser un número."
      : descripcion.length > DESCRIPCION_MAX ? "La descripción tiene " + descripcion.length + " caracteres: el máximo es " + DESCRIPCION_MAX + "."
      : video === null ? "El enlace de YouTube no es válido."
      : video && !fotos.length && !(original && original.video === video && original.portada) ? "Agrega al menos una foto para usarla como portada del video."
      : "";
    $("#error").textContent = error;
    errorDescripcion(descripcion.length > DESCRIPCION_MAX ? error : "");
    if (error) {
      if (descripcion.length > DESCRIPCION_MAX) c.descripcion.focus();
      return;
    }

    var p = Object.assign({}, original);
    p.id = editando || crearId(c.titulo.value);
    p.operacion = c.operacion.value;
    p.tipo = c.tipo.value;
    ["titulo", "ubicacion", "direccion", "superficie"].forEach(function (k) { p[k] = c[k].value.trim(); });
    p.precio = precio;
    if (uf) p.uf = Number(uf); else delete p.uf;
    ["dormitorios", "banos"].forEach(function (k) {
      if (c[k].value !== "") p[k] = Number(c[k].value); else delete p[k];
    });
    p.datos = Array.prototype.map.call($("#datos").children, function (f) {
      return [f.children[0].value.trim(), f.children[1].value.trim()];
    }).filter(function (d) { return d[0] && d[1]; });

    if (descripcion) p.descripcion = descripcion; else delete p.descripcion;

    p.fotos = fotos.slice();

    p.video = video;
    if (video) {
      var propia = original && original.video === video && /^assets\/img\/videos\//.test(original.portada || "");
      p.portada = propia ? original.portada : p.fotos[0] || original.portada;
      if (c.nopermite.checked) p.incrusta = false; else delete p.incrusta;
    } else {
      delete p.portada;
      delete p.incrusta;
    }

    var copia = lista.slice();
    if (original) copia[copia.indexOf(original)] = p; else copia.unshift(p);
    publicar(copia).then(function () { $("#editor").close(); })
      .catch(function (e) { $("#error").textContent = e.message; });
  }

  /* ---------- Sesión ---------- */
  function todos(selector, evento, accion) {
    Array.prototype.forEach.call(document.querySelectorAll(selector), function (n) { n.addEventListener(evento, accion); });
  }
  todos("[data-salir]", "click", function () {
    api("POST", "/api/logout").then(function () { location.replace("login.html"); })
      .catch(function (e) { confirmar("No se pudo cerrar la sesión", e.message, "Entendido"); });
  });
  todos("#nueva", "click", function () { abrir(); });
  ["#buscar", "#f-operacion", "#f-tipo"].forEach(function (s) { $(s).addEventListener("input", pintar); });
  form.addEventListener("submit", guardar);
  form.elements.descripcion.addEventListener("input", function () {
    contarDescripcion();
    if (form.elements.descripcion.getAttribute("aria-invalid")) errorDescripcion("");
  });
  $("#agregar-dato").addEventListener("click", function () { filaDato(); });
  Array.prototype.forEach.call(document.querySelectorAll("[data-cerrar]"), function (b) {
    b.addEventListener("click", function () { $("#editor").close(); });
  });
  $("#archivos").addEventListener("change", function (e) { agregarArchivos(e.target.files); e.target.value = ""; });
  var zona = $("#soltar");
  zona.addEventListener("dragover", function (e) { e.preventDefault(); zona.classList.add("encima"); });
  zona.addEventListener("dragleave", function () { zona.classList.remove("encima"); });
  zona.addEventListener("drop", function (e) {
    e.preventDefault();
    zona.classList.remove("encima");
    agregarArchivos(e.dataTransfer.files);
  });

  api("GET", "/api/sesion").then(function (r) {
    csrf = r.csrf;
    estado("Los cambios se publican al guardar.");
    return cargar();
  }).catch(function (e) { estado(e.message, true); });
})();
