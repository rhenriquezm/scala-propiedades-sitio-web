// Común a todas las pantallas del panel: perfil, franja de mantenimiento y avisos emergentes.
// avisar("Guardado"), avisar("Falló", true) o avisar("Título", false, "Detalle que explica qué pasó").
(function () {
  "use strict";

  // El contenedor existe desde el inicio para que los lectores de pantalla anuncien lo que llega.
  var caja = document.createElement("div");
  caja.className = "avisos";
  caja.setAttribute("role", "status");
  document.body.appendChild(caja);
  var reloj;

  // Mientras el sitio está oculto, todas las pantallas del panel lo recuerdan.
  var franja = document.createElement("div");
  franja.className = "franja-mantenimiento";
  franja.hidden = true;
  franja.innerHTML = '<strong>Sitio en mantenimiento.</strong> <span>Los visitantes no lo ven.</span> <a href="/vista-previa" target="_blank" rel="noopener">Ver vista previa</a>';
  var principal = document.querySelector(".principal");
  principal.insertBefore(franja, principal.firstChild);
  window.marcarMantenimiento = function (activo) { franja.hidden = !activo; };
  fetch("/api/contenido").then(function (r) { return r.ok ? r.json() : null; })
    .then(function (r) { if (r) window.marcarMantenimiento(r.contenido.mantenimiento.activo); })
    .catch(function () {});

  // Quién está dentro, arriba a la derecha. Lleva a la sección de cuentas.
  var perfil = document.createElement("a");
  perfil.className = "perfil";
  perfil.href = "usuarios.html";
  perfil.hidden = true;
  perfil.innerHTML = '<span class="perfil-texto"><strong></strong><small></small></span><span class="perfil-foto" aria-hidden="true"></span>';
  principal.insertBefore(perfil, principal.firstChild);

  window.actualizarPerfil = function () {
    return fetch("/api/sesion").then(function (r) { return r.ok ? r.json() : null; }).then(function (u) {
      if (!u) return;
      var nombre = ((u.nombre || "") + " " + (u.apellido || "")).trim() || u.usuario;
      perfil.querySelector("strong").textContent = nombre;
      var esAdmin = u.rol === "admin";
      perfil.querySelector("small").textContent = u.cargo || (u.nombre ? (esAdmin ? "Administrador" : "Editor") : "Completa tus datos");
      // Los editores no gestionan usuarios: se les quita esa sección y su perfil lleva al cambio de contraseña.
      perfil.href = esAdmin ? "usuarios.html" : "clave.html";
      Array.prototype.forEach.call(document.querySelectorAll('a[href="usuarios.html"]:not(.perfil)'), function (a) { a.hidden = !esAdmin; });
      perfil.querySelector(".perfil-foto").textContent = nombre.normalize("NFD").replace(/\p{M}/gu, "")
        .split(/\s+/).slice(0, 2).map(function (p) { return p.charAt(0); }).join("").toUpperCase();
      perfil.hidden = false;
    }).catch(function () {});
  };
  window.actualizarPerfil();

  window.avisar = function (mensaje, error, detalle) {
    var aviso = document.createElement("div");
    aviso.className = "aviso-flotante" + (error ? " error" : "");
    var marca = document.createElement("b");
    marca.textContent = error ? "!" : "✓";
    marca.setAttribute("aria-hidden", "true");
    var texto = document.createElement("span");
    texto.className = "aviso-texto";
    var titulo = document.createElement("strong");
    titulo.textContent = mensaje;
    texto.appendChild(titulo);
    if (detalle) {
      var pie = document.createElement("small");
      pie.textContent = detalle;
      texto.appendChild(pie);
    }
    var cerrar = document.createElement("button");
    cerrar.type = "button";
    cerrar.textContent = "×";
    cerrar.setAttribute("aria-label", "Cerrar aviso");
    cerrar.addEventListener("click", function () { aviso.remove(); });
    aviso.append(marca, texto, cerrar);
    caja.replaceChildren(aviso);
    clearTimeout(reloj);
    // Los errores se quedan hasta que se cierran.
    if (!error) reloj = setTimeout(function () { aviso.remove(); }, 5000);
  };
})();
