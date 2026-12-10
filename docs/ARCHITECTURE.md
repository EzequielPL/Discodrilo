# Arquitectura propuesta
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

## Módulos sugeridos
backend/src/{main,config,auth,permissions,shares,filesystem,uploads,downloads,trash,preview,search,mcp,api,db,maintenance}; frontend/src/{app,components,features,hooks,lib,stores,types,styles}. Organizar por dominio; servicios compartidos por REST y MCP. sqlx con migraciones y WAL es una propuesta, no decisión obligatoria. Operaciones bloqueantes fuera del executor async.

## Persistencia propuesta
users(id,username UNIQUE,password_hash,role); shares(id,name UNIQUE,last_seen_at); permissions(user_id,share_id,level, PRIMARY KEY(user_id,share_id)); sessions(id_hash,user_id,expires_at); mcp_tokens(id,user_id,name,token_hash,last_used_at,created_at); uploads(id,user_id,share_id,target_path,offset,length,expires_at); trash_entries(id,share_id,original_path,stored_name,deleted_by,deleted_at). No guardar contenido de archivos. Mantener permisos de montajes ausentes. Proteger último admin en transacción. Metadatos de papelera y subidas requieren reconciliación tras fallos entre DB y disco.

## API propuesta
/setup/status, /setup, /auth/login, /auth/logout, /me, /me/password, /me/tokens, /shares, /shares/{id}/entries, /shares/{id}/search, /shares/{id}/download, /shares/{id}/preview, /shares/{id}/trash, /uploads (tus POST/HEAD/PATCH/DELETE), /admin/users, /admin/users/{id}/permissions, /mcp. Definir contratos y errores antes de implementar. Rutas relativas al share; nunca aceptar rutas absolutas del host.

## Seguridad y operaciones
Argon2id, cookies HttpOnly/SameSite Lax, Secure bajo HTTPS, CSRF por cabecera, bloqueo login según RF-2 y RNF. Tokens MCP aleatorios, hash y revocación; comprobar permisos en cada llamada. Resolver rutas con operaciones relativas a descriptores y protección contra carreras de symlinks (evaluar openat2 en Linux); rechazar traversal y escapes. Bloquear acceso a .discodrilo. SVG sin scripts, contenido activo aislado. HTTP local no cifra tráfico: preferir VPN segura. Setup inicial debe protegerse contra carreras y acceso no autorizado durante instalación.

## Transferencias y disco
Streaming, tus 1.0 core+creation+termination, staging dentro del share, offset validado y rename atómico; revalidar conflictos y permisos al finalizar. Purga 24 h. ZIP sin compresión en streaming; Range para archivos. Papelera 30 días, restauración con conflictos, purga manual solo admin. Considerar concurrencia, disco lleno, cambios externos y fallos de proceso. PUID/PGID/UMASK y montajes ro se verifican en integración. Un proceso no privilegiado tras inicialización; el binario prepara `/data` y abandona privilegios antes de servir (ADR 0002 y 0023).

## Distribución
Multi-stage musl con rust-embed sobre Alpine (ADR 0002 y 0030), amd64/arm64, ~19 MB sin comprimir medido con `docker export` (objetivo < 30 MB, controlado en CI). CI y publicación GHCR según requisitos. Copia de seguridad de `/data` documentada en el README; los archivos del host se respaldan aparte.
