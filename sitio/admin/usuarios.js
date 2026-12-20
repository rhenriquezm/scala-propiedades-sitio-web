(function () {
  "use strict";

  var cuentas = [];
  var yo = "";
  var csrf = "";
  var editando = null;   // usuario abierto en el formulario, o null si es nuevo
  var cambiando = "";    // usuario cuya contraseña se cambia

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

  function api(metodo, url, cuerpo) {
    var opciones = { method: metodo, headers: {} };
    if (metodo !== "GET") opciones.headers["X-CSRF-Token"] = csrf;
    if (cuerpo) {
      opciones.headers["Content-Type"] = "application/json";
      opciones.body = JSON.stringify(cuerpo);
    }
    return fetch(url, opciones).catch(function () {
      throw new Error("No hay conexión con el servidor.");
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (datos) {
        if (r.ok) return datos;
        if (r.status === 401) location.replace("login.html");
        // Un editor que llega a esta página (Apache la entrega sin pasar por Node) vuelve al inicio.
        if (r.status === 403 && url === "/api/usuarios") location.replace("index.html");
        throw new Error(datos.error || (r.status === 403 ? "No tienes permiso para hacer esto."
          : r.status >= 500 ? "El servidor tuvo un problema. Intenta de nuevo en unos minutos."
          : "No se pudo completar la acción. Intenta de nuevo."));
      });
    });
  }

  function cargar() {
    return api("GET", "/api/usuarios").then(function (r) {
      cuentas = r.usuarios;
      yo = r.yo;
      pintar();
    });
  }

  var AYUDA = "Los administradores gestionan cuentas y roles; los editores solo editan propiedades y contenido.";

  // Tras una acción: refresca la lista y avisa con un mensaje breve y, si ayuda, un detalle.
  function listo(titulo, detalle) {
    return cargar().then(function () {
      estado(AYUDA);
      if (titulo) avisar(titulo, false, detalle);
      actualizarPerfil();
    });
  }
  function fallo(titulo, e) { avisar(titulo, true, e.message); }

  function nombreDe(u) { return (u.nombre + " " + u.apellido).trim() || u.usuario; }

  // Fecha arriba y hora debajo, en 24 horas, cada una en una sola línea.
  function ultimoIngreso(iso) {
    var f = iso ? new Date(iso) : null;
    if (!f || isNaN(f)) return el("span", { class: "sin-ingreso", text: "Nunca" });
    return el("time", { class: "ingreso", datetime: f.toISOString() }, [
      el("strong", { text: f.toLocaleDateString("es-CL", { day: "numeric", month: "short", year: "numeric" }).replace(/\./g, "") }),
      el("small", { text: f.toLocaleTimeString("es-CL", { hour: "2-digit", minute: "2-digit", hour12: false }) + " h" })
    ]);
  }

  function pintar() {
    $("#filas").replaceChildren.apply($("#filas"), cuentas.map(function (u) {
      var propia = u.usuario === yo;
      return el("tr", {}, [
        el("td", { class: "celda-nombre" }, [
          el("div", { class: "nombre-cuenta" }, [
            el("strong", { text: nombreDe(u), title: nombreDe(u) })
          ].concat(propia ? [el("span", { class: "etiqueta-tu", text: "tú" })] : [])),
          el("small", { class: "datos-cuenta", title: "@" + u.usuario + (u.cargo ? " · " + u.cargo : ""), text: "@" + u.usuario + (u.cargo ? " · " + u.cargo : "") })
        ]),
        el("td", { "data-titulo": "Correo", class: "celda-correo" }, [el("span", { class: u.correo ? "" : "falta", title: u.correo || "", text: u.correo || "Completar" })]),
        el("td", { "data-titulo": "Rol" }, [el("span", { class: "marca-rol " + u.rol, text: u.rol === "admin" ? "Administrador" : "Editor" })]),
        el("td", { "data-titulo": "Teléfono", text: u.telefono || "—" }),
        el("td", { "data-titulo": "Estado" }, [interruptor(u, propia)]),
        el("td", { "data-titulo": "Último ingreso" }, [ultimoIngreso(u.acceso)]),
        el("td", {}, [el("div", { class: "botones-fila" }, [
          boton("✎", "Editar " + nombreDe(u), function () { abrir(u); }),
          boton("🔑", "Cambiar contraseña de " + nombreDe(u), function () { abrirClave(u); }),
          boton("🗑", "Eliminar " + nombreDe(u), function () { eliminar(u); }, propia)
        ])])
      ]);
    }));
  }

  // Interruptor encendido/apagado. En la cuenta propia queda fijo: nadie se desactiva a sí mismo.
  function interruptor(u, propia) {
    var b = el("button", { type: "button", class: "interruptor", role: "switch", "aria-checked": String(u.activo),
      "aria-label": (u.activo ? "Desactivar " : "Activar ") + nombreDe(u) });
    b.appendChild(el("span", { class: "pista", "aria-hidden": "true" }, [el("span", { class: "bola" })]));
    b.appendChild(el("span", { class: "interruptor-texto", text: u.activo ? "Activa" : "Desactivada" }));
    if (propia) {
      b.disabled = true;
      b.title = "No puedes desactivar tu propia cuenta";
      return b;
    }
    b.addEventListener("click", function () {
      if (!u.activo) return activar(u, true, b);
      preguntar("¿Desactivar esta cuenta?", nombreDe(u) + " no podrá entrar al panel y se cerrará su sesión. Puedes reactivarla cuando quieras.", "Desactivar",
        function () { activar(u, false, b); });
    });
    return b;
  }

  function activar(u, activo, interruptor) {
    interruptor.disabled = true;   // evita doble clic y el salto del interruptor mientras responde
    api("PUT", "/api/usuarios/" + encodeURIComponent(u.usuario) + "/estado", { activo: activo })
      .then(function () {
        return listo(activo ? "Cuenta de " + nombreDe(u) + " activada" : "Cuenta de " + nombreDe(u) + " desactivada",
          activo ? "Ya puede entrar al panel." : "Ya no puede entrar y se cerró su sesión.");
      })
      .catch(function (e) {
        interruptor.disabled = false;
        fallo("No se pudo " + (activo ? "activar" : "desactivar") + " la cuenta de " + nombreDe(u), e);
      });
  }

  function preguntar(titulo, texto, accion, alAceptar) {
    $("#confirmar-titulo").textContent = titulo;
    $("#confirmar-texto").textContent = texto;
    $("#confirmar-si").textContent = accion;
    $("#confirmar-si").onclick = function () { $("#confirmar").close(); alAceptar(); };
    $("#confirmar").showModal();
  }

  var cuenta = $("#form-cuenta");
  var clave = $("#form-clave");

  function abrir(u) {
    editando = u ? u.usuario : null;
    cuenta.reset();
    $("#error-cuenta").textContent = "";
    ["nombre", "apellido", "correo", "telefono", "cargo", "usuario"].forEach(function (k) {
      cuenta.elements[k].value = u ? u[k] : "";
    });
    cuenta.elements.usuario.readOnly = !!u;
    cuenta.elements.activo.checked = u ? u.activo : true;
    cuenta.elements.rol.value = u ? u.rol : "editor";
    cuenta.elements.rol.disabled = !!u && u.usuario === yo;   // nadie se quita su propio rol
    $("#campo-activo").hidden = !u || u.usuario === yo;
    $("#campos-alta").hidden = $("#campo-actual").hidden = !!u;
    $("#editor-titulo").textContent = u ? "Editar usuario" : "Nuevo usuario";
    $("#editor").showModal();
  }

  function abrirClave(u) {
    cambiando = u.usuario;
    clave.reset();
    $("#error-clave").textContent = "";
    $("#cambio-titulo").textContent = u.usuario === yo ? "Cambiar mi contraseña" : "Nueva contraseña para " + nombreDe(u);
    $("#cambio").showModal();
  }

  function eliminar(u) {
    preguntar("¿Eliminar esta cuenta?", nombreDe(u) + " (@" + u.usuario + ") ya no podrá entrar al panel.", "Eliminar", function () {
      api("DELETE", "/api/usuarios/" + encodeURIComponent(u.usuario))
        .then(function () { return listo("Cuenta de " + nombreDe(u) + " eliminada"); })
        .catch(function (e) { fallo("No se pudo eliminar la cuenta de " + nombreDe(u), e); });
    });
  }

  // Envía un formulario sin permitir doble clic y muestra el error dentro del diálogo.
  function enviar(form, error, dialogo, peticion, titulo, detalle) {
    var b = form.querySelector("[type=submit]");
    b.disabled = true;
    error.textContent = "";
    peticion().then(function () {
      $(dialogo).close();
      return listo(titulo, detalle);
    }).catch(function (e) { error.textContent = e.message; })
      .then(function () { b.disabled = false; });
  }

  cuenta.addEventListener("submit", function (e) {
    e.preventDefault();
    var c = cuenta.elements, datos = {};
    ["nombre", "apellido", "correo", "telefono", "cargo"].forEach(function (k) { datos[k] = c[k].value.trim(); });
    if (!c.rol.disabled) datos.rol = c.rol.value;
    if (!editando && c.clave.value !== c.repetir.value) {
      $("#error-cuenta").textContent = "Las contraseñas no coinciden.";
      return;
    }
    enviar(cuenta, $("#error-cuenta"), "#editor", function () {
      if (editando) {
        datos.activo = c.activo.checked;
        return api("PUT", "/api/usuarios/" + encodeURIComponent(editando), datos);
      }
      datos.usuario = c.usuario.value.trim();
      datos.clave = c.clave.value;
      datos.claveActual = c.claveActual.value;
      return api("POST", "/api/usuarios", datos);
    }, editando ? "Cambios guardados" : "Usuario creado",
      editando ? "Se actualizó la cuenta de " + nombreDe({ nombre: datos.nombre, apellido: datos.apellido, usuario: editando }) + "."
        : datos.usuario.toLowerCase() + " ya puede entrar al panel con la contraseña que definiste.");
  });

  clave.addEventListener("submit", function (e) {
    e.preventDefault();
    var c = clave.elements;
    if (c.claveNueva.value !== c.repetir.value) {
      $("#error-clave").textContent = "Las contraseñas no coinciden.";
      return;
    }
    enviar(clave, $("#error-clave"), "#cambio", function () {
      return api("PUT", "/api/usuarios/" + encodeURIComponent(cambiando) + "/clave",
        { claveActual: c.claveActual.value, claveNueva: c.claveNueva.value });
    }, cambiando === yo ? "Tu contraseña se actualizó" : "Contraseña de " + cambiando + " actualizada",
      cambiando === yo ? "Se cerraron tus otras sesiones abiertas." : "Se cerró su sesión abierta; deberá entrar con la nueva.");
  });

  function todos(selector, accion) {
    Array.prototype.forEach.call(document.querySelectorAll(selector), function (n) { n.addEventListener("click", accion); });
  }
  todos("[data-cerrar]", function () { this.closest("dialog").close(); });
  todos("[data-salir]", function () {
    api("POST", "/api/logout").then(function () { location.replace("login.html"); })
      .catch(function (e) { estado(e.message, true); });
  });
  $("#nuevo").addEventListener("click", function () { abrir(); });
  $("#mi-clave").addEventListener("click", function () {
    var u = cuentas.filter(function (x) { return x.usuario === yo; })[0];
    if (u) abrirClave(u);
  });

  api("GET", "/api/sesion").then(function (r) {
    csrf = r.csrf;
    return listo();
  }).catch(function (e) { estado(e.message, true); });
})();
