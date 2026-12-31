use regex::Regex;
use reqwest::Client;
use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};

const MCLOGS_API_URL: &str = "https://api.mclo.gs/1/log";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CrashAnalysis {
    pub title: String,
    pub cause: String,
    pub suggestion: String,
    pub severity: String, // "high" | "medium" | "info"
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McLogsUploadResult {
    pub url: String,
    pub id: String,
    pub raw_url: String,
}

#[derive(Debug, Deserialize)]
struct McLogsResponse {
    success: bool,
    id: Option<String>,
    url: Option<String>,
    raw: Option<String>,
    error: Option<String>,
}

/// Analyzes Minecraft stdout/stderr or crash-report text to identify common crash causes.
pub fn analyze_crash_log(log_text: &str) -> CrashAnalysis {
    let lower = log_text.to_lowercase();

    if lower.contains("java.lang.outofmemoryerror") {
        return CrashAnalysis {
            title: "Нехватка оперативной памяти (OutOfMemoryError)".into(),
            cause: "JVM исчерпала выделенный лимит RAM (-Xmx).".into(),
            suggestion: "Откройте «Настройки» инстанса и увеличьте максимальный объём ОЗУ (например, до 4096–6144 МБ).".into(),
            severity: "high".into(),
        };
    }

    if lower.contains("unsupportedclassversionerror")
        || lower.contains("compiled by a more recent version of the java runtime")
    {
        return CrashAnalysis {
            title: "Неподходящая версия Java".into(),
            cause: "Версия Minecraft или установленный мод требует более новую Java.".into(),
            suggestion: "Выберите «Автоподбор по версии Minecraft» в настройках инстанса или установите Java 21 / 17 в разделе Настройки → Java.".into(),
            severity: "high".into(),
        };
    }

    if lower.contains("modresolutionexception")
        || lower.contains("missing or unsupported mandatory dependencies")
        || lower.contains("requires mod")
        || lower.contains("incompatible mod set")
    {
        return CrashAnalysis {
            title: "Конфликт модов или отсутствует зависимость".into(),
            cause: "Один из установленных модов требует библиотеку/зависимость или несовместим с текущей версией Minecraft/лоадера.".into(),
            suggestion: "Проверьте вкладку «Моды», установите недостающую зависимость из Маркетплейса или временно отключите проблемный мод.".into(),
            severity: "high".into(),
        };
    }

    if lower.contains("glfw error")
        || lower.contains("pixel format not accelerated")
        || lower.contains("opengl")
    {
        return CrashAnalysis {
            title: "Ошибка графического драйвера (OpenGL / GLFW)".into(),
            cause: "Видеодрайвер не поддерживает требуемый профиль OpenGL или произошёл сбой инициализации окна.".into(),
            suggestion: "Обновите драйверы видеокарты (NVIDIA / AMD / Intel) и проверьте, что игра запускается на дискретной видеокарте.".into(),
            severity: "high".into(),
        };
    }

    CrashAnalysis {
        title: "Непредвиденное завершение процесса Minecraft".into(),
        cause: "Игра завершилась с ненулевым кодом выхода.".into(),
        suggestion: "Нажмите «Загрузить на mclo.gs», чтобы получить короткую ссылку на очищенный лог для анализа или отправки в поддержку.".into(),
        severity: "medium".into(),
    }
}

/// Redacts access tokens, bearer headers, and user profile paths before uploading logs externally.
pub fn redact_sensitive_log_data(raw: &str) -> String {
    use std::sync::OnceLock;
    static TOK_RE: OnceLock<Regex> = OnceLock::new();
    static SESSION_RE: OnceLock<Regex> = OnceLock::new();
    static BEARER_RE: OnceLock<Regex> = OnceLock::new();
    static WIN_USER_RE: OnceLock<Regex> = OnceLock::new();
    static UNIX_USER_RE: OnceLock<Regex> = OnceLock::new();

    let tok_re = TOK_RE.get_or_init(|| Regex::new(r"(?i)(--accessToken(?:=|\s+))\S+").unwrap());
    let session_re =
        SESSION_RE.get_or_init(|| Regex::new(r"(?i)(token:)[^:\s]+(:[0-9a-f-]+)").unwrap());
    let bearer_re = BEARER_RE.get_or_init(|| Regex::new(r"(?i)(Bearer\s+)\S+").unwrap());
    let win_user_re = WIN_USER_RE.get_or_init(|| Regex::new(r"(?i)([A-Z]:\\Users\\)[^\\\s]+").unwrap());
    let unix_user_re =
        UNIX_USER_RE.get_or_init(|| Regex::new(r"(/(?:Users|home)/)[^/\s]+").unwrap());

    let c1 = tok_re.replace_all(raw, "${1}[REDACTED]");
    let c2 = session_re.replace_all(&c1, "${1}[REDACTED]${2}");
    let c3 = bearer_re.replace_all(&c2, "${1}[REDACTED]");
    let c4 = win_user_re.replace_all(&c3, "${1}<USER>");
    unix_user_re.replace_all(&c4, "${1}<USER>").into_owned()
}

/// Uploads sanitized log content to `https://api.mclo.gs/1/log`.
pub async fn upload_to_mclogs(client: &Client, content: &str) -> AppResult<McLogsUploadResult> {
    let sanitized = redact_sensitive_log_data(content);
    let resp: McLogsResponse = client
        .post(MCLOGS_API_URL)
        .form(&[("content", sanitized)])
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;

    if !resp.success {
        return Err(AppError::Other(
            resp.error
                .unwrap_or_else(|| "mclo.gs rejected log upload".into()),
        ));
    }

    Ok(McLogsUploadResult {
        id: resp.id.unwrap_or_default(),
        url: resp
            .url
            .ok_or_else(|| AppError::Other("Missing URL in mclo.gs response".into()))?,
        raw_url: resp.raw.unwrap_or_default(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn analyzes_common_crashes_and_redacts_tokens() {
        let oom = analyze_crash_log("Exception in thread main java.lang.OutOfMemoryError: heap");
        assert!(oom.title.contains("OutOfMemoryError"));

        let java_err = analyze_crash_log("java.lang.UnsupportedClassVersionError: class file 65.0");
        assert!(java_err.title.contains("Java"));

        let sanitized = redact_sensitive_log_data(
            "Launch --accessToken eyJhbGciOiJIUzI1NiJ9 C:\\Users\\borch\\AppData\\Local",
        );
        assert!(sanitized.contains("--accessToken [REDACTED]"));
        assert!(sanitized.contains("C:\\Users\\<USER>\\AppData"));
    }
}
