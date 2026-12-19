(function () {
  "use strict";

  var csrf = "";
  var usuario = "";
  var form = document.querySelector("#form-clave");
  var error = document.querySelector("#error-clave");
  var envio = form.querySelector("button[type=submit]");

  function estado(mensaje, alerta) {
    var p = document.querySelector("#estado");
    p.textContent = mensaje;
    p.className = alerta ? "pendiente" : "";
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
        throw new Error(datos.error || "No se pudo completar la operación.");
      });
    });
  }

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    var c = form.elements;
    error.textContent = "";
    if (!c.claveActual.value) { error.textContent = "Escribe tu contraseña actual."; return; }
    if (c.claveNueva.value.length < 12) { error.textContent = "La contraseña nueva debe tener al menos 12 caracteres."; return; }
    if (c.claveNueva.value !== c.repetir.value) { error.textContent = "Las contraseñas no coinciden."; return; }
    if (c.claveNueva.value === c.claveActual.value) { error.textContent = "La contraseña nueva debe ser distinta de la actual."; return; }
    envio.disabled = true;
    api("PUT", "/api/usuarios/" + encodeURIComponent(usuario) + "/clave",
      { claveActual: c.claveActual.value, claveNueva: c.claveNueva.value })
      .then(function () {
        form.reset();
        estado("Elige una contraseña nueva para tu cuenta.");
        if (window.avisar) window.avisar("Tu contraseña se actualizó", false, "Se cerraron tus otras sesiones abiertas.");
      })
      .catch(function (err) { error.textContent = err.message; })
      .then(function () { envio.disabled = false; });
  });

  document.querySelectorAll("[data-salir]").forEach(function (b) {
    b.addEventListener("click", function () {
      api("POST", "/api/logout").then(function () { location.replace("login.html"); })
        .catch(function (e) { estado(e.message, true); });
    });
  });

  envio.disabled = true;
  api("GET", "/api/sesion").then(function (r) {
    csrf = r.csrf;
    usuario = r.usuario;
    document.querySelector("#usuario").value = usuario;
    envio.disabled = false;
  }).catch(function (e) { estado(e.message, true); });
})();
