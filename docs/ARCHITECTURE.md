# Arquitectura
Un binario Rust sirve SPA embebida, API REST y /mcp en el mismo puerto. Tokio ejecuta tareas de mantenimiento. SQLite persistente en /data; archivos reales en /shares/<nombre>. No indexar archivos en SQLite: leer el filesystem directamente para convivir con Plex/Jellyfin.

```mermaid
flowchart TD
 Web[React SPA] --> API[Axum REST]
 AI[Cliente MCP] --> MCP[rmcp Streamable HTTP]
 API --> Auth[Autenticación y autorización]
 MCP --> Auth
 Auth --> FS[Servicio filesystem seguro]
 Auth --> DB[(SQLite /data)]
 FS --> Shares[/shares/]
```

