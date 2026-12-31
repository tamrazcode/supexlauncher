// Generated from src/i18n/locales/*.json (tray menu strings).
// Re-run scripts/i18n/gen-tray.mjs after changing tray labels.

pub fn map_raw_locale(raw: &str) -> &'static str {
    let low = raw.trim().to_lowercase().replace('_', "-");
    if low.starts_with("ru") {
        "ru"
    } else if low.starts_with("uk") {
        "uk"
    } else if low.starts_with("es") {
        "es"
    } else if low.starts_with("de") {
        "de"
    } else if low.starts_with("fr") {
        "fr"
    } else if low.starts_with("it") {
        "it"
    } else if low.starts_with("pt") {
        "pt-BR"
    } else if low.starts_with("pl") {
        "pl"
    } else if low.starts_with("tr") {
        "tr"
    } else if low.starts_with("zh") {
        "zh-CN"
    } else if low.starts_with("ja") {
        "ja"
    } else if low.starts_with("ko") {
        "ko"
    } else {
        "en"
    }
}

pub fn detect_system_locale() -> &'static str {
    #[cfg(windows)]
    {
        #[link(name = "kernel32")]
        extern "system" {
            fn GetUserDefaultLocaleName(lp_locale_name: *mut u16, cch_locale_name: i32) -> i32;
        }
        let mut buf = [0u16; 85];
        let len = unsafe { GetUserDefaultLocaleName(buf.as_mut_ptr(), buf.len() as i32) };
        if len > 1 {
            let s = String::from_utf16_lossy(&buf[..(len as usize - 1)]);
            return map_raw_locale(&s);
        }
    }
    for key in ["LC_ALL", "LC_MESSAGES", "LANG"] {
        if let Ok(val) = std::env::var(key) {
            if !val.trim().is_empty() && val != "C" && val != "POSIX" {
                return map_raw_locale(&val);
            }
        }
    }
    "en"
}

pub fn resolve_locale(locale: &str) -> &'static str {
    match locale {
        "auto" | "" => detect_system_locale(),
        "en" => "en",
        "ru" => "ru",
        "es" => "es",
        "de" => "de",
        "fr" => "fr",
        "it" => "it",
        "pt-BR" => "pt-BR",
        "pl" => "pl",
        "uk" => "uk",
        "tr" => "tr",
        "zh-CN" => "zh-CN",
        "ja" => "ja",
        "ko" => "ko",
        other => map_raw_locale(other),
    }
}

pub fn tray(locale: &str, key: &str) -> &'static str {
    let locale = resolve_locale(locale);
    match (locale, key) {
        ("en", "tray_show") => "Show launcher",
        ("en", "tray_hide") => "Hide to tray",
        ("en", "tray_instances") => "Instances",
        ("en", "tray_no_inst") => "No instances",
        ("en", "tray_marketplace") => "Marketplace",
        ("en", "tray_lan") => "Multiplayer / LAN",
        ("en", "tray_settings") => "Settings",
        ("en", "tray_updates") => "Check for updates",
        ("en", "tray_data_dir") => "Open data folder",
        ("en", "tray_restart") => "Restart",
        ("en", "tray_quit") => "Exit",
        ("ru", "tray_show") => "Показать лаунчер",
        ("ru", "tray_hide") => "Скрыть в трей",
        ("ru", "tray_instances") => "Инстансы",
        ("ru", "tray_no_inst") => "Нет сборок",
        ("ru", "tray_marketplace") => "Маркетплейс",
        ("ru", "tray_lan") => "Сетевая игра / LAN",
        ("ru", "tray_settings") => "Настройки",
        ("ru", "tray_updates") => "Проверить обновления",
        ("ru", "tray_data_dir") => "Открыть папку данных",
        ("ru", "tray_restart") => "Перезапуск",
        ("ru", "tray_quit") => "Выход",
        ("es", "tray_show") => "Mostrar lanzador",
        ("es", "tray_hide") => "Ocultar en la bandeja",
        ("es", "tray_instances") => "Instancias",
        ("es", "tray_no_inst") => "Sin instancias",
        ("es", "tray_marketplace") => "Mercado",
        ("es", "tray_lan") => "Multijugador/LAN",
        ("es", "tray_settings") => "Configuración",
        ("es", "tray_updates") => "Buscar actualizaciones",
        ("es", "tray_data_dir") => "Abrir carpeta de datos",
        ("es", "tray_restart") => "Reiniciar",
        ("es", "tray_quit") => "Salir",
        ("de", "tray_show") => "Launcher anzeigen",
        ("de", "tray_hide") => "Im Fach verstecken",
        ("de", "tray_instances") => "Instanzen",
        ("de", "tray_no_inst") => "Keine Instanzen",
        ("de", "tray_marketplace") => "Marktplatz",
        ("de", "tray_lan") => "Mehrspieler / LAN",
        ("de", "tray_settings") => "Einstellungen",
        ("de", "tray_updates") => "Suchen Sie nach Updates",
        ("de", "tray_data_dir") => "Datenordner öffnen",
        ("de", "tray_restart") => "Neustart",
        ("de", "tray_quit") => "Ausstieg",
        ("fr", "tray_show") => "Afficher le lanceur",
        ("fr", "tray_hide") => "Masquer dans le bac",
        ("fr", "tray_instances") => "Instances",
        ("fr", "tray_no_inst") => "Aucune instance",
        ("fr", "tray_marketplace") => "Marché",
        ("fr", "tray_lan") => "Multijoueur / LAN",
        ("fr", "tray_settings") => "Paramètres",
        ("fr", "tray_updates") => "Vérifier les mises à jour",
        ("fr", "tray_data_dir") => "Ouvrir le dossier de données",
        ("fr", "tray_restart") => "Redémarrer",
        ("fr", "tray_quit") => "Quitter",
        ("it", "tray_show") => "Mostra lanciatore",
        ("it", "tray_hide") => "Nascondi nel vassoio",
        ("it", "tray_instances") => "Istanze",
        ("it", "tray_no_inst") => "Nessuna istanza",
        ("it", "tray_marketplace") => "Mercato",
        ("it", "tray_lan") => "Multigiocatore/LAN",
        ("it", "tray_settings") => "Impostazioni",
        ("it", "tray_updates") => "Controlla gli aggiornamenti",
        ("it", "tray_data_dir") => "Apri la cartella dati",
        ("it", "tray_restart") => "Ricominciare",
        ("it", "tray_quit") => "Esci",
        ("pt-BR", "tray_show") => "Mostrar iniciador",
        ("pt-BR", "tray_hide") => "Ocultar na bandeja",
        ("pt-BR", "tray_instances") => "Instâncias",
        ("pt-BR", "tray_no_inst") => "Nenhuma instância",
        ("pt-BR", "tray_marketplace") => "Mercado",
        ("pt-BR", "tray_lan") => "Multijogador / LAN",
        ("pt-BR", "tray_settings") => "Configurações",
        ("pt-BR", "tray_updates") => "Verifique se há atualizações",
        ("pt-BR", "tray_data_dir") => "Abra a pasta de dados",
        ("pt-BR", "tray_restart") => "Reiniciar",
        ("pt-BR", "tray_quit") => "Sair",
        ("pl", "tray_show") => "Pokaż program uruchamiający",
        ("pl", "tray_hide") => "Ukryj w zasobniku",
        ("pl", "tray_instances") => "Instancje",
        ("pl", "tray_no_inst") => "Brak instancji",
        ("pl", "tray_marketplace") => "Rynek",
        ("pl", "tray_lan") => "Tryb wieloosobowy / LAN",
        ("pl", "tray_settings") => "Ustawienia",
        ("pl", "tray_updates") => "Sprawdź aktualizacje",
        ("pl", "tray_data_dir") => "Otwórz folder danych",
        ("pl", "tray_restart") => "Uruchom ponownie",
        ("pl", "tray_quit") => "Wyjdź",
        ("uk", "tray_show") => "Показати лаунчер",
        ("uk", "tray_hide") => "Приховати до третьої",
        ("uk", "tray_instances") => "Інстанси",
        ("uk", "tray_no_inst") => "Немає інстансів",
        ("uk", "tray_marketplace") => "Маркетплейс",
        ("uk", "tray_lan") => "Мережева гра / LAN",
        ("uk", "tray_settings") => "Налаштування",
        ("uk", "tray_updates") => "Перевірити оновлення",
        ("uk", "tray_data_dir") => "Відкрити папку даних",
        ("uk", "tray_restart") => "Перезапуск",
        ("uk", "tray_quit") => "Вихід",
        ("tr", "tray_show") => "Başlatıcıyı göster",
        ("tr", "tray_hide") => "Tepsiye gizle",
        ("tr", "tray_instances") => "Örnekler",
        ("tr", "tray_no_inst") => "Örnek yok",
        ("tr", "tray_marketplace") => "Pazar yeri",
        ("tr", "tray_lan") => "Çok Oyunculu / LAN",
        ("tr", "tray_settings") => "Ayarlar",
        ("tr", "tray_updates") => "Güncellemeleri kontrol edin",
        ("tr", "tray_data_dir") => "Veri klasörünü aç",
        ("tr", "tray_restart") => "Yeniden başlat",
        ("tr", "tray_quit") => "Çıkış",
        ("zh-CN", "tray_show") => "显示启动器",
        ("zh-CN", "tray_hide") => "隐藏到托盘",
        ("zh-CN", "tray_instances") => "实例",
        ("zh-CN", "tray_no_inst") => "无实例",
        ("zh-CN", "tray_marketplace") => "市场",
        ("zh-CN", "tray_lan") => "多人/局域网",
        ("zh-CN", "tray_settings") => "设置",
        ("zh-CN", "tray_updates") => "检查更新",
        ("zh-CN", "tray_data_dir") => "打开数据文件夹",
        ("zh-CN", "tray_restart") => "重新启动",
        ("zh-CN", "tray_quit") => "退出",
        ("ja", "tray_show") => "ランチャーを表示",
        ("ja", "tray_hide") => "トレイに隠す",
        ("ja", "tray_instances") => "インスタンス",
        ("ja", "tray_no_inst") => "インスタンスがありません",
        ("ja", "tray_marketplace") => "マーケットプレイス",
        ("ja", "tray_lan") => "マルチプレイヤー/LAN",
        ("ja", "tray_settings") => "設定",
        ("ja", "tray_updates") => "アップデートをチェックする",
        ("ja", "tray_data_dir") => "データフォルダを開く",
        ("ja", "tray_restart") => "再起動",
        ("ja", "tray_quit") => "終了",
        ("ko", "tray_show") => "런처 표시",
        ("ko", "tray_hide") => "트레이에 숨기기",
        ("ko", "tray_instances") => "인스턴스",
        ("ko", "tray_no_inst") => "인스턴스 없음",
        ("ko", "tray_marketplace") => "마켓플레이스",
        ("ko", "tray_lan") => "멀티플레이어/LAN",
        ("ko", "tray_settings") => "설정",
        ("ko", "tray_updates") => "업데이트 확인",
        ("ko", "tray_data_dir") => "데이터 폴더 열기",
        ("ko", "tray_restart") => "다시 시작",
        ("ko", "tray_quit") => "종료",
        _ => "",
    }
}
