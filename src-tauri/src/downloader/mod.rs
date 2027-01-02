use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use futures_util::stream::{self, StreamExt};
use reqwest::Client;
use serde::Serialize;
use sha1::{Digest as Sha1Digest, Sha1};
use sha2::Sha256;
use uuid::Uuid;

use crate::error::{AppError, AppResult};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskProgressEvent {
    pub task_id: String,
    pub title: String,
    pub stage: String,
    pub current: usize,
    pub total: usize,
    pub bytes_downloaded: u64,
    pub bytes_total: u64,
    pub speed_bps: u64,
    pub status: String, // "running" | "completed" | "failed" | "cancelled"
}

pub type ProgressCallback = Arc<dyn Fn(TaskProgressEvent) + Send + Sync>;

#[derive(Clone, Default)]
pub struct TaskManager {
    tokens: Arc<Mutex<HashMap<String, Arc<AtomicBool>>>>,
}

impl TaskManager {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn register(&self, task_id: &str) -> Arc<AtomicBool> {
        let token = Arc::new(AtomicBool::new(false));
        let mut map = self.tokens.lock().unwrap_or_else(|e| e.into_inner());
        map.insert(task_id.to_string(), token.clone());
        token
    }

    pub fn cancel(&self, task_id: &str) -> bool {
        let map = self.tokens.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(token) = map.get(task_id) {
            token.store(true, Ordering::SeqCst);
            true
        } else {
            false
        }
    }

    pub fn unregister(&self, task_id: &str) {
        let mut map = self.tokens.lock().unwrap_or_else(|e| e.into_inner());
        map.remove(task_id);
    }
}

#[derive(Debug, Clone)]
pub struct DownloadItem {
    pub url: String,
    pub dest: PathBuf,
    pub sha1: Option<String>,
    pub sha256: Option<String>,
    pub size: Option<u64>,
}

#[derive(Clone)]
pub struct Downloader {
    client: Client,
    http1_client: Client,
    tasks: TaskManager,
}

impl Downloader {
    pub fn new(tasks: TaskManager) -> AppResult<Self> {
        let user_agent = format!("Supex/{}", env!("CARGO_PKG_VERSION"));
        let client = Client::builder()
            .user_agent(&user_agent)
            .pool_max_idle_per_host(16)
            .connect_timeout(Duration::from_secs(20))
            .read_timeout(Duration::from_secs(45))
            .tcp_keepalive(Duration::from_secs(30))
            .build()?;
        let http1_client = Client::builder()
            .user_agent(&user_agent)
            .http1_only()
            .no_gzip()
            .pool_max_idle_per_host(8)
            .connect_timeout(Duration::from_secs(20))
            .read_timeout(Duration::from_secs(60))
            .tcp_keepalive(Duration::from_secs(30))
            .build()?;
        Ok(Self {
            client,
            http1_client,
            tasks,
        })
    }

    pub fn client(&self) -> &Client {
        &self.client
    }

    pub fn http1_client(&self) -> &Client {
        &self.http1_client
    }

    /// Fetches a URL as raw bytes, retrying with HTTP/1.1 (no gzip) if HTTP/2 or body decoding fails.
    pub async fn fetch_bytes_resilient(&self, url: &str) -> AppResult<Vec<u8>> {
        let mut last_err: Option<AppError> = None;
        for attempt in 1..=3u32 {
            let client = if attempt == 1 {
                &self.client
            } else {
                &self.http1_client
            };
            let res: Result<Vec<u8>, AppError> = async {
                let resp = client.get(url).send().await?.error_for_status()?;
                let bytes = resp.bytes().await?;
                Ok(bytes.to_vec())
            }
            .await;
            match res {
                Ok(bytes) => return Ok(bytes),
                Err(err) => {
                    tracing::warn!(url = %url, attempt, error = %err, "Resilient fetch attempt failed");
                    last_err = Some(err);
                    if attempt < 3 {
                        tokio::time::sleep(Duration::from_millis(400 * attempt as u64)).await;
                    }
                }
            }
        }
        Err(last_err.unwrap_or_else(|| AppError::Other(format!("Failed to fetch {}", url))))
    }

    pub fn tasks(&self) -> &TaskManager {
        &self.tasks
    }

    /// Download a batch of files concurrently with checksum validation, retries, and progress reporting.
    pub async fn download_batch(
        &self,
        task_id: &str,
        title: &str,
        stage: &str,
        items: Vec<DownloadItem>,
        max_concurrent: usize,
        on_progress: Option<ProgressCallback>,
    ) -> AppResult<()> {
        let total = items.len();
        let bytes_total: u64 = items.iter().map(|i| i.size.unwrap_or(0)).sum();

        if total == 0 {
            if let Some(cb) = &on_progress {
                cb(TaskProgressEvent {
                    task_id: task_id.to_string(),
                    title: title.to_string(),
                    stage: stage.to_string(),
                    current: 0,
                    total: 0,
                    bytes_downloaded: 0,
                    bytes_total: 0,
                    speed_bps: 0,
                    status: "completed".to_string(),
                });
            }
            return Ok(());
        }

        let cancel_token = self.tasks.register(task_id);
        let concurrency = max_concurrent.clamp(1, 32);

        let completed_count = Arc::new(AtomicUsize::new(0));
        let downloaded_bytes = Arc::new(AtomicU64::new(0));
        let started_at = Instant::now();
        let last_emit = Arc::new(Mutex::new(Instant::now() - Duration::from_secs(1)));

        let emit = {
            let task_id = task_id.to_string();
            let title = title.to_string();
            let stage = stage.to_string();
            let completed_count = completed_count.clone();
            let downloaded_bytes = downloaded_bytes.clone();
            let on_progress = on_progress.clone();
            let last_emit = last_emit.clone();
            move |status: &str, force: bool| {
                let Some(cb) = &on_progress else { return };
                if !force {
                    let mut guard = last_emit.lock().unwrap_or_else(|e| e.into_inner());
                    if guard.elapsed() < Duration::from_millis(120) {
                        return;
                    }
                    *guard = Instant::now();
                }
                let elapsed = started_at.elapsed().as_secs_f64().max(0.05);
                let dl = downloaded_bytes.load(Ordering::Relaxed);
                let speed = (dl as f64 / elapsed) as u64;
                cb(TaskProgressEvent {
                    task_id: task_id.clone(),
                    title: title.clone(),
                    stage: stage.clone(),
                    current: completed_count.load(Ordering::Relaxed),
                    total,
                    bytes_downloaded: dl,
                    bytes_total: bytes_total.max(dl),
                    speed_bps: speed,
                    status: status.to_string(),
                });
            }
        };

        emit("running", true);

        let aborted = Arc::new(AtomicBool::new(false));
        let results: Vec<AppResult<()>> = stream::iter(items.into_iter().map(|item| {
            let client = self.client.clone();
            let http1_client = self.http1_client.clone();
            let cancel = cancel_token.clone();
            let aborted = aborted.clone();
            let completed_count = completed_count.clone();
            let downloaded_bytes = downloaded_bytes.clone();
            let emit = emit.clone();

            async move {
                if cancel.load(Ordering::SeqCst) {
                    return Err(AppError::Cancelled);
                }
                if aborted.load(Ordering::SeqCst) {
                    return Err(AppError::Other("Aborted due to earlier download error".into()));
                }

                // Skip if file already exists and matches expected checksum/size
                if is_file_valid(&item.dest, item.sha1.as_deref(), item.sha256.as_deref(), item.size)? {
                    if let Some(sz) = item.size {
                        downloaded_bytes.fetch_add(sz, Ordering::Relaxed);
                    }
                    completed_count.fetch_add(1, Ordering::Relaxed);
                    emit("running", false);
                    return Ok(());
                }

                if let Err(err) = download_with_retries(
                    &client,
                    &http1_client,
                    &item,
                    &cancel,
                    &downloaded_bytes,
                    &emit,
                )
                .await
                {
                    if !matches!(err, AppError::Cancelled) {
                        aborted.store(true, Ordering::SeqCst);
                    }
                    return Err(err);
                }
                completed_count.fetch_add(1, Ordering::Relaxed);
                emit("running", false);
                Ok(())
            }
        }))
        .buffer_unordered(concurrency)
        .collect()
        .await;

        self.tasks.unregister(task_id);

        for res in results {
            if let Err(err) = res {
                let status = if matches!(err, AppError::Cancelled) {
                    "cancelled"
                } else {
                    "failed"
                };
                emit(status, true);
                return Err(err);
            }
        }

        emit("completed", true);
        Ok(())
    }

    /// Download a single file directly with retries, checksum validation, and progress reporting.
    pub async fn download_single(
        &self,
        task_id: &str,
        title: &str,
        stage: &str,
        item: DownloadItem,
        on_progress: Option<ProgressCallback>,
    ) -> AppResult<()> {
        self.download_batch(task_id, title, stage, vec![item], 1, on_progress)
            .await
    }
}

async fn download_with_retries<F>(
    client: &Client,
    http1_client: &Client,
    item: &DownloadItem,
    cancel: &AtomicBool,
    downloaded_bytes: &AtomicU64,
    emit: &F,
) -> AppResult<()>
where
    F: Fn(&str, bool) + Send + Sync,
{
    let max_attempts = 4u32;
    let mut last_err: Option<AppError> = None;

    if let Some(parent) = item.dest.parent() {
        fs::create_dir_all(parent)?;
    }

    let file_name = item
        .dest
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "download".to_string());
    let tmp_path = item
        .dest
        .with_file_name(format!(".{}.{}.part", file_name, Uuid::new_v4()));

    for attempt in 1..=max_attempts {
        if cancel.load(Ordering::SeqCst) {
            let _ = fs::remove_file(&tmp_path);
            return Err(AppError::Cancelled);
        }

        // First attempt uses HTTP/2+1 client; retries switch to HTTP/1.1 without gzip
        // to avoid HTTP/2 stream resets and proxy/DPI "error decoding response body".
        let active_client = if attempt == 1 { client } else { http1_client };

        match download_once(
            active_client,
            item,
            &tmp_path,
            cancel,
            downloaded_bytes,
            emit,
        )
        .await
        {
            Ok(()) => return Ok(()),
            Err(AppError::Cancelled) => {
                let _ = fs::remove_file(&tmp_path);
                return Err(AppError::Cancelled);
            }
            Err(err) => {
                tracing::warn!(
                    url = %item.url,
                    attempt,
                    error = %err,
                    "Download attempt failed"
                );
                // On checksum/size mismatch, discard partial file and restart clean
                if matches!(err, AppError::ChecksumMismatch { .. }) {
                    let _ = fs::remove_file(&tmp_path);
                }
                last_err = Some(err);
                if attempt < max_attempts {
                    let backoff = Duration::from_millis(500 * (1u64 << (attempt - 1)));
                    tokio::time::sleep(backoff).await;
                }
            }
        }
    }

    let _ = fs::remove_file(&tmp_path);
    Err(last_err.unwrap_or_else(|| AppError::Other(format!("Failed to download {}", item.url))))
}

async fn download_once<F>(
    client: &Client,
    item: &DownloadItem,
    tmp_path: &Path,
    cancel: &AtomicBool,
    downloaded_bytes: &AtomicU64,
    emit: &F,
) -> AppResult<()>
where
    F: Fn(&str, bool) + Send + Sync,
{
    let existing_len = fs::metadata(tmp_path).map(|m| m.len()).unwrap_or(0);
    let mut req = client
        .get(&item.url)
        .header(reqwest::header::ACCEPT_ENCODING, "identity");
    if existing_len > 0 {
        req = req.header(reqwest::header::RANGE, format!("bytes={}-", existing_len));
    }

    let resp = req.send().await?;
    let status = resp.status();

    // If server rejected the Range (416), wipe partial file and retry fresh on next attempt
    if status == reqwest::StatusCode::RANGE_NOT_SATISFIABLE {
        let _ = fs::remove_file(tmp_path);
        return Err(AppError::Other("Range not satisfiable, restarting download".into()));
    }
    let resp = resp.error_for_status()?;
    let resumed = status == reqwest::StatusCode::PARTIAL_CONTENT && existing_len > 0;

    let mut stream = resp.bytes_stream();

    let mut file = if resumed {
        fs::OpenOptions::new().append(true).open(tmp_path)?
    } else {
        if existing_len > 0 {
            let _ = downloaded_bytes.try_update(Ordering::Relaxed, Ordering::Relaxed, |cur| {
                Some(cur.saturating_sub(existing_len))
            });
        }
        File::create(tmp_path)?
    };

    let mut sha1_hasher = (!resumed && item.sha1.is_some()).then(Sha1::new);
    let mut sha256_hasher = (!resumed && item.sha256.is_some()).then(Sha256::new);
    let mut written_this_attempt: u64 = 0;

    let write_res: AppResult<()> = async {
        while let Some(chunk_res) = stream.next().await {
            if cancel.load(Ordering::SeqCst) {
                return Err(AppError::Cancelled);
            }
            let chunk = chunk_res?;
            file.write_all(&chunk)?;
            if let Some(h) = sha1_hasher.as_mut() {
                h.update(&chunk);
            }
            if let Some(h) = sha256_hasher.as_mut() {
                h.update(&chunk);
            }
            let len = chunk.len() as u64;
            written_this_attempt += len;
            downloaded_bytes.fetch_add(len, Ordering::Relaxed);
            emit("running", false);
        }
        file.flush()?;
        Ok(())
    }
    .await;

    if let Err(err) = write_res {
        drop(file);
        // Keep partial file on network/body error so the next attempt can resume via Range
        if matches!(err, AppError::Cancelled) {
            let _ = fs::remove_file(tmp_path);
        }
        return Err(err);
    }

    drop(file);

    let total_written = if resumed {
        existing_len + written_this_attempt
    } else {
        written_this_attempt
    };

    if resumed && (item.sha1.is_some() || item.sha256.is_some()) {
        // Re-hash the assembled file after a resumed download
        let mut f = File::open(tmp_path)?;
        let mut buf = [0u8; 64 * 1024];
        let mut h1 = item.sha1.as_ref().map(|_| Sha1::new());
        let mut h256 = item.sha256.as_ref().map(|_| Sha256::new());
        loop {
            let n = f.read(&mut buf)?;
            if n == 0 {
                break;
            }
            if let Some(h) = h1.as_mut() {
                h.update(&buf[..n]);
            }
            if let Some(h) = h256.as_mut() {
                h.update(&buf[..n]);
            }
        }
        sha1_hasher = h1;
        sha256_hasher = h256;
    }

    if let Some(expected) = &item.sha1 {
        let actual = hex::encode(sha1_hasher.unwrap().finalize());
        if !actual.eq_ignore_ascii_case(expected) {
            let _ = fs::remove_file(tmp_path);
            return Err(AppError::ChecksumMismatch {
                file: item.dest.display().to_string(),
                expected: expected.clone(),
                actual,
            });
        }
    }

    if let Some(expected) = &item.sha256 {
        let actual = hex::encode(sha256_hasher.unwrap().finalize());
        if !actual.eq_ignore_ascii_case(expected) {
            let _ = fs::remove_file(tmp_path);
            return Err(AppError::ChecksumMismatch {
                file: item.dest.display().to_string(),
                expected: expected.clone(),
                actual,
            });
        }
    }

    let has_verified_hash = item.sha1.is_some() || item.sha256.is_some();
    if let Some(expected_size) = item.size {
        if expected_size > 0 && total_written != expected_size {
            if has_verified_hash {
                tracing::warn!(
                    "Ignoring manifest size mismatch for {} (expected {} bytes, got {}) because cryptographic hash matched",
                    item.dest.display(),
                    expected_size,
                    total_written
                );
            } else {
                let _ = fs::remove_file(tmp_path);
                return Err(AppError::Other(format!(
                    "Size mismatch for {}: expected {} bytes, got {}",
                    item.dest.display(),
                    expected_size,
                    total_written
                )));
            }
        }
    }

    if let Err(err) = fs::rename(tmp_path, &item.dest) {
        if item.dest.exists() {
            let _ = fs::remove_file(&item.dest);
            fs::rename(tmp_path, &item.dest)?;
        } else {
            let _ = fs::remove_file(tmp_path);
            return Err(AppError::Io(err));
        }
    }

    Ok(())
}

pub fn is_file_valid(
    path: &Path,
    expected_sha1: Option<&str>,
    expected_sha256: Option<&str>,
    expected_size: Option<u64>,
) -> AppResult<bool> {
    if !path.is_file() {
        return Ok(false);
    }
    let meta = fs::metadata(path)?;
    if let Some(sz) = expected_size {
        if sz > 0 && meta.len() != sz {
            return Ok(false);
        }
    }
    if expected_sha1.is_none() && expected_sha256.is_none() {
        return Ok(meta.len() > 0);
    }

    let mut file = File::open(path)?;
    let mut buf = [0u8; 64 * 1024];
    let mut h1 = expected_sha1.map(|_| Sha1::new());
    let mut h256 = expected_sha256.map(|_| Sha256::new());

    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        if let Some(h) = h1.as_mut() {
            h.update(&buf[..n]);
        }
        if let Some(h) = h256.as_mut() {
            h.update(&buf[..n]);
        }
    }

    if let Some(exp) = expected_sha1 {
        let actual = hex::encode(h1.unwrap().finalize());
        if !actual.eq_ignore_ascii_case(exp) {
            return Ok(false);
        }
    }
    if let Some(exp) = expected_sha256 {
        let actual = hex::encode(h256.unwrap().finalize());
        if !actual.eq_ignore_ascii_case(exp) {
            return Ok(false);
        }
    }
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn validates_sha1_and_size() {
        let dir = tempdir().unwrap();
        let file = dir.path().join("sample.bin");
        fs::write(&file, b"hello supex").unwrap();

        let mut h = Sha1::new();
        h.update(b"hello supex");
        let sha1_hex = hex::encode(h.finalize());

        assert!(is_file_valid(&file, Some(&sha1_hex), None, Some(11)).unwrap());
        assert!(!is_file_valid(&file, Some("0000000000000000000000000000000000000000"), None, Some(11)).unwrap());
        assert!(!is_file_valid(&file, Some(&sha1_hex), None, Some(99)).unwrap());
    }
}
