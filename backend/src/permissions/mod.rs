//! Autorización pura e independiente (RF-3, RNF extensibilidad): rol, nivel del
//! share (ninguno/ver/editar) y estado `ro` → capacidad permitida o denegada.
//! Sin E/S. Reutilizado por REST, MCP y futuros accesos. Ver skill `discodrilo-permisos`.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    Admin,
    User,
}

impl Role {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Admin => "admin",
            Self::User => "user",
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "admin" => Some(Self::Admin),
            "user" => Some(Self::User),
            _ => None,
        }
    }
}

/// Nivel de un usuario en un share. La ausencia de fila equivale a `None`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Level {
    None,
    View,
    Edit,
}

impl Level {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::None => "none",
            Self::View => "view",
            Self::Edit => "edit",
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "none" => Some(Self::None),
            "view" => Some(Self::View),
            "edit" => Some(Self::Edit),
            _ => None,
        }
    }
}

/// Capacidades sobre un share.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Capability {
    /// Verlo en listados y acceder a él.
    See,
    /// Listar, info, buscar, descargar, previsualizar y leer por MCP.
    Read,
    /// Crear, renombrar, mover, subir, escribir y borrar a la papelera.
    Modify,
    /// Ver la papelera y restaurar.
    Restore,
    /// Borrado definitivo y vaciar la papelera.
    Purge,
}

impl Capability {
    pub const ALL: [Self; 5] = [
        Self::See,
        Self::Read,
        Self::Modify,
        Self::Restore,
        Self::Purge,
    ];

    fn writes(self) -> bool {
        matches!(self, Self::Modify | Self::Restore | Self::Purge)
    }
}

/// Motivo de una denegación.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Denial {
    /// Sin permiso suficiente (403 `FORBIDDEN`, ADR 0014).
    Forbidden,
    /// El permiso alcanza, pero el montaje es de solo lectura (`SHARE_READ_ONLY`).
    ReadOnly,
}

/// Nivel efectivo: el admin equivale a `editar` en todos los shares.
pub fn effective_level(role: Role, level: Level) -> Level {
    match role {
        Role::Admin => Level::Edit,
        Role::User => level,
    }
}

/// Decide una capacidad sobre un share. `ro` prevalece incluso para el admin.
pub fn check(
    role: Role,
    level: Level,
    read_only: bool,
    capability: Capability,
) -> Result<(), Denial> {
    let level = effective_level(role, level);
    let allowed = match capability {
        Capability::See | Capability::Read => level >= Level::View,
        Capability::Modify | Capability::Restore => level >= Level::Edit,
        Capability::Purge => role == Role::Admin,
    };
    if !allowed {
        return Err(Denial::Forbidden);
    }
    if read_only && capability.writes() {
        return Err(Denial::ReadOnly);
    }
    Ok(())
}

/// Gestionar usuarios, permisos y shares.
pub fn can_manage_users(role: Role) -> bool {
    role == Role::Admin
}

/// Ver la versión instalada, el aviso de versiones nuevas y actualizar.
pub fn can_manage_updates(role: Role) -> bool {
    role == Role::Admin
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Matriz exhaustiva rol × nivel × ro × capacidad, contra la tabla de la skill.
    #[test]
    fn full_matrix() {
        use Capability::*;
        for role in [Role::Admin, Role::User] {
            for level in [Level::None, Level::View, Level::Edit] {
                for read_only in [false, true] {
                    for capability in Capability::ALL {
                        let effective = effective_level(role, level);
                        let has = match capability {
                            See | Read => effective >= Level::View,
                            Modify | Restore => effective == Level::Edit,
                            Purge => role == Role::Admin,
                        };
                        let expected = match (has, read_only && capability.writes()) {
                            (false, _) => Err(Denial::Forbidden),
                            (true, true) => Err(Denial::ReadOnly),
                            (true, false) => Ok(()),
                        };
                        assert_eq!(
                            check(role, level, read_only, capability),
                            expected,
                            "{role:?} {level:?} ro={read_only} {capability:?}"
                        );
                    }
                }
            }
        }
    }

    #[test]
    fn explicit_cases() {
        use Capability::*;
        let user = Role::User;
        assert_eq!(check(user, Level::None, false, See), Err(Denial::Forbidden));
        assert_eq!(check(user, Level::View, false, Read), Ok(()));
        assert_eq!(
            check(user, Level::View, false, Modify),
            Err(Denial::Forbidden)
        );
        assert_eq!(
            check(user, Level::View, true, Modify),
            Err(Denial::Forbidden)
        );
        assert_eq!(
            check(user, Level::Edit, true, Modify),
            Err(Denial::ReadOnly)
        );
        assert_eq!(check(user, Level::Edit, false, Restore), Ok(()));
        assert_eq!(
            check(user, Level::Edit, false, Purge),
            Err(Denial::Forbidden)
        );
        let admin = Role::Admin;
        assert_eq!(check(admin, Level::None, false, Purge), Ok(()));
        assert_eq!(
            check(admin, Level::None, true, Modify),
            Err(Denial::ReadOnly)
        );
        assert_eq!(check(admin, Level::None, true, Read), Ok(()));
    }

    #[test]
    fn only_admin_manages_users() {
        assert!(can_manage_users(Role::Admin));
        assert!(!can_manage_users(Role::User));
        assert!(can_manage_updates(Role::Admin));
        assert!(!can_manage_updates(Role::User));
    }

    #[test]
    fn names_round_trip() {
        for level in [Level::None, Level::View, Level::Edit] {
            assert_eq!(Level::parse(level.as_str()), Some(level));
        }
        for role in [Role::Admin, Role::User] {
            assert_eq!(Role::parse(role.as_str()), Some(role));
        }
        assert_eq!(Level::parse("owner"), None);
    }
}
