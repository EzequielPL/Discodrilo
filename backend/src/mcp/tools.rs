//! Las diez herramientas MCP de RF-11. Cada una toma el `Principal` que dejó el
//! middleware y llama al mismo servicio de dominio que REST; los resultados usan
//! los mismos tipos JSON que REST (como texto y como `structuredContent` con
//! `outputSchema`, ADR 0028 §5). Un error de dominio es un resultado con
//! `isError: true` y `{"code","message"}` en el texto, con el `ErrorCode` de REST.

use rmcp::handler::server::router::tool::ToolRouter;
use rmcp::handler::server::tool::{IntoCallToolResult, ToolCallContext};
use rmcp::handler::server::wrapper::Parameters;
use rmcp::model::{
    CallToolRequestParams, CallToolResponse, CallToolResult, ContentBlock, Extensions,
    Implementation, ListToolsResult, PaginatedRequestParams, ServerCapabilities, ServerConfig,
    Tool,
};
use rmcp::schemars::JsonSchema;
use rmcp::service::RequestContext;
use rmcp::{tool, tool_router, ErrorData, Json, RoleServer, ServerHandler};
use serde::{Deserialize, Serialize};
use serde_json::json;

use crate::api::files::{EntryBody, ListBody, SearchBody};
use crate::api::shares::ShareList;
use crate::auth::Principal;
use crate::error::{AppError, AppResult};
use crate::filesystem::MoveConflict;
use crate::shares::browse::{self, ListOptions};
use crate::shares::manage;
use crate::text;
use crate::uploads::write::{self, Encoding};
use crate::{search, shares, trash, AppState};

/// Nombres de las herramientas, en orden alfabético (como las lista rmcp).
pub const TOOL_NAMES: [&str; 10] = [
    "create_folder",
    "delete",
    "get_info",
    "list_dir",
    "list_shares",
    "move",
    "read_file",
    "rename",
    "search",
    "write_file",
];

const INSTRUCTIONS: &str = "Discodrilo da acceso a las carpetas compartidas (shares) de un \
servidor doméstico con los permisos del dueño del token. Empieza con list_shares para \
conocer los share_id. Las rutas son relativas al share, separadas por «/», y \"\" es la \
raíz; los elementos ocultos (que empiezan por «.») no existen para estas herramientas. \
Los errores llegan con isError y un JSON {\"code\",\"message\"}: FORBIDDEN (sin permiso), \
SHARE_READ_ONLY, NOT_FOUND, CONFLICT, INVALID_INPUT, PAYLOAD_TOO_LARGE, \
UNSUPPORTED_FILE_TYPE…";

/// Error de una herramienta: resultado con `isError: true`.
pub struct ToolError(AppError);

impl From<AppError> for ToolError {
    fn from(error: AppError) -> Self {
        Self(error)
    }
}

fn error_result(error: &AppError) -> CallToolResult {
    let body = json!({ "code": error.code, "message": error.message });
    CallToolResult::error(vec![ContentBlock::text(body.to_string())])
}

impl IntoCallToolResult for ToolError {
    fn into_call_tool_result(self) -> Result<CallToolResponse, ErrorData> {
        Ok(error_result(&self.0).into())
    }
}

/// Resultado de dominio como resultado de herramienta. Las firmas escriben
/// `Result<Json<T>, ToolError>` tal cual: `#[tool]` solo deduce el `outputSchema`
/// de esa forma (no de un alias).
fn ok<T>(value: AppResult<T>) -> Result<Json<T>, ToolError> {
    value.map(Json).map_err(ToolError)
}

/// `Principal` que dejó el middleware en las extensiones de la petición HTTP.
fn principal(extensions: &Extensions) -> Result<Principal, ToolError> {
    extensions
        .get::<axum::http::request::Parts>()
        .and_then(|parts| parts.extensions.get::<Principal>())
        .cloned()
        .ok_or_else(|| ToolError(AppError::unauthenticated()))
}

// --- Entradas ---------------------------------------------------------------------

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
#[schemars(crate = "rmcp::schemars")]
pub struct ListDirInput {
    /// Id del share (de list_shares).
    share_id: String,
    /// Carpeta relativa al share; "" o ausente es la raíz.
    #[serde(default)]
    path: String,
    /// Orden: name (por defecto), size, modified o kind. Las carpetas van primero.
    sort: Option<String>,
    /// Sentido: asc (por defecto) o desc.
    order: Option<String>,
    /// Entradas por página, de 1 a 1000 (por defecto 500).
    #[schemars(range(min = 1, max = 1000))]
    limit: Option<u32>,
    /// `next_cursor` de la página anterior, con el mismo path, sort y order.
    cursor: Option<String>,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
#[schemars(crate = "rmcp::schemars")]
pub struct SearchInput {
    /// Id del share (de list_shares).
    share_id: String,
    /// Texto a buscar en los nombres, de 1 a 255 caracteres; sin distinguir
    /// mayúsculas ni acentos.
    query: String,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
#[schemars(crate = "rmcp::schemars")]
pub struct PathInput {
    /// Id del share (de list_shares).
    share_id: String,
    /// Ruta relativa al share; "" es la raíz.
    #[serde(default)]
    path: String,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
#[schemars(crate = "rmcp::schemars")]
pub struct ItemInput {
    /// Id del share (de list_shares).
    share_id: String,
    /// Ruta del elemento, relativa al share (no puede ser la raíz).
    path: String,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
#[schemars(crate = "rmcp::schemars")]
pub struct CreateFolderInput {
    /// Id del share (de list_shares).
    share_id: String,
    /// Carpeta donde se crea, relativa al share; "" es la raíz.
    #[serde(default)]
    parent_path: String,
    /// Nombre de la carpeta nueva: sin «/» ni «\», sin «.» inicial, hasta 255 bytes.
    name: String,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
#[schemars(crate = "rmcp::schemars")]
pub struct RenameInput {
    /// Id del share (de list_shares).
    share_id: String,
    /// Ruta del elemento que se renombra.
    path: String,
    /// Nombre nuevo (solo el nombre, no una ruta): sin «/» ni «\» ni «.» inicial.
    new_name: String,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
#[schemars(crate = "rmcp::schemars")]
pub struct MoveInput {
    /// Id del share (de list_shares).
    share_id: String,
    /// Ruta del elemento que se mueve.
    path: String,
    /// Carpeta destino (no la ruta final), dentro del mismo share; "" es la raíz.
    destination_path: String,
}

#[derive(Debug, Clone, Copy, Default, Deserialize, JsonSchema)]
#[serde(rename_all = "lowercase")]
#[schemars(crate = "rmcp::schemars")]
pub enum WriteEncoding {
    /// El contenido es el texto tal cual.
    #[default]
    Utf8,
    /// El contenido son bytes en base64 estándar (se ignoran saltos de línea y
    /// espacios, como en MIME).
    Base64,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
#[schemars(crate = "rmcp::schemars")]
pub struct WriteFileInput {
    /// Id del share (de list_shares).
    share_id: String,
    /// Ruta del archivo, relativa al share. La carpeta padre debe existir.
    path: String,
    /// Contenido: texto (utf8) o bytes en base64. Máximo 10 MB decodificados.
    content: String,
    /// utf8 (por defecto) o base64.
    #[serde(default)]
    encoding: WriteEncoding,
    /// true reemplaza un archivo existente; por defecto false (si existe → CONFLICT).
    #[serde(default)]
    overwrite: bool,
}

// --- Salidas propias (sin equivalente REST de un elemento) ----------------------------

#[derive(Debug, Serialize, JsonSchema)]
#[schemars(crate = "rmcp::schemars")]
pub struct MovedBody {
    /// Ruta original.
    path: String,
    /// Ruta resultante.
    new_path: String,
}

#[derive(Debug, Serialize, JsonSchema)]
#[schemars(crate = "rmcp::schemars")]
pub struct DeletedBody {
    /// Ruta borrada.
    path: String,
    /// Id de la entrada de la papelera (para restaurarla desde la web).
    entry_id: String,
}

#[derive(Debug, Serialize, JsonSchema)]
#[schemars(crate = "rmcp::schemars")]
pub struct WrittenBody {
    /// Ruta escrita.
    path: String,
    /// Bytes escritos.
    bytes_written: u64,
}

// --- Servidor -------------------------------------------------------------------------

/// Servidor MCP de una petición (sin estado): el estado de la aplicación y las
/// herramientas.
#[derive(Clone)]
pub struct McpServer {
    state: AppState,
    tools: ToolRouter<Self>,
}

impl McpServer {
    pub fn new(state: AppState, tools: ToolRouter<Self>) -> Self {
        Self { state, tools }
    }

    /// Las diez herramientas (se construyen una vez y se clonan por petición).
    pub fn tools() -> ToolRouter<Self> {
        Self::tool_router()
    }
}

/// Resultado de un solo elemento de una operación múltiple de dominio.
fn single<T>(outcomes: Vec<manage::ItemOutcome<T>>) -> AppResult<T> {
    outcomes
        .into_iter()
        .next()
        .ok_or_else(|| AppError::internal("operación sin resultado"))?
        .result
}

#[tool_router]
impl McpServer {
    #[tool(
        description = "Lista las carpetas compartidas (shares) a las que tienes acceso, con tu nivel (view: solo leer; edit: también modificar), si el montaje es de solo lectura y el espacio libre. kind dice si es un disco entero (disk) o una carpeta (folder). Si inside no es null, los mismos archivos están también en ese otro share, en esa ruta. Úsala primero para obtener los share_id.",
        annotations(read_only_hint = true, open_world_hint = false)
    )]
    async fn list_shares(&self, extensions: Extensions) -> Result<Json<ShareList>, ToolError> {
        let principal = principal(&extensions)?;
        ok(shares::list_for(&self.state, &principal)
            .await
            .map(Into::into))
    }

    #[tool(
        description = "Lista una carpeta de un share por páginas (por defecto 500 entradas, máximo 1000). Si next_cursor no es null, vuelve a llamar con ese cursor y los mismos path, sort y order para la página siguiente. total es el número de entradas de la carpeta y folders, cuántas son carpetas.",
        annotations(read_only_hint = true, open_world_hint = false)
    )]
    async fn list_dir(
        &self,
        extensions: Extensions,
        Parameters(input): Parameters<ListDirInput>,
    ) -> Result<Json<ListBody>, ToolError> {
        let principal = principal(&extensions)?;
        let limit = input.limit.map(|n| n.to_string());
        let listed = async {
            let options = ListOptions::parse(
                input.sort.as_deref(),
                input.order.as_deref(),
                limit.as_deref(),
                input.cursor.as_deref(),
            )?;
            browse::list(
                &self.state,
                &principal,
                &input.share_id,
                &input.path,
                options,
            )
            .await
        }
        .await;
        ok(listed.map(Into::into))
    }

    #[tool(
        description = "Busca por nombre (sin distinguir mayúsculas ni acentos) en todo un share, recursivamente. Devuelve como mucho 200 resultados y tarda como mucho 10 s; si se corta, truncated es true y limit_reason dice por qué (count o timeout).",
        annotations(read_only_hint = true, open_world_hint = false)
    )]
    async fn search(
        &self,
        extensions: Extensions,
        Parameters(input): Parameters<SearchInput>,
    ) -> Result<Json<SearchBody>, ToolError> {
        let principal = principal(&extensions)?;
        ok(
            search::search(&self.state, &principal, &input.share_id, &input.query, "")
                .await
                .map(Into::into),
        )
    }

    #[tool(
        description = "Devuelve los metadatos de un archivo o carpeta: tipo (file, dir u other), tamaño, fecha de modificación, MIME y si es un enlace.",
        annotations(read_only_hint = true, open_world_hint = false)
    )]
    async fn get_info(
        &self,
        extensions: Extensions,
        Parameters(input): Parameters<PathInput>,
    ) -> Result<Json<EntryBody>, ToolError> {
        let principal = principal(&extensions)?;
        ok(
            browse::info(&self.state, &principal, &input.share_id, &input.path)
                .await
                .map(Into::into),
        )
    }

    #[tool(
        description = "Lee un archivo como texto. Admite texto UTF-8 (sin bytes NUL; el BOM se quita) y PDF (texto extraído, sin OCR). Archivos de hasta 1 MB (1 048 576 bytes); más → PAYLOAD_TOO_LARGE. El texto de un PDF se corta en 1 MB y se avisa. PDF cifrado, escaneado sin texto, dañado o demasiado complejo, y cualquier otro binario → UNSUPPORTED_FILE_TYPE.",
        annotations(read_only_hint = true, open_world_hint = false)
    )]
    async fn read_file(
        &self,
        extensions: Extensions,
        Parameters(input): Parameters<ItemInput>,
    ) -> Result<CallToolResult, ToolError> {
        let principal = principal(&extensions)?;
        let read = text::read(&self.state, &principal, &input.share_id, &input.path).await?;
        let mut content = vec![ContentBlock::text(read.text)];
        if read.truncated {
            content.push(ContentBlock::text(
                "[Aviso: el texto extraído del PDF se cortó en 1 MB.]",
            ));
        }
        Ok(CallToolResult::success(content))
    }

    #[tool(
        description = "Crea una carpeta vacía dentro de parent_path. Requiere permiso de edición y un share que no sea de solo lectura. Si ya existe algo con ese nombre → CONFLICT. Devuelve los metadatos de la carpeta creada.",
        annotations(
            read_only_hint = false,
            destructive_hint = false,
            idempotent_hint = false,
            open_world_hint = false
        )
    )]
    async fn create_folder(
        &self,
        extensions: Extensions,
        Parameters(input): Parameters<CreateFolderInput>,
    ) -> Result<Json<EntryBody>, ToolError> {
        let principal = principal(&extensions)?;
        ok(manage::create_folder(
            &self.state,
            &principal,
            &input.share_id,
            &input.parent_path,
            &input.name,
        )
        .await
        .map(Into::into))
    }

    #[tool(
        description = "Renombra un archivo o carpeta sin moverlo de su carpeta. Nunca sobrescribe: si el nombre está ocupado → CONFLICT. Devuelve los metadatos con la ruta nueva.",
        annotations(
            read_only_hint = false,
            destructive_hint = false,
            idempotent_hint = false,
            open_world_hint = false
        )
    )]
    async fn rename(
        &self,
        extensions: Extensions,
        Parameters(input): Parameters<RenameInput>,
    ) -> Result<Json<EntryBody>, ToolError> {
        let principal = principal(&extensions)?;
        ok(manage::rename(
            &self.state,
            &principal,
            &input.share_id,
            &input.path,
            &input.new_name,
        )
        .await
        .map(Into::into))
    }

    #[tool(
        name = "move",
        description = "Mueve un archivo o carpeta a otra carpeta (destination_path es la carpeta destino, no la ruta final) del mismo share. Nunca sobrescribe: si el nombre está ocupado en el destino → CONFLICT. Devuelve la ruta resultante.",
        annotations(
            read_only_hint = false,
            destructive_hint = false,
            idempotent_hint = false,
            open_world_hint = false
        )
    )]
    async fn move_item(
        &self,
        extensions: Extensions,
        Parameters(input): Parameters<MoveInput>,
    ) -> Result<Json<MovedBody>, ToolError> {
        let principal = principal(&extensions)?;
        let paths = [input.path];
        let moved = manage::move_items(
            &self.state,
            &principal,
            &input.share_id,
            &paths,
            &input.destination_path,
            MoveConflict::Fail,
        )
        .await
        .and_then(single);
        let [path] = paths;
        ok(moved.map(|new_path| MovedBody { path, new_path }))
    }

    #[tool(
        description = "Envía un archivo o carpeta a la papelera del share (se puede restaurar desde la web durante 30 días). Nunca borra definitivamente. Devuelve el id de la entrada de la papelera.",
        annotations(
            read_only_hint = false,
            destructive_hint = true,
            idempotent_hint = false,
            open_world_hint = false
        )
    )]
    async fn delete(
        &self,
        extensions: Extensions,
        Parameters(input): Parameters<ItemInput>,
    ) -> Result<Json<DeletedBody>, ToolError> {
        let principal = principal(&extensions)?;
        let paths = [input.path];
        let deleted = trash::delete(&self.state, &principal, &input.share_id, &paths)
            .await
            .and_then(single);
        let [path] = paths;
        ok(deleted.map(|entry_id| DeletedBody { path, entry_id }))
    }

    #[tool(
        description = "Escribe un archivo completo de una vez (texto utf8 o bytes en base64), hasta 10 MB (10 485 760 bytes) decodificados. La carpeta padre debe existir (si no → NOT_FOUND). Si el archivo ya existe → CONFLICT, salvo overwrite: true, que lo reemplaza de forma atómica (nunca una carpeta ni un enlace). No admite nombres ocultos ni de sistema (.DS_Store, Thumbs.db, desktop.ini, ._*).",
        annotations(
            read_only_hint = false,
            destructive_hint = true,
            idempotent_hint = true,
            open_world_hint = false
        )
    )]
    async fn write_file(
        &self,
        extensions: Extensions,
        Parameters(input): Parameters<WriteFileInput>,
    ) -> Result<Json<WrittenBody>, ToolError> {
        let principal = principal(&extensions)?;
        let encoding = match input.encoding {
            WriteEncoding::Utf8 => Encoding::Utf8,
            WriteEncoding::Base64 => Encoding::Base64,
        };
        ok(write::write_file(
            &self.state,
            &principal,
            &input.share_id,
            &input.path,
            input.content,
            encoding,
            input.overwrite,
        )
        .await
        .map(|written| WrittenBody {
            path: written.path.to_string(),
            bytes_written: written.bytes,
        }))
    }
}

/// ¿Es un error nuestro (`{"code","message"}`) o uno de rmcp?
fn is_domain_error(result: &CallToolResult) -> bool {
    result
        .content
        .first()
        .and_then(ContentBlock::as_text)
        .and_then(|t| serde_json::from_str::<serde_json::Value>(&t.text).ok())
        .is_some_and(|v| v.get("code").is_some())
}

impl ServerHandler for McpServer {
    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(ServerCapabilities::builder().enable_tools().build())
            .with_server_info(Implementation::new("discodrilo", env!("CARGO_PKG_VERSION")))
            .with_instructions(INSTRUCTIONS)
    }

    async fn call_tool(
        &self,
        request: CallToolRequestParams,
        context: RequestContext<RoleServer>,
    ) -> Result<CallToolResponse, ErrorData> {
        let context = ToolCallContext::new(self, request, context);
        match self.tools.call(context).await? {
            // Argumentos que no encajan con el esquema: rmcp responde un error de
            // herramienta en inglés; se da con el formato y el código comunes.
            CallToolResponse::Complete(result)
                if result.is_error == Some(true) && !is_domain_error(&result) =>
            {
                let detail = result
                    .content
                    .first()
                    .and_then(ContentBlock::as_text)
                    .map(|t| t.text.clone())
                    .unwrap_or_default();
                let error = AppError::invalid(format!(
                    "Los argumentos no son válidos: faltan campos, sobran o algún valor no tiene el tipo esperado ({detail})."
                ));
                Ok(error_result(&error).into())
            }
            other => Ok(other),
        }
    }

    async fn list_tools(
        &self,
        _request: Option<PaginatedRequestParams>,
        _context: RequestContext<RoleServer>,
    ) -> Result<ListToolsResult, ErrorData> {
        Ok(ListToolsResult::with_all_items(self.tools.list_all()))
    }

    fn get_tool(&self, name: &str) -> Option<Tool> {
        self.tools.get(name).cloned()
    }
}
