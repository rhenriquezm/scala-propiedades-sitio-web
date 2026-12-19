# Scala Propiedades

Sitio web y panel de administración de [scalapropiedades.cl](https://scalapropiedades.cl).

```
.
├── sitio/        HTML/CSS/JS estático  →  public_html/
├── servidor/     API + panel (Node 24) →  scalapropiedades-app/
├── docs/         Documentación (despliegue, CI/CD)
└── .github/      Workflows de CI y despliegue
```

- `sitio/` — ver [sitio/README.md](sitio/README.md)
- `servidor/` — ver [servidor/README.md](servidor/README.md)
- Arquitectura, base de datos y roles — ver [docs/arquitectura.md](docs/arquitectura.md)
- CI/CD y secretos — ver [docs/despliegue.md](docs/despliegue.md)

## Desarrollo local

```sh
nvm use            # Node 24.6.0
cd servidor
cp .env.example .env
npm install
npm start          # http://localhost:3000  ·  panel en /admin/
npm test
```

## Flujo de trabajo

1. Crea una rama y abre un Pull Request → corre **CI** (pruebas del servidor y chequeos del sitio).
2. Al hacer merge a `main` → corre **Deploy**: repite CI y sube por FTP solo lo que cambió
   (`sitio/` a `public_html/`, `servidor/` a `scalapropiedades-app/`).
