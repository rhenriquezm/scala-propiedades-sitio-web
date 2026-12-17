(function () {
  "use strict";
  var form = document.getElementById("acceso");
  var boton = form.querySelector("button");
  var error = document.getElementById("error");
  boton.disabled = false;

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    boton.disabled = true;
    error.textContent = "";
    fetch("/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ usuario: form.elements.usuario.value.trim(), clave: form.elements.clave.value })
    }).then(function (r) {
      if (r.ok) return location.replace("/admin/");
      return r.json().then(function (c) { throw new Error(c.error); });
    }).catch(function (e) {
      error.textContent = e instanceof TypeError || e instanceof SyntaxError ? "No hay conexión con el servidor." : e.message;
      form.elements.clave.value = "";
      boton.disabled = false;
    });
  });
})();
